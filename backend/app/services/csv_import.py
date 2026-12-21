from collections import Counter
from datetime import datetime, timezone
from typing import NamedTuple
from uuid import uuid4

from fastapi import HTTPException, status
from sqlalchemy import exists, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.models.feature import Feature
from app.models.pbi import PBI
from app.models.project import Project
from app.models.project_state import ProjectState, normalise_state
from app.schemas.csv_import import (
    CsvImportError,
    CsvImportResult,
    CsvOwnership,
    CsvRow,
    NeedsParentRow,
    OwnershipTeamCount,
    PlannedChange,
    UnmatchedAreaPath,
    UnmatchedIteration,
)
from app.services.completion import apply_completion, is_done, load_state
from app.services.continuation import descendant_ids, lineage_members, newest_leaf
from app.services.csv_parents import NeedsParent, parentless_rows
from app.services.events import broadcaster
from app.services.feature_delete import FeatureDeletion, delete_features
from app.services.increment_term import project_term
from app.services.iteration_placement import (
    load_iteration_index,
    normalise_iteration_path,
    place_feature,
    place_story,
)
from app.services.ownership import apply_rules, load_rules, owner_for, project_teams, segments
from app.services.pbi_delete import delete_pbi_and_empty_group, detach_pbi_from_group
from app.services.project_state import get_or_create_state, state_item_type_for_pbi
from app.services.team_events import notify_team_achievement

_VALID_ITEM_TYPES = {"feature", "story", "bug"}
_PLAN_CAP = 500
"""A plan longer than this is not something anyone reads item by item; the counts
in the result still describe the whole file."""
_USER_ID_MIN = 1
_USER_ID_MAX = 999_999


def _validate_rows(rows: list[CsvRow]) -> list[CsvImportError]:
    errors: list[CsvImportError] = []
    seen: set[int] = set()

    for row in rows:
        if not row.title.strip():
            errors.append(CsvImportError(row=row.row_number, message="missing title"))

        if row.item_type not in _VALID_ITEM_TYPES:
            errors.append(CsvImportError(
                row=row.row_number,
                message=f'unknown type "{row.item_type}"',
            ))

        # The client parses Parent out of a free-text cell, so the range is checked
        # again here for anything that reaches the API another way.
        if row.parent_id is not None and not (
            _USER_ID_MIN <= row.parent_id <= _USER_ID_MAX
        ):
            errors.append(CsvImportError(
                row=row.row_number,
                message=f"Parent ID {row.parent_id} is out of range (1–999 999)",
            ))

        if row.user_id is not None:
            if not (_USER_ID_MIN <= row.user_id <= _USER_ID_MAX):
                errors.append(CsvImportError(
                    row=row.row_number,
                    message=f"ID {row.user_id} is out of range (1–999 999)",
                ))
            elif row.user_id in seen:
                errors.append(CsvImportError(
                    row=row.row_number,
                    message=f"ID {row.user_id} appears more than once in this file",
                ))
            else:
                seen.add(row.user_id)

    return errors


async def _fetch_existing(
    db: AsyncSession, project_id: str
) -> tuple[dict[int, str], dict[int, str]]:
    """Return (feature_uid→system_id, pbi_uid→system_id) for all non-null user_ids in the project."""
    feature_map: dict[int, str] = {
        uid: sid
        for uid, sid in (await db.execute(
            select(Feature.user_id, Feature.system_id).where(
                Feature.project_id == project_id,
                Feature.user_id.is_not(None),
            )
        )).all()
        if uid is not None
    }
    pbi_map: dict[int, str] = {
        uid: sid
        for uid, sid in (await db.execute(
            select(PBI.user_id, PBI.system_id).where(
                PBI.project_id == project_id,
                PBI.user_id.is_not(None),
            )
        )).all()
        if uid is not None
    }
    return feature_map, pbi_map


class _TypeChange(NamedTuple):
    """A row whose Work Item Type no longer matches what the project holds."""

    row_index: int
    """Position in the row list, so the row can be dropped when not applied."""
    user_id: int
    system_id: str
    """The existing item — a PBI for a promotion, a Feature for a demotion."""
    promotion: bool
    """story/bug → Feature. The reverse is never applied automatically: a Feature
    can hold stories, groups and continuations, and there is no sensible place to
    put them when it becomes a story."""


def _detect_type_changes(
    rows: list[CsvRow],
    feature_map: dict[int, str],
    pbi_map: dict[int, str],
) -> list[_TypeChange]:
    """Find IDs the project holds under the other entity type.

    These used to abort the whole file with a 422 and no way forward, which made a
    routine Azure DevOps edit — promoting a backlog item to a feature — impossible
    to import without hand-editing the CSV.
    """
    changes: list[_TypeChange] = []
    for index, row in enumerate(rows):
        if row.user_id is None:
            continue
        if row.item_type == "feature" and row.user_id in pbi_map:
            changes.append(_TypeChange(
                row_index=index, user_id=row.user_id,
                system_id=pbi_map[row.user_id], promotion=True,
            ))
        elif row.item_type in ("story", "bug") and row.user_id in feature_map:
            changes.append(_TypeChange(
                row_index=index, user_id=row.user_id,
                system_id=feature_map[row.user_id], promotion=False,
            ))
    return changes


