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

    # A feature's Parent is its Epic. Without the file's Epic rows an Epic ID can't
    # be confirmed, so anything that is not a known feature or story counts as one.
    for row in feature_rows:
        reason: NeedsParentReason | None = None
        if row.parent_id is None:
            reason = "no_parent"
        elif row.parent_id in feature_ids:
            reason = "parent_is_feature"
        elif row.parent_id in story_ids:
            reason = "parent_is_story"
        if reason is not None:
            result[row.row_number] = NeedsParent(reason, row.parent_id)

    not_imported = {
        r.user_id for r in feature_rows
        if r.row_number in result and r.user_id is not None and r.user_id not in project_feature_ids
    }
    epic_ids = (
        set(file_epic_ids)
        | set(project_epic_ids)
        | {r.parent_id for r in feature_rows if r.row_number not in result and r.parent_id is not None}
    )

    for row in story_rows:
        parent = row.parent_id
        if parent is None:
            reason = "no_parent"
        elif parent in removed_feature_ids:
            reason = "parent_removed"
        elif parent in not_imported:
            reason = "parent_not_imported"
        elif parent in feature_ids:
            continue
        elif parent in epic_ids:
            reason = "parent_is_epic"
        elif parent in story_ids:
            reason = "parent_is_story"
        else:
            reason = "parent_not_found"
        result[row.row_number] = NeedsParent(reason, parent)

    return result
