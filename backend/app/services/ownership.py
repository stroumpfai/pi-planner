"""Which team owns an item (ADR 0027, plan-multi-team.md D1–D4).

An item's **effective owner** is its own ``team_id``, else its feature's, else
the project's default team. Figures count stories and bugs, so a PBI's effective
owner is what every team number reads.

The stored ``team_id`` has two sources, and an item only ever has one of them:

- an item **with** an area path takes the team whose area path rule matches it,
  or none. Nothing else may set it: the import wins, predictably.
- an item **without** one takes whatever its form says.

So the rules are applied to the whole project whenever they can have moved
something: after a CSV import that carried the Area Path column, and when a
team's rules change. Applying them twice changes nothing.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Iterable, Sequence
from dataclasses import dataclass

from fastapi import HTTPException, status
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.feature import Feature
from app.models.pbi import PBI
from app.models.team import Team, TeamProject, TeamProjectAreaPath

MAX_AREA_PATHS = 50
"""Area paths one team may list on one project."""


def segments(path: str) -> tuple[str, ...]:
    """An area path as the segments it is compared on: trimmed, case-folded, no blanks."""
    return tuple(part.strip().casefold() for part in path.split("\\") if part.strip())


def clean_path(path: str) -> str:
    """An area path as it is stored: its segments trimmed, in the case they were typed."""
    return "\\".join(part.strip() for part in path.split("\\") if part.strip())


@dataclass(frozen=True)
class Rule:
    """One area path a team owns on a project."""

    team_id: str
    path: str

    @property
    def segments(self) -> tuple[str, ...]:
        return segments(self.path)


def owner_for(area_path: str | None, rules: Iterable[Rule]) -> str | None:
    """The team an area path belongs to: the longest rule it is, or lies under.

    ``Planner\\Team A`` matches ``Planner\\Team A`` and ``Planner\\Team A\\Mobile``,
    not ``Planner\\Team AB``. No area path, or no matching rule, is nobody.
    """
    if not area_path:
        return None
    item = segments(area_path)
    best: Rule | None = None
    for rule in rules:
        mine = rule.segments
        if mine and item[: len(mine)] == mine and (best is None or len(mine) > len(best.segments)):
            best = rule
    return best.team_id if best is not None else None


def effective_owner(
    pbi_team_id: str | None, feature_team_id: str | None, default_team_id: str | None
) -> str | None:
    """The team a story or bug counts for (D1)."""
    return pbi_team_id or feature_team_id or default_team_id


async def load_rules(db: AsyncSession, project_id: str) -> list[Rule]:
    rows = await db.execute(
        select(TeamProject.team_id, TeamProjectAreaPath.area_path)
        .join(TeamProjectAreaPath, TeamProjectAreaPath.team_project_id == TeamProject.system_id)
        .where(TeamProject.project_id == project_id)
    )
    return [Rule(team_id=team_id, path=path) for team_id, path in rows.all()]


async def project_teams(db: AsyncSession, project_id: str) -> list[tuple[TeamProject, Team]]:
    """The teams assigned to a project — whatever their period — oldest assignment first."""
    rows = await db.execute(
        select(TeamProject, Team)
        .join(Team, Team.system_id == TeamProject.team_id)
        .where(TeamProject.project_id == project_id)
        .order_by(TeamProject.created_at.asc(), Team.name.asc())
    )
    return [(assignment, team) for assignment, team in rows.all()]


async def default_team_id(db: AsyncSession, project_id: str) -> str | None:
    """The team unowned items count for, if the project has one (D4)."""
    return await db.scalar(
        select(TeamProject.team_id).where(
            TeamProject.project_id == project_id, TeamProject.is_default.is_(True)
        )
    )


async def default_teams(db: AsyncSession, project_ids: Sequence[str]) -> dict[str, str]:
    """project id → its default team, for the projects that have one."""
    if not project_ids:
        return {}
    rows = await db.execute(
        select(TeamProject.project_id, TeamProject.team_id).where(
            TeamProject.project_id.in_(list(project_ids)), TeamProject.is_default.is_(True)
        )
    )
    return {project_id: team_id for project_id, team_id in rows.all()}


async def check_owner(
    db: AsyncSession, project_id: str, team_id: str | None, area_path: str | None,
    current_team_id: str | None,
) -> None:
    """Refuse an owner a form may not set: on an item with an area path, or a team
    that does not serve the project."""
    if team_id == current_team_id:
        return
    if area_path:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "error": "OWNER_FROM_AREA_PATH",
                "message": (
                    f"This item's team comes from its area path '{area_path}'. Change the "
                    "area path rules on the team's project assignment instead."
                ),
            },
        )
    if team_id is None:
        return
    serves = await db.scalar(
        select(TeamProject.system_id).where(
            TeamProject.project_id == project_id, TeamProject.team_id == team_id
        )
    )
    if serves is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={
                "error": "TEAM_NOT_ON_PROJECT",
                "message": "That team is not assigned to this project.",
            },
        )


@dataclass(frozen=True)
class Move:
    """An item whose stored owner the rules would change."""

    kind: str
    """``feature`` or ``pbi``."""
    system_id: str
    from_team_id: str | None
    to_team_id: str | None


async def _items_with_area_path(
    db: AsyncSession, project_id: str
) -> list[tuple[str, str, str, str | None]]:
    """(kind, system_id, area_path, team_id) for every item the rules decide."""
    items: list[tuple[str, str, str, str | None]] = []
    features = await db.execute(
        select(Feature.system_id, Feature.area_path, Feature.team_id).where(
            Feature.project_id == project_id, Feature.area_path.is_not(None)
        )
    )
    items += [("feature", sid, path, team) for sid, path, team in features.all() if path]
    pbis = await db.execute(
        select(PBI.system_id, PBI.area_path, PBI.team_id).where(
            PBI.project_id == project_id, PBI.area_path.is_not(None)
        )
    )
    items += [("pbi", sid, path, team) for sid, path, team in pbis.all() if path]
    return items


async def planned_moves(db: AsyncSession, project_id: str, rules: Sequence[Rule]) -> list[Move]:
    """What applying *rules* to the project would change. Reads only."""
    owners: dict[str, str | None] = {}
    moves: list[Move] = []
    for kind, system_id, path, team_id in await _items_with_area_path(db, project_id):
        if path not in owners:
            owners[path] = owner_for(path, rules)
        if owners[path] != team_id:
            moves.append(Move(kind, system_id, team_id, owners[path]))
    return moves


async def apply_rules(
    db: AsyncSession, project_id: str, rules: Sequence[Rule] | None = None
) -> list[Move]:
    """Give every item with an area path the owner its rule names. Does not commit.

    Written through the loaded rows rather than a bulk ``UPDATE``: the CSV import
    calls this mid-transaction, with the items it has just touched in the session.
    """
    moves = await planned_moves(
        db, project_id, rules if rules is not None else await load_rules(db, project_id)
    )
    targets = {m.system_id: m.to_team_id for m in moves}
    feature_ids = [m.system_id for m in moves if m.kind == "feature"]
    pbi_ids = [m.system_id for m in moves if m.kind == "pbi"]
    for start in range(0, len(feature_ids), 500):
        features = await db.execute(
            select(Feature).where(Feature.system_id.in_(feature_ids[start : start + 500]))
        )
        for feature in features.scalars().all():
            feature.team_id = targets[feature.system_id]
    for start in range(0, len(pbi_ids), 500):
        pbis = await db.execute(
            select(PBI).where(PBI.system_id.in_(pbi_ids[start : start + 500]))
        )
        for pbi in pbis.scalars().all():
            pbi.team_id = targets[pbi.system_id]
    if moves:
        await db.flush()
    return moves


async def forget_team(db: AsyncSession, team_id: str, project_id: str | None = None) -> int:
    """Clear a team from the items it owns — on one project, or everywhere.

    Called where an assignment or a team goes. The foreign key would null the
    column for a deleted team too (ADR 0022); an assignment has no such key.
    Returns how many items lost their owner.
    """
    features = update(Feature).where(Feature.team_id == team_id).values(team_id=None)
    pbis = update(PBI).where(PBI.team_id == team_id).values(team_id=None)
    if project_id is not None:
        features = features.where(Feature.project_id == project_id)
        pbis = pbis.where(PBI.project_id == project_id)
    cleared = 0
    for statement in (features, pbis):
        result = await db.execute(statement)
        cleared += int(getattr(result, "rowcount", 0) or 0)
    return cleared


async def unowned_story_count(db: AsyncSession, project_id: str) -> int:
    """Stories and bugs with no owner of their own or their feature's: the default team's."""
    rows = await db.execute(
        select(PBI.system_id)
        .join(Feature, Feature.system_id == PBI.parent_feature_system_id)
        .where(PBI.project_id == project_id, PBI.team_id.is_(None), Feature.team_id.is_(None))
    )
    return len(rows.all())


def moves_by_team(moves: Iterable[Move]) -> Counter[tuple[str | None, str | None, str]]:
    """How many items move, keyed by (from team, to team, kind)."""
    return Counter((m.from_team_id, m.to_team_id, m.kind) for m in moves)