def _cross_entity_errors(
    rows: list[CsvRow],
    feature_map: dict[int, str],
    pbi_map: dict[int, str],
) -> list[CsvImportError]:
    """Catch IDs that exist in the DB under the wrong entity type.

    A backstop rather than the main path: ``_detect_type_changes`` has already
    pulled these rows out, either by converting the item or by dropping the row.
    Anything reaching here would create a duplicate business ID.
    """
    errors: list[CsvImportError] = []
    for row in rows:
        if row.user_id is None:
            continue
        if row.item_type == "feature" and row.user_id in pbi_map:
            errors.append(CsvImportError(
                row=row.row_number,
                message=f"ID {row.user_id} already exists as a story in this project",
            ))
        elif row.item_type in ("story", "bug") and row.user_id in feature_map:
            errors.append(CsvImportError(
                row=row.row_number,
                message=f"ID {row.user_id} already exists as a feature in this project",
            ))
    return errors


class ImportPlan:
    """What the import is doing, recorded as it does it.

    Always built, returned only for a dry run. Keeping one accumulator threaded
    through the real code path is the point: a plan assembled by a separate
    read-only pass would be a second implementation, free to disagree with the one
    that runs, which is exactly the gap this closes.
    """

    def __init__(self) -> None:
        self.changes: list[PlannedChange] = []
        self.total = 0
        # Items that lost their team because the file blanked their Area Path.
        self.owners_cleared = 0

    def add(
        self,
        action: str,
        item_type: str,
        title: str,
        *,
        user_id: int | None = None,
        row: int | None = None,
        changes: list[str] | None = None,
        detail: str | None = None,
    ) -> None:
        self.total += 1
        if len(self.changes) >= _PLAN_CAP:
            return
        self.changes.append(PlannedChange(
            action=action, item_type=item_type, title=title, user_id=user_id,
            row=row, changes=changes or [], detail=detail,
        ))

    @property
    def truncated(self) -> bool:
        return self.total > len(self.changes)


class CompletionTally:
    """Completion dates the file writes, and what it reports about them (team-achievement.md §4.3).

    Threaded through the story upsert like ``ImportPlan``, so the dry run's counts are
    the counts of the import that actually ran. Disabled when the file had neither date
    column: then ``apply`` is exactly the State rule, and no date is written or reported
    because of the file.
    """

    def __init__(self, enabled: bool) -> None:
        self.enabled = enabled
        self.dates_set = 0
        self.contradiction_rows: list[int] = []

    def apply(
        self,
        pbi: PBI,
        old_state: ProjectState | None,
        new_state: ProjectState | None,
        row: CsvRow,
    ) -> bool:
        """Settle ``pbi.completed_on`` for this row. Returns whether the stored date changed.

        The State rule runs first, with the file's date as the explicit one, so the file
        wins over a stamp (§4.1). Then:

        - a date on a done-category row is written;
        - a date on any other row contradicts the source — ignored and reported, and it
          clears nothing the State rule did not already clear;
        - blank cells change nothing. The item keeps the date it has, or the one the State
          rule just stamped: Azure DevOps leaves Closed Date blank for a State it doesn't
          treat as completed, even one this project has declared done, and wiping those
          dates on every import would leave such items permanently undated. A date goes
          only when the item leaves done, which is also when ADO clears its own.
        """
        before = pbi.completed_on
        file_date = row.completed_on if self.enabled else None
        explicit = file_date if is_done(new_state) else None
        apply_completion(pbi, old_state, new_state, explicit_date=explicit)

        if self.enabled and file_date is not None:
            if explicit is None:
                self.contradiction_rows.append(row.row_number)
            elif pbi.completed_on != before:
                self.dates_set += 1

        return pbi.completed_on != before


class AdoColumns(NamedTuple):
    """Which Azure DevOps-only columns the file had.

    The State rule, applied to each: a missing column leaves the field alone on
    every item, a blank cell clears it. Nothing but the import writes these fields.
    """

    area_path: bool = False
    committed: bool = False
    state_change_date: bool = False


def _feature_ado_values(feature: Feature, row: CsvRow, cols: AdoColumns) -> dict[str, object]:
    """The Azure DevOps fields this row sets on ``feature``, keyed by attribute."""
    # A feature's Parent is its Epic, and only features with one reach this far
    # (ADR 0017). A file that names the Epic without listing it (the older export
    # has no Epic rows) keeps the title an earlier file gave, if it is the same Epic.
    values: dict[str, object] = {"epic_id": row.parent_id}
    if row.epic_title is not None:
        values["epic_title"] = row.epic_title.strip() or None
    elif row.parent_id != feature.epic_id:
        values["epic_title"] = None
    if cols.area_path:
        values["area_path"] = (row.area_path or "").strip() or None
    if cols.state_change_date:
        values["state_changed_on"] = row.state_changed_on
    return values


def _story_ado_values(row: CsvRow, cols: AdoColumns) -> dict[str, object]:
    """The Azure DevOps fields this row sets on a story or bug, keyed by attribute."""
    values: dict[str, object] = {}
    if cols.area_path:
        values["area_path"] = (row.area_path or "").strip() or None
    if cols.committed:
        values["committed"] = row.committed
    if cols.state_change_date:
        values["state_changed_on"] = row.state_changed_on
    return values


_ADO_CHANGE_NAMES = {"epic_id": "epic", "epic_title": "epic"}


def _ado_changes(item: Feature | PBI, values: dict[str, object]) -> list[str]:
    """Plan change names for the fields ``values`` would alter, in a stable order."""
    names: list[str] = []
    for attr, value in values.items():
        if getattr(item, attr) != value:
            name = _ADO_CHANGE_NAMES.get(attr, attr)
            if name not in names:
                names.append(name)
    return names


