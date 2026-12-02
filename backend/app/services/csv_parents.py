"""Which CSV rows lack a valid parent, and why (ADR 0017).

In Azure DevOps and Jira every story and bug belongs to a feature, and every
feature to an Epic. The import used to tolerate rows that broke this, filing
stories under an "Unassigned" placeholder. Hiding the problem only made the
project's organisation worse, so such rows are now set aside and reported for
the PO to fix at the source. The next import picks them up.

This module only judges. It is pure, so every case is cheap to test, and the
import (``csv_import.execute_import``) decides what setting a row aside means.
"""

from collections.abc import Iterable, Set
from typing import NamedTuple

from app.schemas.csv_import import CsvRow, NeedsParentReason


class NeedsParent(NamedTuple):
    reason: NeedsParentReason
    parent_id: int | None


def parentless_rows(
    rows: Iterable[CsvRow],
    *,
    project_feature_ids: Set[int],
    project_story_ids: Set[int],
    project_epic_ids: Set[int],
    file_epic_ids: Set[int],
    removed_feature_ids: Set[int],
) -> dict[int, NeedsParent]:
    """Map the row number of every row that must be set aside to the reason.

    ``project_*`` are the business IDs the project already holds; ``file_epic_ids``
    the file's Epic rows; ``removed_feature_ids`` the features the file marks
    Removed and the user is deleting.

    Features are judged first, because a story under a new feature that is itself
    set aside has nowhere to go. A story under an *existing* feature whose own row
    is set aside still imports: its parent is real, only the feature's row waits.
    """
    rows = list(rows)
    feature_rows = [r for r in rows if r.item_type == "feature"]
    story_rows = [r for r in rows if r.item_type in ("story", "bug")]

    feature_ids = set(project_feature_ids) | {r.user_id for r in feature_rows if r.user_id is not None}
    story_ids = set(project_story_ids) | {r.user_id for r in story_rows if r.user_id is not None}

    result: dict[int, NeedsParent] = {}
    for row in feature_rows:
        reason = _feature_verdict(row, feature_ids, story_ids)
        if reason is not None:
            result[row.row_number] = NeedsParent(reason, row.parent_id)

    not_imported = {
        r.user_id for r in feature_rows
        if r.row_number in result and r.user_id is not None and r.user_id not in project_feature_ids
    }
    # A feature row set aside only for its missing ID still names a real Epic.
    epic_ids = (
        set(file_epic_ids)
        | set(project_epic_ids)
        | {
            r.parent_id for r in feature_rows
            if r.parent_id is not None
            and (r.row_number not in result or result[r.row_number].reason == "no_id")
        }
    )

    for row in story_rows:
        reason = _story_verdict(
            row, removed_feature_ids, not_imported, feature_ids, epic_ids, story_ids,
        )
        if reason is not None:
            result[row.row_number] = NeedsParent(reason, row.parent_id)

    return result


def _feature_verdict(
    row: CsvRow, feature_ids: Set[int], story_ids: Set[int]
) -> NeedsParentReason | None:
    # A feature's Parent is its Epic. Without the file's Epic rows an Epic ID can't
    # be confirmed, so anything that is not a known feature or story counts as one.
    if row.parent_id is None:
        return "no_parent"
    if row.parent_id in feature_ids:
        return "parent_is_feature"
    if row.parent_id in story_ids:
        return "parent_is_story"
    return "no_id" if row.user_id is None else None


def _story_verdict(
    row: CsvRow,
    removed_feature_ids: Set[int],
    not_imported: Set[int],
    feature_ids: Set[int],
    epic_ids: Set[int],
    story_ids: Set[int],
) -> NeedsParentReason | None:
    parent = row.parent_id
    if parent is None:
        return "no_parent"
    if parent in removed_feature_ids:
        return "parent_removed"
    if parent in not_imported:
        return "parent_not_imported"
    if parent in feature_ids:
        return "no_id" if row.user_id is None else None
    if parent in epic_ids:
        return "parent_is_epic"
    if parent in story_ids:
        return "parent_is_story"
    return "parent_not_found"
