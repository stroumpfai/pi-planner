from collections.abc import Collection
from datetime import date, datetime, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.feature import Feature
from app.models.group import Group
from app.models.pbi import PBI
from app.models.pi import PI
from app.models.pi_event import PIEvent, event_color_from
from app.models.project import Project
from app.models.project_snapshot import ProjectSnapshot
from app.models.project_state import ProjectState
from app.models.sprint import Sprint
from app.models.swimline import Swimline
from app.models.team import TeamProject
from app.services.effort import feature_efforts
from app.services.increment_term import MAX_TERM_LENGTH
from app.services.sprint_available import restore_team_rows


def _opt_date(value: str | None) -> date | None:
    return date.fromisoformat(value) if value else None


def sprint_available(payload: dict[str, Any]) -> int:
    """Read a serialized sprint's budget, old key or new.

    Snapshots and project exports are stored JSON and are never rewritten, so every
    one taken before the ``capacity`` -> ``available`` rename (teams.md 6.2) carries
    ``capacity`` forever. This fallback is permanent, not a migration step.
    """
    value = payload.get("available")
    if value is None:
        value = payload.get("capacity")
    return int(value or 0)


def sprints_per_increment_from(proj_data: dict[str, Any]) -> int:
    """A serialized project's sprints-per-PI setting; 5 in files from before it existed.

    Out-of-range values (a hand-edited file) fall back to 5 rather than refusing
    the file: the setting is only a default for PIs created later.
    """
    value = proj_data.get("sprints_per_increment", 5)
    return value if isinstance(value, int) and 1 <= value <= 26 else 5


def sprint_length_weeks_from(proj_data: dict[str, Any]) -> int | None:
    """A serialized project's sprint length in weeks; None (no automatic dates)
    in files from before it existed, or when the value is out of range."""
    value = proj_data.get("sprint_length_weeks")
    return value if isinstance(value, int) and 1 <= value <= 6 else None


def increment_term_from(proj_data: dict[str, Any]) -> dict[str, str | None]:
    """A serialized project's increment term, as model fields. Both forms or
    neither: a file with one, a blank or an over-long one reads as "PI"."""
    one, many = proj_data.get("increment_term"), proj_data.get("increment_term_plural")
    valid = all(isinstance(v, str) and 0 < len(v.strip()) <= MAX_TERM_LENGTH for v in (one, many))
    return {
        "increment_term": one.strip() if valid and isinstance(one, str) else None,
        "increment_term_plural": many.strip() if valid and isinstance(many, str) else None,
    }


def restore_pi_structures(
    db: AsyncSession, proj_data: dict[str, Any], project_id: str,
    assignment_of_team: dict[str, str] | None = None,
    fallback_assignment_id: str | None = None,
) -> int:
    """Rebuild the PIs, swimlanes, sprints and events of a serialized project.

    *assignment_of_team* maps each team serving the project to its assignment:
    a sprint's per-team Available is kept for those teams only, and the number
    of rows dropped is returned (ADR 0028).
    """
    dropped = 0
    for pi in proj_data["pis"]:
        db.add(PI(
            system_id=pi["system_id"],
            project_id=project_id,
            name=pi["name"],
            description=pi.get("description"),
            state=pi.get("state", "draft"),
            start_date=_opt_date(pi.get("start_date")),
            end_date=_opt_date(pi.get("end_date")),
            iteration_path=pi.get("iteration_path"),
        ))
        for sl in pi.get("swimlines", []):
            db.add(Swimline(
                system_id=sl["system_id"],
                pi_id=pi["system_id"],
                name=sl["name"],
                order_index=sl.get("order_index"),
            ))
        for s in pi.get("sprints", []):
            team_rows, total, lost = restore_team_rows(
                s.get("team_available"), sprint_available(s),
                assignment_of_team or {}, fallback_assignment_id,
            )
            dropped += lost
            db.add(Sprint(
                system_id=s["system_id"],
                pi_id=pi["system_id"],
                sprint_index=s.get("sprint_index"),
                available=total,
                team_rows=team_rows,
                start_date=_opt_date(s.get("start_date")),
                end_date=_opt_date(s.get("end_date")),
                iteration_path=s.get("iteration_path"),
            ))
        for e in pi.get("events", []):
            db.add(PIEvent(
                system_id=e["system_id"],
                pi_id=pi["system_id"],
                name=e["name"],
                event_date=_opt_date(e.get("event_date")),
                color=event_color_from(e),
                description=e.get("description"),
            ))
    return dropped