def _set_all(
    item: Feature | PBI, values: dict[str, object], plan: ImportPlan | None = None
) -> None:
    """Write ``values`` on ``item``; *plan* is given for an item that existed.

    An item with an area path has its team from a rule (ADR 0027). When the file
    blanks the path the rule no longer speaks for it, and the team goes with it:
    left in place it would read as an owner someone chose by hand.
    """
    if (
        "area_path" in values and values["area_path"] is None
        and item.area_path and item.team_id is not None
    ):
        item.team_id = None
        if plan is not None:
            plan.owners_cleared += 1
    for attr, value in values.items():
        setattr(item, attr, value)


async def _resolve_row_state(
    db: AsyncSession,
    project_id: str,
    state_list_type: str,
    row: CsvRow,
    has_state_column: bool,
) -> tuple[bool, str | None]:
    """Work out the State this row assigns.

    Returns (should_change, state_id). A file with no State column changes nothing; a
    blank cell clears the item's State; any other value joins the list if it is new.
    """
    if not has_state_column:
        return False, None
    raw = row.state or ""
    if normalise_state(raw) == "":
        return True, None
    state = await get_or_create_state(db, project_id, state_list_type, raw)
    return True, (state.system_id if state else None)


async def _upsert_one_feature(
    db: AsyncSession,
    project_id: str,
    row: CsvRow,
    feature_map: dict[int, str],
    has_state_column: bool,
    plan: ImportPlan,
    ado: AdoColumns,
) -> tuple[str, int, int]:
    """Create or update a single Feature. Returns (system_id, created, updated)."""
    state_changed, state_id = await _resolve_row_state(
        db, project_id, "feature", row, has_state_column
    )

    if row.user_id is not None and row.user_id in feature_map:
        sysid = feature_map[row.user_id]
        feature = await db.get(Feature, sysid)
        if feature is None:
            return sysid, 0, 0

        # Recorded before the write, so "updated" means something actually differs.
        changed: list[str] = []
        if feature.title != row.title:
            changed.append("title")
        if state_changed and feature.state_id != state_id:
            changed.append("state")
        ado_values = _feature_ado_values(feature, row, ado)
        changed += _ado_changes(feature, ado_values)

        # A split feature is one work item spread over several PIs, and only its
        # root carries the user_id this row matched. Applying the change to that
        # member alone would leave every later PI showing the title and State the
        # feature had on the day it was split.
        members = await lineage_members(db, feature)
        for member in members:
            member.title = row.title
            if state_changed:
                member.state_id = state_id
            _set_all(member, ado_values, plan)

        carried = len(members) - 1
        plan.add(
            "updated", "feature", row.title, user_id=row.user_id, row=row.row_number,
            changes=changed,
            detail=(
                f"also applied to {carried} later-{(await project_term(db, project_id)).lower_one} "
                f"{'part' if carried == 1 else 'parts'}" if carried else None
            ),
        )
        return sysid, 0, 1

    sysid = str(uuid4())
    new_feature = Feature(
        system_id=sysid,
        project_id=project_id,
        user_id=row.user_id,
        title=row.title,
        location="backlog",
        state_id=state_id if state_changed else None,
    )
    _set_all(new_feature, _feature_ado_values(new_feature, row, ado))
    db.add(new_feature)
    plan.add("created", "feature", row.title, user_id=row.user_id, row=row.row_number)
    return sysid, 1, 0


class _PromotionResult(NamedTuple):
    deleted_pbis: list[tuple[str, str]]
    freed_group_ids: list[str]
    descriptions: dict[int, str | None]
    """Carried across by user_id: the CSV has no description column, so without
    this a promotion would silently drop the one the story already had."""


async def _apply_promotions(
    db: AsyncSession,
    promotions: list[_TypeChange],
    pbi_map: dict[int, str],
    plan: ImportPlan,
) -> _PromotionResult:
    """Delete the stories being promoted so their IDs are free for a Feature.

    Features and PBIs each have their own ``UniqueConstraint(project_id, user_id)``,
    so the database would happily hold both — the business ID is only unique across
    the two by application rule. Deleting here is what keeps that rule true.

    The story's sprint placement goes with it. That is unavoidable: it is a
    different kind of thing now, and a Feature is not placed in a sprint.
    """
    deleted_pbis: list[tuple[str, str]] = []
    freed_group_ids: list[str] = []
    descriptions: dict[int, str | None] = {}

    for change in promotions:
        pbi = await db.get(PBI, change.system_id)
        if pbi is None:
            continue
        descriptions[change.user_id] = pbi.description
        plan.add(
            "retyped", "feature", pbi.title, user_id=change.user_id,
            detail="story becomes a feature"
            + (", losing its sprint placement" if pbi.group_id else ""),
        )
        parent_id = pbi.parent_feature_system_id
        group_id = await delete_pbi_and_empty_group(db, pbi)
        deleted_pbis.append((change.system_id, parent_id))
        if group_id:
            freed_group_ids.append(group_id)
        pbi_map.pop(change.user_id, None)

    if promotions:
        await db.flush()
    return _PromotionResult(deleted_pbis, freed_group_ids, descriptions)


async def _upsert_features(
    db: AsyncSession,
    project_id: str,
    feature_rows: list[CsvRow],
    feature_map: dict[int, str],
    has_state_column: bool,
    plan: ImportPlan,
    ado: AdoColumns,
) -> tuple[dict[int, str], list[tuple[CsvRow, str]], int, int]:
    csv_feature_sysid: dict[int, str] = {}
    row_sysids: list[tuple[CsvRow, str]] = []
    created = 0
    updated = 0
    for row in feature_rows:
        sysid, was_created, was_updated = await _upsert_one_feature(
            db, project_id, row, feature_map, has_state_column, plan, ado
        )
        created += was_created
        updated += was_updated
        row_sysids.append((row, sysid))
        if row.user_id is not None:
            csv_feature_sysid[row.user_id] = sysid
    return csv_feature_sysid, row_sysids, created, updated


