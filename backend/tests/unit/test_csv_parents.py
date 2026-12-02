"""Which CSV rows lack a valid parent (ADR 0017)."""
from typing import Any

from app.schemas.csv_import import CsvRow
from app.services.csv_parents import NeedsParent, parentless_rows


def _row(n: int, item_type: str, user_id: int | None, parent_id: int | None) -> CsvRow:
    return CsvRow(row_number=n, item_type=item_type, user_id=user_id, title=f"row {n}", parent_id=parent_id)


def _judge(rows: list[CsvRow], **project: Any) -> dict[int, NeedsParent]:
    return parentless_rows(
        rows,
        project_feature_ids=project.get("features", set()),
        project_story_ids=project.get("stories", set()),
        project_epic_ids=project.get("epics", set()),
        file_epic_ids=project.get("file_epics", set()),
        removed_feature_ids=project.get("removed", set()),
    )


def test_a_complete_tree_is_all_kept():
    assert _judge([
        _row(2, "feature", 101, 900),
        _row(3, "story", 201, 101),
        _row(4, "bug", 202, 101),
    ]) == {}


def test_a_blank_parent_sets_any_row_aside():
    assert _judge([
        _row(2, "feature", 101, None),
        _row(3, "story", 201, None),
        _row(4, "bug", None, None),
    ]) == {
        2: NeedsParent("no_parent", None),
        3: NeedsParent("no_parent", None),
        4: NeedsParent("no_parent", None),
    }


def test_a_row_without_an_id_is_set_aside_once_its_parent_is_sound():
    assert _judge([
        _row(2, "feature", None, 900),
        _row(3, "story", None, 101),
        _row(4, "bug", None, 101),
    ], features={101}) == {
        2: NeedsParent("no_id", 900),
        3: NeedsParent("no_id", 101),
        4: NeedsParent("no_id", 101),
    }


def test_a_wrong_parent_is_reported_before_a_missing_id():
    assert _judge([
        _row(2, "feature", None, None),
        _row(3, "story", None, 4711),
    ]) == {
        2: NeedsParent("no_parent", None),
        3: NeedsParent("parent_not_found", 4711),
    }


def test_a_story_parent_found_nowhere_is_not_found():
    assert _judge([_row(3, "story", 201, 4711)]) == {3: NeedsParent("parent_not_found", 4711)}


def test_a_story_parent_in_the_project_is_kept():
    assert _judge([_row(3, "story", 201, 101)], features={101}) == {}


def test_a_story_under_an_epic_is_set_aside_wherever_the_epic_is_known():
    rows = [_row(3, "story", 201, 900)]
    assert _judge(rows, file_epics={900}) == {3: NeedsParent("parent_is_epic", 900)}
    assert _judge(rows, epics={900}) == {3: NeedsParent("parent_is_epic", 900)}
    # A feature row in the file names its Epic too.
    assert _judge([_row(2, "feature", 101, 900), *rows]) == {3: NeedsParent("parent_is_epic", 900)}


def test_a_story_under_a_story_is_set_aside():
    assert _judge([_row(3, "story", 301, 201)], stories={201}) == {3: NeedsParent("parent_is_story", 201)}
    assert _judge([
        _row(3, "story", 201, None),
        _row(4, "story", 301, 201),
    ])[4] == NeedsParent("parent_is_story", 201)


def test_a_feature_under_a_feature_or_a_story_is_set_aside():
    assert _judge([_row(2, "feature", 102, 101)], features={101}) == {2: NeedsParent("parent_is_feature", 101)}
    assert _judge([_row(2, "feature", 102, 201)], stories={201}) == {2: NeedsParent("parent_is_story", 201)}


def test_a_feature_parent_that_is_unknown_is_taken_as_its_epic():
    """Without Epic rows an Epic ID can't be confirmed, and the older export has none."""
    assert _judge([_row(2, "feature", 101, 4711)]) == {}


def test_a_story_under_a_removed_feature_says_so():
    assert _judge([_row(3, "story", 201, 101)], removed={101}) == {3: NeedsParent("parent_removed", 101)}


def test_stories_of_a_new_feature_set_aside_wait_with_it():
    assert _judge([
        _row(2, "feature", 101, None),
        _row(3, "story", 201, 101),
    ]) == {
        2: NeedsParent("no_parent", None),
        3: NeedsParent("parent_not_imported", 101),
    }


def test_stories_of_an_existing_feature_set_aside_still_import():
    """The feature's row waits for its Epic, but its stories' parent is real."""
    assert _judge([
        _row(2, "feature", 101, None),
        _row(3, "story", 201, 101),
    ], features={101}) == {2: NeedsParent("no_parent", None)}