def restore_states(db: AsyncSession, proj_data: dict[str, Any], project_id: str) -> None:
    """Rebuild the project's State Lists. Must run before features/PBIs, which FK to them.

    Snapshots taken before States existed have no "states" key; those projects restore
    with empty lists and every item stateless.
    """
    for s in proj_data.get("states", []):
        db.add(ProjectState(
            system_id=s["system_id"],
            project_id=project_id,
            item_type=s["item_type"],
            value=s["value"],
            position=s.get("position", 0),
            category=s.get("category"),
        ))


def kept_owner(item: dict[str, Any], serving: Collection[str]) -> str | None:
    """A serialized item's owning team, if that team still serves the project.

    An owner whose team has since been unassigned or deleted is dropped: the
    item comes back unowned (ADR 0027). Payloads from before ownership existed
    carry no ``team_id`` and restore with none.
    """
    team_id = item.get("team_id")
    return team_id if team_id in serving else None


def dropped_owner_count(proj_data: dict[str, Any], serving: Collection[str]) -> int:
    """How many serialized items name a team that no longer serves the project."""
    return sum(
        1
        for item in [*proj_data.get("features", []), *proj_data.get("pbis", [])]
        if item.get("team_id") and item["team_id"] not in serving
    )


def owners_dropped_note(count: int) -> str:
    items = "1 item" if count == 1 else f"{count} items"
    return (
        f"{items} belonged to a team that no longer serves this project and came back "
        "without a team."
    )


def available_dropped_note(count: int) -> str:
    if count == 1:
        return (
            "1 sprint value came from a team that no longer serves this project and "
            "was left out of the sprint's Available."
        )
    return (
        f"{count} sprint values came from a team that no longer serves this project and "
        "were left out of the sprints' Available."
    )


def restore_features(
    db: AsyncSession, proj_data: dict[str, Any], project_id: str,
    serving: Collection[str] = (),
) -> None:
    for f in proj_data["features"]:
        db.add(Feature(
            system_id=f["system_id"],
            project_id=project_id,
            user_id=f.get("id"),
            title=f["title"],
            description=f.get("description"),
            location=f.get("location", "backlog"),
            pi_id=f.get("pi_id"),
            swimlane_id=f.get("swimlane_id"),
            state_id=f.get("state_id"),
            team_id=kept_owner(f, serving),
            **ado_feature_fields(f),
            is_placeholder=is_placeholder(f),
        ))


def ado_feature_fields(f: dict[str, Any]) -> dict[str, Any]:
    """A serialized feature's Azure DevOps fields, as model kwargs.

    Absent from snapshots and exports taken before these fields existed; those
    restore with none set, as they were.
    """
    return {
        "epic_id": f.get("epic_id"),
        "epic_title": f.get("epic_title"),
        "area_path": f.get("area_path"),
        "state_changed_on": _opt_date(f.get("state_changed_on")),
    }


def is_placeholder(f: dict[str, Any]) -> bool:
    """Whether a serialized feature is an "Unassigned" placeholder (ADR 0017).

    Files from before the flag existed carry none; they are judged the way the
    migration that introduced it judged the database: no ID, titled "Unassigned".
    """
    if "is_placeholder" in f:
        return bool(f["is_placeholder"])
    return f.get("id") is None and f.get("title") == "Unassigned"


def ado_pbi_fields(p: dict[str, Any]) -> dict[str, Any]:
    """A serialized story's Azure DevOps fields, as model kwargs (see ``ado_feature_fields``)."""
    return {
        "area_path": p.get("area_path"),
        "committed": bool(p.get("committed", False)),
        "state_changed_on": _opt_date(p.get("state_changed_on")),
    }


def restore_groups(db: AsyncSession, proj_data: dict[str, Any]) -> None:
    for pi in proj_data["pis"]:
        for sl in pi.get("swimlines", []):
            for g in sl.get("groups", []):
                db.add(Group(
                    system_id=g["system_id"],
                    swimline_id=sl["system_id"],
                    feature_system_id=g["feature_system_id"],
                    name=g["name"],
                    sprint_index=g.get("sprint_index"),
                    order_index=g.get("order_index"),
                    is_implicit=g.get("is_implicit", False),
                ))