class _ParentTarget(NamedTuple):
    """Where a CSV Parent points, once continuations are taken into account."""

    leaf: str
    """The member a newly created story joins — the PI the work has reached."""
    members: frozenset[str]
    """Every member of the lineage. A story already under one of these has not
    moved: the split that put it there is a planning decision the CSV cannot see,
    and reading it as a re-parent would undo the split on every refresh."""


async def _parent_targets(
    db: AsyncSession, feature_sysids: list[str]
) -> dict[str, _ParentTarget]:
    """Resolve each matched feature to its lineage.

    Only split features need a walk, so an import of unsplit work costs one extra
    query for the whole file rather than a lineage walk per row.
    """
    targets = {
        sysid: _ParentTarget(leaf=sysid, members=frozenset((sysid,)))
        for sysid in feature_sysids
    }
    if not feature_sysids:
        return targets

    split_roots = {
        sysid
        for sysid in (await db.execute(
            select(Feature.continued_from_feature_id).where(
                Feature.continued_from_feature_id.in_(feature_sysids)
            )
        )).scalars().all()
        if sysid is not None
    }

    for sysid in split_roots:
        feature = await db.get(Feature, sysid)
        if feature is None:
            continue
        members = {sysid, *await descendant_ids(db, [sysid])}
        targets[sysid] = _ParentTarget(
            leaf=(await newest_leaf(db, feature)).system_id,
            members=frozenset(members),
        )
    return targets


class _StoryOutcome(NamedTuple):
    created: int = 0
    updated: int = 0
    reparented: int = 0
    reparent_skipped: int = 0
    placeholder_moves: int = 0
    freed_group_id: str | None = None
    system_id: str | None = None
    """The story the row landed on, for iteration placement."""


async def _reparent(db: AsyncSession, pbi: PBI, new_parent: Feature) -> str | None:
    """Move ``pbi`` under ``new_parent``, following it onto or off the board.

    Mirrors what ``split_feature`` does when it moves a story between features: the
    story leaves its group and takes the new parent's PI and swimlane, so it never
    ends up grouped under one feature while parented to another.
    """
    freed_group_id = await detach_pbi_from_group(db, pbi)
    pbi.parent_feature_system_id = new_parent.system_id
    pbi.pi_id = new_parent.pi_id
    pbi.swimlane_id = new_parent.swimlane_id
    pbi.modified_at = datetime.now(timezone.utc)
    return freed_group_id


async def _upsert_one_story(
    db: AsyncSession,
    project_id: str,
    row: CsvRow,
    target: _ParentTarget,
    placeholder_ids: frozenset[str],
    pbi_map: dict[int, str],
    has_state_column: bool,
    apply_reparenting: bool,
    plan: ImportPlan,
    parent_titles: dict[str, str],
    completion: CompletionTally,
    ado: AdoColumns,
) -> _StoryOutcome:
    """Create or update a single Story/Bug."""
    # Stories and Bugs draw from separate State Lists.
    state_changed, state_id = await _resolve_row_state(
        db, project_id, state_item_type_for_pbi(row.item_type), row, has_state_column
    )

    ado_values = _story_ado_values(row, ado)

    if row.user_id is not None and row.user_id in pbi_map:
        pbi = await db.get(PBI, pbi_map[row.user_id])
        if pbi is None:
            return _StoryOutcome()
        previous_item_type = pbi.item_type
        previous_parent = pbi.parent_feature_system_id
        changed: list[str] = []
        if pbi.title != row.title:
            changed.append("title")
        if pbi.effort != row.effort:
            changed.append("effort")
        if pbi.item_type != row.item_type:
            changed.append("type")
        if state_changed and pbi.state_id != state_id:
            changed.append("state")
        changed += _ado_changes(pbi, ado_values)
        _set_all(pbi, ado_values, plan)

        old_state = await load_state(db, pbi.state_id)
        pbi.title = row.title
        pbi.effort = row.effort
        pbi.item_type = row.item_type
        if state_changed:
            pbi.state_id = state_id
        elif row.item_type != previous_item_type:
            # A file with no State column says nothing about State, but switching a
            # Story to a Bug still strands the old State in the other list — clear it,
            # exactly as PATCH /pbis/{id} does.
            pbi.state_id = None
        # Imports are the main way items become done: stamp and clear here exactly as
        # the REST routes do, and take the file's own date when it carries one.
        if completion.apply(pbi, old_state, await load_state(db, pbi.state_id), row):
            changed.append("completed_on")

        # The file names a different feature than the one holding this story. A
        # member of the same lineage does not count: that is a split someone made
        # on the board, and the CSV has no way to express it.
        moved = pbi.parent_feature_system_id not in target.members
        # Out of an "Unassigned" placeholder the move is automatic: nothing was
        # planned under a placeholder that a move could undo (ADR 0017).
        from_placeholder = previous_parent in placeholder_ids

        def _from_to(to_sysid: str) -> str:
            return (
                f"{parent_titles.get(previous_parent, 'another feature')}"
                f" → {parent_titles.get(to_sysid, 'another feature')}"
                + (", out of its sprint" if pbi.group_id else "")
            )

        if not moved:
            plan.add(
                "updated", row.item_type, row.title,
                user_id=row.user_id, row=row.row_number, changes=changed,
            )
            return _StoryOutcome(updated=1, system_id=pbi.system_id)
        if not apply_reparenting and not from_placeholder:
            plan.add(
                "skipped", row.item_type, row.title,
                user_id=row.user_id, row=row.row_number,
                detail=f"stays under {parent_titles.get(previous_parent, 'its feature')}",
            )
            return _StoryOutcome(updated=1, reparent_skipped=1, system_id=pbi.system_id)

        new_parent = await db.get(Feature, target.leaf)
        if new_parent is None:
            plan.add(
                "skipped", row.item_type, row.title,
                user_id=row.user_id, row=row.row_number,
                detail="its new feature could not be resolved",
            )
            return _StoryOutcome(updated=1, reparent_skipped=1, system_id=pbi.system_id)
        detail = _from_to(new_parent.system_id)
        freed = await _reparent(db, pbi, new_parent)
        plan.add(
            "moved", row.item_type, row.title,
            user_id=row.user_id, row=row.row_number, changes=changed, detail=detail,
        )
        return _StoryOutcome(
            updated=1,
            reparented=0 if from_placeholder else 1,
            placeholder_moves=1 if from_placeholder else 0,
            freed_group_id=freed, system_id=pbi.system_id,
        )

    parent_sysid = target.leaf
    new_pbi = PBI(
        system_id=str(uuid4()),
        project_id=project_id,
        parent_feature_system_id=parent_sysid,
        user_id=row.user_id,
        title=row.title,
        effort=row.effort,
        item_type=row.item_type,
        location="backlog",
        state_id=state_id if state_changed else None,
    )
    _set_all(new_pbi, ado_values)
    completion.apply(new_pbi, None, await load_state(db, new_pbi.state_id), row)
    db.add(new_pbi)
    plan.add(
        "created", row.item_type, row.title, user_id=row.user_id, row=row.row_number,
        detail=f"under {parent_titles[parent_sysid]}" if parent_sysid in parent_titles else None,
    )
    return _StoryOutcome(created=1, system_id=new_pbi.system_id)


