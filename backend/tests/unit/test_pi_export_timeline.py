"""The PNG export's timeline band: where a date sits, and how markers stack.

Both rules are ports of frontend/src/utils/timeline.ts (``datePosition`` and
``stackMarkers``), so these cases mirror its tests: a marker must land under the
same sprint, at the same point through it, in the export as on the board.
"""

from datetime import date
from types import SimpleNamespace
from typing import Any

import pytest

from app.services.pi_export import (
    PNGExportOptions,
    _date_x,
    _layout_timeline,
    stack_markers,
)

# PI 8 from the design review: five three-week sprints from 14.08.26.
SPANS: list[tuple[date, date] | None] = [
    (date(2026, 8, 14), date(2026, 9, 3)),
    (date(2026, 9, 4), date(2026, 9, 24)),
    (date(2026, 9, 25), date(2026, 10, 15)),
    (date(2026, 10, 16), date(2026, 11, 5)),
    (date(2026, 11, 6), date(2026, 11, 26)),
]


def test_a_date_sits_in_its_own_sprint_column_at_its_point_through_it() -> None:
    # 20.10 is day 5 (0-based 4) of Sprint 4's 21 days; its middle is 4.5/21 in.
    assert _date_x(date(2026, 10, 20), SPANS) == pytest.approx(3 + 4.5 / 21)
    assert _date_x(date(2026, 10, 20), SPANS, at=0.0) == pytest.approx(3 + 4 / 21)
    assert _date_x(date(2026, 10, 20), SPANS, at=1.0) == pytest.approx(3 + 5 / 21)


def test_sprints_of_different_lengths_keep_equal_columns() -> None:
    spans: list[tuple[date, date] | None] = [
        (date(2026, 1, 1), date(2026, 1, 10)),   # 10 days
        (date(2026, 1, 11), date(2026, 1, 30)),  # 20 days
    ]
    # The middle of each sprint is the middle of its column, whatever its length.
    assert _date_x(date(2026, 1, 5), spans, at=1.0) == pytest.approx(0.5)
    assert _date_x(date(2026, 1, 20), spans, at=1.0) == pytest.approx(1.5)


def test_dates_outside_the_sprints_clamp_to_an_edge() -> None:
    assert _date_x(date(2026, 1, 1), SPANS) == 0.0
    assert _date_x(date(2027, 1, 1), SPANS) == 5.0


def test_a_date_in_a_gap_sits_on_the_boundary_after_the_earlier_sprint() -> None:
    spans: list[tuple[date, date] | None] = [
        (date(2026, 1, 1), date(2026, 1, 10)),
        (date(2026, 1, 15), date(2026, 1, 24)),
    ]
    assert _date_x(date(2026, 1, 12), spans) == 1.0


def test_undated_sprints_keep_their_column() -> None:
    spans: list[tuple[date, date] | None] = [None, (date(2026, 1, 1), date(2026, 1, 10)), None]
    assert _date_x(date(2026, 1, 5), spans, at=1.0) == pytest.approx(1.5)
    assert _date_x(date(2025, 12, 1), spans) == 1.0
    assert _date_x(date(2026, 1, 5), [None, None]) is None


def test_markers_that_would_overlap_move_to_the_next_row() -> None:
    placements, rows = stack_markers([(10, 50), (40, 50), (200, 50)], 400, gap=8, anchor=5)
    assert [p.row for p in placements] == [0, 1, 0]
    assert rows == 2


def test_a_marker_reuses_the_first_row_it_clears() -> None:
    placements, rows = stack_markers([(10, 50), (40, 50), (70, 50)], 400, gap=8, anchor=5)
    # The third starts at 65: clear of the first (ends 55, + 8 gap = 63) on row 0.
    assert [p.row for p in placements] == [0, 1, 0]
    assert rows == 2


def test_placements_come_back_in_input_order() -> None:
    placements, _ = stack_markers([(200, 50), (10, 50)], 400, gap=8, anchor=5)
    assert placements[0].left == 195
    assert placements[1].left == 5


def test_a_label_that_would_run_off_the_right_edge_flips_left() -> None:
    (p,), _ = stack_markers([(390, 80)], 400, gap=8, anchor=5)
    assert p.flip
    assert p.left == 390 + 5 - 80


def test_no_markers_is_still_one_row() -> None:
    assert stack_markers([], 400, gap=8, anchor=5) == ([], 1)


def _ctx(*, show_events: bool = True, events: list[Any] | None = None,
         holidays: list[Any] | None = None, dated: bool = True) -> Any:
    sprints = [
        SimpleNamespace(sprint_index=i, start_date=span[0] if dated and span else None,
                        end_date=span[1] if dated and span else None)
        for i, span in enumerate(SPANS)
    ]
    return SimpleNamespace(
        opts=PNGExportOptions(show_events=show_events), sprints=sprints, num_sprints=5,
        events=events or [], holidays=holidays or [],
    )


def _event(name: str, day: date, kind: str = "release") -> Any:
    return SimpleNamespace(name=name, event_date=day, event_type=kind)


def test_the_band_is_left_out_when_it_is_off_or_has_nothing_to_show() -> None:
    release = _event("Release X", date(2026, 10, 20))
    assert _layout_timeline(_ctx(show_events=False, events=[release]), 11.0) is None
    assert _layout_timeline(_ctx(), 11.0) is None
    assert _layout_timeline(_ctx(events=[release], dated=False), 11.0) is None


def test_close_events_stack_and_the_band_grows_with_them() -> None:
    one = _layout_timeline(_ctx(events=[_event("Release X", date(2026, 10, 20))]), 11.0)
    three = _layout_timeline(_ctx(events=[
        _event("Release X", date(2026, 10, 20)),
        _event("Go-live", date(2026, 11, 4), "deadline"),
        _event("Customer demo", date(2026, 11, 6), "milestone"),
    ]), 11.0)
    assert one is not None and three is not None
    assert one.rows == 1
    assert three.rows > 1
    assert three.height > one.height
    assert three.markers[0].x == pytest.approx(3 + 4.5 / 21)


def test_a_holiday_spans_its_whole_days() -> None:
    holiday = SimpleNamespace(label="Christmas", start_date=date(2026, 11, 9), end_date=date(2026, 11, 10))
    timeline = _layout_timeline(_ctx(holidays=[holiday]), 11.0)
    assert timeline is not None
    ((left, right, h, named),) = timeline.holidays
    assert h is holiday
    assert left == pytest.approx(4 + 3 / 21)
    assert right == pytest.approx(4 + 5 / 21)
    assert timeline.markers == []
    # Two days of a 2.2-inch column are ~0.2 in: too narrow to name "Christmas".
    assert not named
    assert not timeline.label_row


def test_a_holiday_wide_enough_is_named_in_a_strip_of_its_own() -> None:
    holiday = SimpleNamespace(label="Fair", start_date=date(2026, 11, 9), end_date=date(2026, 11, 13))
    release = _event("Release X", date(2026, 10, 20))
    plain = _layout_timeline(_ctx(events=[release]), 11.0)
    named = _layout_timeline(_ctx(events=[release], holidays=[holiday]), 11.0)
    assert plain is not None and named is not None
    assert named.label_row
    assert named.rows == plain.rows
    assert named.height > plain.height