def restore_pbis(
    db: AsyncSession, proj_data: dict[str, Any], project_id: str,
    serving: Collection[str] = (),
) -> None:
    for p in proj_data["pbis"]:
        db.add(PBI(
            system_id=p["system_id"],
            project_id=project_id,
            user_id=p.get("id"),
            parent_feature_system_id=p["parent_feature_system_id"],
            title=p["title"],
            description=p.get("description"),
            effort=p.get("effort"),
            item_type=p.get("item_type", "story"),
            location=p.get("location", "backlog"),
            pi_id=p.get("pi_id"),
            swimlane_id=p.get("swimlane_id"),
            group_id=p.get("group_id"),
            state_id=p.get("state_id"),
            # Permanent fallback: every snapshot taken before completion dates existed
            # lacks the key and restores as NULL ("done but undated"), never as today.
            completed_on=_opt_date(p.get("completed_on")),
            team_id=kept_owner(p, serving),
            **ado_pbi_fields(p),
        ))


async def restore_continuations_and_stories(db: AsyncSession, proj_data: dict[str, Any]) -> None:
    """Second-pass linking, run after features/groups/PBIs are flushed.

    Sets the two references that point at rows created in the same rebuild batch and so
    cannot be satisfied at insert time: ``Feature.continued_from_feature_id`` (self-referential)
    and ``Group.story_system_id`` (group → PBI, a circular table dependency). IDs are the
    snapshot's original system_ids, so no remapping is needed here.
    """
    for f in proj_data["features"]:
        origin = f.get("continued_from_feature_id")
        if origin:
            feature = await db.get(Feature, f["system_id"])
            if feature is not None:
                feature.continued_from_feature_id = origin
    for pi in proj_data["pis"]:
        for sl in pi.get("swimlines", []):
            for g in sl.get("groups", []):
                story = g.get("story_system_id")
                if story:
                    group = await db.get(Group, g["system_id"])
                    if group is not None:
                        group.story_system_id = story
    await db.flush()