async def _upsert_stories(
    db: AsyncSession,
    project_id: str,
    story_rows: list[CsvRow],
    parent_lookup: dict[int, str],
    pbi_map: dict[int, str],
    placeholder_ids: frozenset[str],
    has_state_column: bool,
    apply_reparenting: bool,
    plan: ImportPlan,
    parent_titles: dict[str, str],
    completion: CompletionTally,
    ado: AdoColumns,
) -> tuple[_StoryOutcome, list[str], list[tuple[CsvRow, str]]]:
    """Create or update every story row.

    Returns the totals, any freed groups, and the story each row landed on.
    """
    # A story new to a split feature belongs where the work has got to, not where
    # it started: filing it against the root would put newly discovered work in
    # the PI the feature has already carried over out of.
    #
    # Only the parents these rows actually name are worth resolving — parent_lookup
    # spans every feature in the project once a Parent can resolve against it.
    referenced = {
        parent_lookup[r.parent_id]
        for r in story_rows
        if r.parent_id is not None and r.parent_id in parent_lookup
    }
    targets = await _parent_targets(db, list(referenced))

    totals = _StoryOutcome()
    freed_group_ids: list[str] = []
    row_sysids: list[tuple[CsvRow, str]] = []
    for row in story_rows:
        # Every row here has a parent: the rest were set aside (ADR 0017).
        parent_sysid = parent_lookup.get(row.parent_id) if row.parent_id is not None else None
        target = targets.get(parent_sysid) if parent_sysid is not None else None
        if target is None:
            continue
        outcome = await _upsert_one_story(
            db, project_id, row, target,
            placeholder_ids, pbi_map, has_state_column, apply_reparenting,
            plan, parent_titles, completion, ado,
        )
        totals = _StoryOutcome(
            created=totals.created + outcome.created,
            updated=totals.updated + outcome.updated,
            reparented=totals.reparented + outcome.reparented,
            reparent_skipped=totals.reparent_skipped + outcome.reparent_skipped,
            placeholder_moves=totals.placeholder_moves + outcome.placeholder_moves,
        )
        if outcome.freed_group_id:
            freed_group_ids.append(outcome.freed_group_id)
        if outcome.system_id is not None:
            row_sysids.append((row, outcome.system_id))
    return totals, freed_group_ids, row_sysids


async def _apply_removals(
    db: AsyncSession,
    project_id: str,
    system_ids: list[str],
    plan: ImportPlan,
) -> tuple[list[str], list[tuple[str, str]], list[str]]:
    """Delete the given features/PBIs (by system_id) belonging to this project.

    Features are deleted first, through ``delete_features``, which takes their
    continuations and their stories and groups with them. A child PBI whose id
    also appears in the list is therefore already gone and is skipped.

    A story deleted on its own goes through ``delete_pbi_and_empty_group`` so it
    cannot strand the group holding it on the PI board — the same cleanup
    ``DELETE /pbis/{id}`` performs.

    Returns (deleted_feature_ids, deleted_pbis, deleted_group_ids) where
    deleted_pbis is a list of (pbi_system_id, parent_feature_system_id) for SSE
    broadcasting.
    """
    feature_ids: list[str] = []
    remaining: list[str] = []

    for sid in system_ids:
        feature = await db.get(Feature, sid)
        if feature is not None and feature.project_id == project_id:
            feature_ids.append(sid)
        else:
            remaining.append(sid)

    for sid in feature_ids:
        doomed = await db.get(Feature, sid)
        if doomed is not None:
            plan.add("deleted", "feature", doomed.title, user_id=doomed.user_id)
    deletion = await delete_features(db, feature_ids)
    # Continuations and stories nobody listed still disappear; a plan that showed
    # only the ticked row would understate the damage exactly as the old summary did.
    for extra_id in deletion.feature_ids[len(feature_ids):]:
        one = (await project_term(db, project_id)).lower_one
        plan.add("deleted", "feature", f"(carried into a later {one})", detail="with its origin")
    for _pbi_id, _parent in deletion.pbis:
        plan.add("deleted", "story", "(story of a deleted feature)", detail="with its feature")
    deleted_pbis: list[tuple[str, str]] = list(deletion.pbis)
    deleted_group_ids: list[str] = list(deletion.group_ids)
    already_deleted = {pbi_id for pbi_id, _ in deletion.pbis}

    for sid in remaining:
        if sid in already_deleted:
            continue
        pbi = await db.get(PBI, sid)
        if pbi is not None and pbi.project_id == project_id:
            parent_id = pbi.parent_feature_system_id
            plan.add("deleted", pbi.item_type, pbi.title, user_id=pbi.user_id)
            group_id = await delete_pbi_and_empty_group(db, pbi)
            deleted_pbis.append((sid, parent_id))
            if group_id:
                deleted_group_ids.append(group_id)

    return deletion.feature_ids, deleted_pbis, deleted_group_ids


class IterationTally:
    """What iteration placement did, threaded through both passes like ``ImportPlan``."""

    def __init__(self) -> None:
        self.placed = 0
        self.skipped = 0
        self.unmatched: Counter[str] = Counter()
        self._spelling: dict[str, str] = {}

    def unmatched_paths(self) -> list[UnmatchedIteration]:
        return [
            UnmatchedIteration(path=self._spelling[key], rows=count)
            for key, count in self.unmatched.most_common()
        ]

    def note_unmatched(self, raw: str) -> None:
        key = normalise_iteration_path(raw)
        self._spelling.setdefault(key, raw.strip())
        self.unmatched[key] += 1


async def _place_from_iterations(
    db: AsyncSession,
    project_id: str,
    row_sysids: list[tuple[CsvRow, str]],
    plan: ImportPlan,
    tally: IterationTally,
) -> None:
    """Place each row's item where its Iteration Path says, when that is clear.

    A blank cell, or one matching no PI or sprint, places nothing: a new item stays
    in the backlog it was created in, an existing one stays where planning put it.
    Nothing is ever moved to the backlog on the strength of a path.
    """
    index = await load_iteration_index(db, project_id)
    for row, sysid in row_sysids:
        if not normalise_iteration_path(row.iteration):
            continue
        target = index.resolve(row.iteration)
        if target is None:
            tally.note_unmatched(row.iteration or "")
            continue

        if row.item_type == "feature":
            feature = await db.get(Feature, sysid)
            if feature is None:
                continue
            outcome = await place_feature(db, feature, target)
        else:
            pbi = await db.get(PBI, sysid)
            if pbi is None:
                continue
            outcome = await place_story(db, pbi, target)

        if outcome.action is None:
            continue
        if outcome.action == "placed":
            tally.placed += 1
        else:
            tally.skipped += 1
        plan.add(
            outcome.action, row.item_type, row.title,
            user_id=row.user_id, row=row.row_number, detail=outcome.detail,
        )
    await db.flush()


async def _project_epic_ids(db: AsyncSession, project_id: str) -> set[int]:
    """The Epic IDs the project's features carry, so a story filed under one is caught
    even when this file lists no Epic rows."""
    return {
        epic_id
        for epic_id in (await db.execute(
            select(Feature.epic_id).where(
                Feature.project_id == project_id, Feature.epic_id.is_not(None),
            ).distinct()
        )).scalars().all()
        if epic_id is not None
    }


async def _needs_parent_rows(
    db: AsyncSession,
    rows: list[CsvRow],
    set_aside: dict[int, NeedsParent],
    pbi_map: dict[int, str],
) -> list[NeedsParentRow]:
    """The report of set-aside rows, in file order.

    A story the project already holds is left exactly where it is, so the report
    names the feature holding it: the PO sees what the planner still shows.
    """
    held = [
        pbi_map[r.user_id] for r in rows
        if r.row_number in set_aside and r.item_type != "feature"
        and r.user_id is not None and r.user_id in pbi_map
    ]
    current: dict[str, str] = {}
    if held:
        current = {
            pbi_id: title
            for pbi_id, title in (await db.execute(
                select(PBI.system_id, Feature.title)
                .join(Feature, PBI.parent_feature_system_id == Feature.system_id)
                .where(PBI.system_id.in_(held))
            )).all()
        }
    report: list[NeedsParentRow] = []
    for row in sorted(rows, key=lambda r: r.row_number):
        verdict = set_aside.get(row.row_number)
        if verdict is None:
            continue
        held_id = (
            pbi_map.get(row.user_id)
            if row.item_type != "feature" and row.user_id is not None else None
        )
        report.append(NeedsParentRow(
            row=row.row_number, user_id=row.user_id, item_type=row.item_type,
            title=row.title, reason=verdict.reason, parent_id=verdict.parent_id,
            current_feature=current.get(held_id) if held_id is not None else None,
        ))
    return report