async def serialize_project(db: AsyncSession, project: Project) -> dict[str, Any]:
    """Build the export-format payload for a project.

    Returns the `{"version": "1.0", "exported_at": ..., "project": {...}}` dict
    shape shared by the project export endpoint and project snapshots.
    """
    project_id = project.system_id

    features_result = await db.execute(
        select(Feature).where(Feature.project_id == project_id).order_by(Feature.created_at)
    )
    features = features_result.scalars().all()
    feat_efforts = await feature_efforts(db, [f.system_id for f in features])

    pbis_result = await db.execute(
        select(PBI).where(PBI.project_id == project_id).order_by(PBI.created_at)
    )
    pbis = pbis_result.scalars().all()

    pis_result = await db.execute(
        select(PI).where(PI.project_id == project_id).order_by(PI.created_at)
    )
    pis = pis_result.scalars().all()

    states_result = await db.execute(
        select(ProjectState)
        .where(ProjectState.project_id == project_id)
        .order_by(ProjectState.item_type, ProjectState.position)
    )
    states = states_result.scalars().all()

    # assignment id → team id, for the per-team Available rows.
    team_of = {
        assignment_id: team_id
        for assignment_id, team_id in (await db.execute(
            select(TeamProject.system_id, TeamProject.team_id).where(
                TeamProject.project_id == project_id
            )
        )).all()
    }

    pi_data = []
    for pi in pis:
        swimlines_result = await db.execute(
            select(Swimline).where(Swimline.pi_id == pi.system_id).order_by(Swimline.order_index)
        )
        swimlines = swimlines_result.scalars().all()

        swimline_data = []
        for sl in swimlines:
            groups_result = await db.execute(
                select(Group).where(Group.swimline_id == sl.system_id).order_by(Group.sprint_index, Group.order_index)
            )
            groups = groups_result.scalars().all()
            swimline_data.append({
                "system_id": sl.system_id,
                "name": sl.name,
                "order_index": sl.order_index,
                "groups": [
                    {
                        "system_id": g.system_id,
                        "name": g.name,
                        "feature_system_id": g.feature_system_id,
                        "sprint_index": g.sprint_index,
                        "order_index": g.order_index,
                        "is_implicit": g.is_implicit,
                        "story_system_id": g.story_system_id,
                    }
                    for g in groups
                ],
            })

        sprints_result = await db.execute(
            select(Sprint).where(Sprint.pi_id == pi.system_id).order_by(Sprint.sprint_index)
        )
        sprints = sprints_result.scalars().all()

        events_result = await db.execute(
            select(PIEvent).where(PIEvent.pi_id == pi.system_id).order_by(PIEvent.event_date)
        )
        events = events_result.scalars().all()

        pi_data.append({
            "system_id": pi.system_id,
            "name": pi.name,
            "description": pi.description,
            "state": pi.state,
            "start_date": pi.start_date.isoformat() if pi.start_date else None,
            "end_date": pi.end_date.isoformat() if pi.end_date else None,
            "iteration_path": pi.iteration_path,
            "created_at": pi.created_at.isoformat(),
            "modified_at": pi.modified_at.isoformat(),
            "swimlines": swimline_data,
            "sprints": [
                {
                    "system_id": s.system_id,
                    "sprint_index": s.sprint_index,
                    "available": s.available,
                    # What each serving team gives it (ADR 0028). Keyed by team:
                    # an assignment's id does not survive being removed and redone.
                    "team_available": [
                        {
                            "team_id": team_of[row.team_project_id],
                            "available": row.available,
                            "pushed_at": row.pushed_at.isoformat() if row.pushed_at else None,
                        }
                        for row in s.team_rows
                        if row.team_project_id in team_of
                    ],
                    "start_date": s.start_date.isoformat() if s.start_date else None,
                    "end_date": s.end_date.isoformat() if s.end_date else None,
                    "iteration_path": s.iteration_path,
                }
                for s in sprints
            ],
            "events": [
                {
                    "system_id": e.system_id,
                    "name": e.name,
                    "event_date": e.event_date.isoformat() if e.event_date else None,
                    "color": e.color,
                    "description": e.description,
                }
                for e in events
            ],
        })

    return {
        "version": "1.0",
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "project": {
            "system_id": project.system_id,
            "name": project.name,
            "description": project.description,
            "azure_devops_url": project.azure_devops_url,
            "work_item_path_template": project.work_item_path_template,
            "effort_unit": project.effort_unit,
            "sprints_per_increment": project.sprints_per_increment,
            "sprint_length_weeks": project.sprint_length_weeks,
            "increment_term": project.increment_term,
            "increment_term_plural": project.increment_term_plural,
            "created_at": project.created_at.isoformat(),
            "modified_at": project.modified_at.isoformat(),
            "states": [
                {
                    "system_id": s.system_id,
                    "item_type": s.item_type,
                    "value": s.value,
                    "position": s.position,
                    "category": s.category,
                }
                for s in states
            ],
            "features": [
                {
                    "system_id": f.system_id,
                    "id": f.user_id,
                    "title": f.title,
                    "description": f.description,
                    "effort": feat_efforts.get(f.system_id, 0),
                    "location": f.location,
                    "pi_id": f.pi_id,
                    "swimlane_id": f.swimlane_id,
                    "continued_from_feature_id": f.continued_from_feature_id,
                    "state_id": f.state_id,
                    "state": f.state.value if f.state else None,
                    "epic_id": f.epic_id,
                    "epic_title": f.epic_title,
                    "area_path": f.area_path,
                    "team_id": f.team_id,
                    "state_changed_on": f.state_changed_on.isoformat() if f.state_changed_on else None,
                    "is_placeholder": f.is_placeholder,
                    "created_at": f.created_at.isoformat(),
                    "modified_at": f.modified_at.isoformat(),
                }
                for f in features
            ],
            "pbis": [
                {
                    "system_id": p.system_id,
                    "id": p.user_id,
                    "parent_feature_system_id": p.parent_feature_system_id,
                    "title": p.title,
                    "description": p.description,
                    "effort": p.effort,
                    "item_type": p.item_type,
                    "location": p.location,
                    "pi_id": p.pi_id,
                    "swimlane_id": p.swimlane_id,
                    "group_id": p.group_id,
                    "state_id": p.state_id,
                    "state": p.state.value if p.state else None,
                    "completed_on": p.completed_on.isoformat() if p.completed_on else None,
                    "area_path": p.area_path,
                    "team_id": p.team_id,
                    "committed": p.committed,
                    "state_changed_on": p.state_changed_on.isoformat() if p.state_changed_on else None,
                    "created_at": p.created_at.isoformat(),
                    "modified_at": p.modified_at.isoformat(),
                }
                for p in pbis
            ],
            "pis": pi_data,
        },
    }


async def take_snapshot(
    db: AsyncSession, project: Project, name: str, created_by: str | None
) -> ProjectSnapshot:
    """Serialize ``project`` into a new snapshot, added and flushed but not committed.

    Shared by the snapshot route and the saved PI plan (spec/pi-plan-baseline.md §6),
    so a plan's snapshot is the same thing a user takes by hand.
    """
    snapshot = ProjectSnapshot(
        project_id=project.system_id,
        name=name,
        created_by=created_by,
        snapshot_data=await serialize_project(db, project),
    )
    db.add(snapshot)
    await db.flush()
    return snapshot