async def _delete_empty_placeholders(
    db: AsyncSession, project_id: str, plan: ImportPlan,
) -> FeatureDeletion:
    """Delete every "Unassigned" placeholder that holds no story any more (ADR 0017).

    A placeholder exists only to hold stories the import could not place, so an
    empty one is noise. One split across PIs goes from its last part back: a part
    with a later part still holding stories stays, because deleting a feature takes
    its continuations with it.
    """
    await db.flush()
    feature_ids: list[str] = []
    group_ids: list[str] = []
    later_part = aliased(Feature)
    while True:
        empty = (await db.execute(
            select(Feature.system_id, Feature.title).where(
                Feature.project_id == project_id,
                Feature.is_placeholder.is_(True),
                ~exists().where(PBI.parent_feature_system_id == Feature.system_id),
                ~exists().where(later_part.continued_from_feature_id == Feature.system_id),
            )
        )).all()
        if not empty:
            break
        for _sysid, title in empty:
            plan.add("deleted", "feature", title, detail="placeholder left empty")
        deletion = await delete_features(db, [sysid for sysid, _ in empty])
        feature_ids += deletion.feature_ids
        group_ids += deletion.group_ids
        await db.flush()
    return FeatureDeletion(feature_ids=feature_ids, pbis=[], group_ids=group_ids)


async def _apply_ownership(
    db: AsyncSession, project_id: str, rows: list[CsvRow], plan: ImportPlan
) -> CsvOwnership | None:
    """Give every item the team its area path names, and say whose the file's rows are.

    The rules run over the whole project, not just the file's rows: they are
    idempotent, and an item with an area path always has the owner its rule
    names (ADR 0027). ``None`` for a project no team serves — there is nobody to
    own anything — and for one whose teams list no area paths, unless the import
    still changed an owner: such a project does not use the rules, and every
    path of the file would otherwise be reported as one no rule covers.
    """
    teams = await project_teams(db, project_id)
    if not teams:
        return None
    rules = await load_rules(db, project_id)
    await db.flush()
    moves = await apply_rules(db, project_id, rules)
    changed = len(moves) + plan.owners_cleared
    if not rules:
        return CsvOwnership(owners_changed=changed) if changed else None

    names = {team.system_id: team.name for _, team in teams}
    per_team: Counter[str] = Counter()
    unmatched: Counter[tuple[str, ...]] = Counter()
    spelling: dict[tuple[str, ...], str] = {}
    blank = 0
    for row in rows:
        path = (row.area_path or "").strip()
        if not path:
            blank += 1
            continue
        owner = owner_for(path, rules)
        if owner is not None:
            per_team[owner] += 1
        else:
            key = segments(path)
            spelling.setdefault(key, path)
            unmatched[key] += 1
    return CsvOwnership(
        teams=[
            OwnershipTeamCount(team_id=team_id, team_name=names[team_id], items=count)
            for team_id, count in sorted(per_team.items(), key=lambda kv: names[kv[0]].casefold())
        ],
        unmatched_area_paths=[
            UnmatchedAreaPath(path=spelling[key], rows=count)
            for key, count in unmatched.most_common()
        ],
        rows_without_area_path=blank,
        owners_changed=changed,
    )


async def _count_states(db: AsyncSession, project_id: str) -> int:
    return int((await db.execute(
        select(func.count()).select_from(ProjectState).where(
            ProjectState.project_id == project_id
        )
    )).scalar_one())


async def execute_import(
    db: AsyncSession,
    project_id: str,
    rows: list[CsvRow],
    removals: list[str] | None = None,
    has_state_column: bool = False,
    apply_reparenting: bool = False,
    apply_type_changes: bool = False,
    actor: str = "",
    dry_run: bool = False,
    has_completion_columns: bool = False,
    has_iteration_column: bool = False,
    apply_iterations: bool = False,
    ado_columns: AdoColumns | None = None,
    epic_ids: list[int] | None = None,
    removed_feature_ids: list[int] | None = None,
) -> CsvImportResult:
    ado = ado_columns or AdoColumns()
    errors = _validate_rows(rows)
    if errors:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"errors": [e.model_dump() for e in errors]},
        )

    plan = ImportPlan()
    deleted_feature_ids, deleted_pbis, deleted_group_ids = await _apply_removals(
        db, project_id, removals or [], plan
    )
    if deleted_feature_ids or deleted_pbis:
        await db.flush()

    feature_map, pbi_map = await _fetch_existing(db, project_id)

    # An ID the project holds under the other entity type used to abort the file.
    # Now it is a decision: promote the story, or leave the item alone and drop the
    # row. Either way the import runs.
    type_changes = _detect_type_changes(rows, feature_map, pbi_map)
    wanted = [c for c in type_changes if c.promotion and apply_type_changes]
    retype_skipped = sum(1 for c in type_changes if c.promotion) - len(wanted)
    retype_blocked = sum(1 for c in type_changes if not c.promotion)

    # A row whose type change was not applied must not be imported: creating the
    # other kind of item would put the same business ID on two things at once.
    wanted_indexes = {c.row_index for c in wanted}
    changed_indexes = {c.row_index for c in type_changes}
    row_of = {c.row_index: rows[c.row_index].row_number for c in wanted}
    rows = [r for i, r in enumerate(rows) if i in wanted_indexes or i not in changed_indexes]

    # Rows whose parent is missing or wrong, or that have no ID, are set aside whole:
    # nothing is created or updated for them until the source is fixed (ADR 0017).
    set_aside = parentless_rows(
        rows,
        project_feature_ids=feature_map.keys(),
        project_story_ids=pbi_map.keys(),
        project_epic_ids=await _project_epic_ids(db, project_id),
        file_epic_ids=set(epic_ids or []),
        removed_feature_ids=set(removed_feature_ids or []),
    )
    needs_parent = await _needs_parent_rows(db, rows, set_aside, pbi_map)
    rows = [r for r in rows if r.row_number not in set_aside]

    # Judged before any promotion runs: promoting deletes the story, and a feature
    # row set aside would then create nothing in its place.
    promotions = [c for c in wanted if row_of[c.row_index] not in set_aside]
    promoted = await _apply_promotions(db, promotions, pbi_map, plan)
    deleted_pbis += promoted.deleted_pbis
    deleted_group_ids += promoted.freed_group_ids

    cross_errors = _cross_entity_errors(rows, feature_map, pbi_map)
    if cross_errors:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"errors": [e.model_dump() for e in cross_errors]},
        )

    feature_rows = [r for r in rows if r.item_type == "feature"]
    story_rows = [r for r in rows if r.item_type in ("story", "bug")]

    # Counted before any upsert so a failed import registers no vocabulary: everything
    # below runs in one transaction, and the 422 paths above return before it starts.
    states_before = await _count_states(db, project_id)

    csv_feature_sysid, feature_row_sysids, created_features, updated_features = (
        await _upsert_features(
            db, project_id, feature_rows, feature_map, has_state_column, plan, ado,
        )
    )
    await db.flush()

    # Features first, so stories that moved in ADO together with their feature find
    # it already in the PI they are being placed in.
    placing = has_iteration_column and apply_iterations
    iterations = IterationTally()
    if placing:
        await _place_from_iterations(db, project_id, feature_row_sysids, plan, iterations)

    for user_id, description in promoted.descriptions.items():
        sysid = csv_feature_sysid.get(user_id)
        if sysid is not None and description:
            promoted_feature = await db.get(Feature, sysid)
            if promoted_feature is not None:
                promoted_feature.description = description

    # A Parent naming a feature the project already holds resolves to it, even when
    # that feature is not a row in this file, so an incremental export (this
    # sprint's new stories, nothing else) needs no copy of the whole tree.
    parent_lookup = {**feature_map, **csv_feature_sysid}

    parented_from_project = sum(
        1 for r in story_rows
        if r.parent_id is not None
        and r.parent_id not in csv_feature_sysid
        and r.parent_id in feature_map
        and (r.user_id is None or r.user_id not in pbi_map)
    )

    placeholder_ids = frozenset((await db.execute(
        select(Feature.system_id).where(
            Feature.project_id == project_id, Feature.is_placeholder.is_(True),
        )
    )).scalars().all())

    # Titles for anything a story might be filed under, so the plan can say
    # "Auth → Payments" rather than name two UUIDs.
    parent_titles = {
        sysid: title
        for sysid, title in (await db.execute(
            select(Feature.system_id, Feature.title).where(Feature.project_id == project_id)
        )).all()
    }

    completion = CompletionTally(has_completion_columns)
    stories, freed_group_ids, story_row_sysids = await _upsert_stories(
        db, project_id, story_rows, parent_lookup, pbi_map, placeholder_ids,
        has_state_column, apply_reparenting, plan, parent_titles, completion, ado,
    )
    deleted_group_ids += freed_group_ids
    emptied = await _delete_empty_placeholders(db, project_id, plan)
    deleted_feature_ids += emptied.feature_ids
    deleted_group_ids += emptied.group_ids
    if placing:
        await db.flush()
        await _place_from_iterations(db, project_id, story_row_sysids, plan, iterations)
    created_states = await _count_states(db, project_id) - states_before
    # Last, once every row's area path is written. A file without the column
    # changed no area path, so it changes no owner either.
    ownership = (
        await _apply_ownership(
            db, project_id, [row for row, _ in feature_row_sysids + story_row_sysids], plan
        )
        if ado.area_path else None
    )

    result = CsvImportResult(
        created_features=created_features,
        created_stories=stories.created,
        updated_features=updated_features,
        updated_stories=stories.updated,
        removed_features=len(deleted_feature_ids),
        removed_stories=len(deleted_pbis),
        needs_parent=needs_parent,
        placeholder_moves=stories.placeholder_moves,
        placeholders_deleted=len(emptied.feature_ids),
        stories_parented_from_project=parented_from_project,
        stories_reparented=stories.reparented,
        stories_reparent_skipped=stories.reparent_skipped,
        items_retyped=len(promotions),
        items_retype_skipped=retype_skipped,
        items_retype_blocked=retype_blocked,
        created_states=created_states,
        completion_dates_set=completion.dates_set,
        completion_date_contradiction_rows=completion.contradiction_rows,
        items_placed=iterations.placed,
        placements_skipped=iterations.skipped,
        unmatched_iterations=iterations.unmatched_paths(),
        ownership=ownership,
    )

    if dry_run:
        # Everything above ran for real; none of it survives. That is what makes the
        # plan trustworthy — it is the outcome of the import, not a prediction of it.
        await db.rollback()
        return result.model_copy(update={
            "plan": plan.changes, "plan_truncated": plan.truncated,
        })

    # Every applied import, changes or not: the date says how fresh the Done figures
    # are, and an import that changed nothing still confirms them (pi-plan-baseline §4).
    await db.execute(
        update(Project)
        .where(Project.system_id == project_id)
        .values(last_csv_import_at=datetime.now(timezone.utc))
    )
    await db.commit()

    # One event for one transaction.
    #
    # Per-item events would be proportional to the file: a thousand-row refresh is
    # a thousand messages to every connected reader, each triggering its own
    # refetch, to describe a change that happened all at once. Deletions are no
    # smaller — one feature can cascade to fifty stories.
    #
    # The client answers this by invalidating everything, which is a superset of
    # what any per-item event could have told it, so nothing is lost by not
    # sending them. ``project:restored`` already works this way for the same
    # reason.
    await broadcaster.broadcast(project_id, "import:completed", {
        "actor": actor,
        "created": created_features + stories.created,
        "updated": updated_features + stories.updated,
        "removed": len(deleted_feature_ids) + len(deleted_pbis),
    })
    await notify_team_achievement(db, project_id)

    return result
