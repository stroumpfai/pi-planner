"""The Achievement forecast maths (spec/achievement-forecast.md §3), with no database.

The worked example of §4 is pinned cell by cell, as the view displays it, so the
spec and the code cannot drift apart. The other cases cover the rules that a
glance at the screen would not catch: carry-over, a short calendar, a sprint
with no Capacity, a closed sprint with Velocity 0, and no look-ahead.
"""
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal

import pytest

from app.services.achievement import (
    CalendarSprint,
    Forecast,
    ProjectSprint,
    ProjectTotalsInput,
    effort_split_per_column,
    measured_per_column,
    rolling_forecast,
    team_totals,
)


def shown(value: float | None, places: str = "1") -> str | None:
    """A figure as the view displays it: rounded half-up, never banker's rounding."""
    if value is None:
        return None
    return str(Decimal(str(value)).quantize(Decimal(places), rounding=ROUND_HALF_UP))


# ── the §4 worked example ────────────────────────────────────────────────────

# Ten three-week sprints, the last six being 08.3 … 09.3. 09.1 runs 27 Nov – 17 Dec.
FIRST_START = date(2026, 7, 3)
CALENDAR = [
    CalendarSprint(
        f"s{n}",
        FIRST_START + timedelta(days=21 * n),
        FIRST_START + timedelta(days=21 * n + 20),
    )
    for n in range(10)
]
TODAY = date(2026, 12, 8)  # inside 09.1

ISK_CAPACITY: list[float | None] = [45.0, 44.0, 47.0, 42.0, 46.0, 49.0, 46.0, 43.2, 45.6, 45.6]
ISK_VELOCITY: list[float | None] = [38, 40, 43, 37, 40, 44, 39, 12, 0, 0]
SHOWN = slice(4, 10)  # 08.3 … 09.3, the columns of the §4 table


def isk_forecast(window: int = 5) -> tuple[list[bool], Forecast]:
    measured = measured_per_column(CALENDAR, ISK_VELOCITY, TODAY)
    return measured, rolling_forecast(ISK_CAPACITY, ISK_VELOCITY, measured, window)


def test_the_calendar_matches_the_worked_example() -> None:
    assert CALENDAR[7].start_date == date(2026, 11, 27)
    assert CALENDAR[7].end_date == date(2026, 12, 17)


def test_worked_example_measured_sprints() -> None:
    measured, _ = isk_forecast()
    # Seven closed sprints; 09.1 is running, 09.2 and 09.3 are ahead.
    assert measured == [True] * 7 + [False] * 3


def test_worked_example_avg_capacity() -> None:
    _, forecast = isk_forecast()
    assert [shown(v, "0.1") for v in forecast.avg_capacity[SHOWN]] == [
        "44.8", "45.6", "46.0", "45.2", "46.0", "45.9",
    ]


def test_worked_example_avg_velocity_carries_over_from_08_5() -> None:
    _, forecast = isk_forecast()
    assert [shown(v, "0.1") for v in forecast.avg_velocity[SHOWN]] == [
        "39.6", "40.8", "40.6", "40.6", "40.6", "40.6",
    ]


def test_worked_example_planning_factor() -> None:
    _, forecast = isk_forecast()
    assert [shown(v, "0.01") for v in forecast.planning_factor[SHOWN]] == [
        "0.88", "0.89", "0.88", "0.90", "0.88", "0.88",
    ]


def test_worked_example_predicted_velocity() -> None:
    _, forecast = isk_forecast()
    assert [shown(v) for v in forecast.predicted_velocity[SHOWN]] == [
        "41", "43", "41", "38", "41", "40",
    ]
    # 08.4: 49.0 × (39.6 / 44.8) = 43.3, computed from the unrounded factor.
    assert forecast.predicted_velocity[5] == pytest.approx(49.0 * 39.6 / 44.8)


def test_worked_example_team_totals() -> None:
    totals = team_totals(
        [
            ProjectTotalsInput(True, 0.9, achieved=[40], effort=[45]),
            ProjectTotalsInput(True, 0.8, achieved=[9], effort=[11]),
        ],
        [57.5],
    )
    assert shown(totals.achieved_pd[0], "0.1") == "55.7"
    assert shown(totals.effort_pd[0], "0.1") == "63.8"
    of_effort, of_available = totals.realised_of_effort[0], totals.realised[0]
    assert of_effort is not None and of_available is not None
    assert shown(100 * of_effort) == "87"
    assert shown(100 * of_available) == "97"


# ── measured ─────────────────────────────────────────────────────────────────

S1 = CalendarSprint("s1", date(2026, 4, 6), date(2026, 4, 17))
UNDATED = CalendarSprint("u", None, None)


@pytest.mark.parametrize(
    ("today", "velocity", "expected"),
    [
        (date(2026, 4, 18), 5.0, True),  # the day after the sprint ends
        (date(2026, 4, 17), 5.0, False),  # its last day: still running
        (date(2026, 4, 10), 5.0, False),  # running
        (date(2026, 3, 1), 0.0, False),  # ahead
        (date(2026, 5, 1), 0.0, False),  # closed with Velocity 0: missing, per the Brief
        (date(2026, 5, 1), None, False),  # no done State: unknown
    ],
)
def test_measured(today: date, velocity: float | None, expected: bool) -> None:
    assert measured_per_column([S1], [velocity], today) == [expected]


def test_an_undated_sprint_is_never_measured() -> None:
    assert measured_per_column([UNDATED], [5.0], date(2030, 1, 1)) == [False]


# ── rolling forecast ─────────────────────────────────────────────────────────


def test_a_window_of_one_is_the_sprint_itself() -> None:
    forecast = rolling_forecast([10.0, 20.0], [5.0, 8.0], [True, True], window=1)
    assert forecast.avg_capacity == [10.0, 20.0]
    assert forecast.avg_velocity == [5.0, 8.0]
    assert forecast.planning_factor == [0.5, 0.4]
    assert forecast.predicted_velocity == [None, 20.0 * 0.5]


def test_a_window_of_three_drops_older_sprints() -> None:
    forecast = rolling_forecast(
        [10.0, 20.0, 30.0, 40.0], [1.0, 2.0, 3.0, 4.0], [True] * 4, window=3
    )
    assert forecast.avg_capacity == [10.0, 15.0, 20.0, 30.0]
    assert forecast.avg_velocity == [1.0, 1.5, 2.0, 3.0]


def test_a_calendar_shorter_than_the_window_averages_what_there_is() -> None:
    forecast = rolling_forecast([10.0, 20.0], [4.0, 6.0], [True, True], window=5)
    assert forecast.avg_capacity == [10.0, 15.0]
    assert forecast.avg_velocity == [4.0, 5.0]


def test_carry_over_runs_across_several_unmeasured_sprints() -> None:
    forecast = rolling_forecast(
        [10.0, 10.0, 10.0, 10.0], [6.0, 0.0, 3.0, 0.0], [True, False, False, False], window=5
    )
    assert forecast.avg_velocity == [6.0, 6.0, 6.0, 6.0]


def test_an_unmeasured_sprint_is_skipped_not_averaged_as_zero() -> None:
    forecast = rolling_forecast(
        [10.0, 10.0, 10.0], [6.0, 0.0, 9.0], [True, False, True], window=5
    )
    assert forecast.avg_velocity[2] == pytest.approx(7.5)


def test_future_capacity_counts_in_the_capacity_average() -> None:
    forecast = rolling_forecast([10.0, 30.0], [5.0, 0.0], [True, False], window=5)
    assert forecast.avg_capacity == [10.0, 20.0]
    assert forecast.avg_velocity == [5.0, 5.0]
    assert forecast.planning_factor == [0.5, 0.25]


def test_a_null_capacity_reads_dash_and_is_skipped_in_later_averages() -> None:
    forecast = rolling_forecast([10.0, None, 30.0], [5.0, 5.0, 5.0], [True, True, True], window=5)
    assert forecast.avg_capacity == [10.0, None, 20.0]
    assert forecast.planning_factor[1] is None
    assert forecast.predicted_velocity[1] is None
    # No factor for the sprint before: no prediction either (§3.1, null never zero).
    assert forecast.predicted_velocity[2] is None
    assert forecast.planning_factor[2] == pytest.approx(5.0 / 20.0)


def test_nothing_ever_measured_means_no_velocity_average_and_no_prediction() -> None:
    forecast = rolling_forecast([10.0, 10.0], [None, None], [False, False], window=5)
    assert forecast.avg_velocity == [None, None]
    assert forecast.planning_factor == [None, None]
    assert forecast.predicted_velocity == [None, None]


def test_the_first_sprint_has_no_prediction() -> None:
    forecast = rolling_forecast([10.0], [5.0], [True], window=5)
    assert forecast.predicted_velocity == [None]


def test_a_later_sprint_never_changes_an_earlier_figure() -> None:
    measured, full = isk_forecast()
    for cut in range(1, len(CALENDAR)):
        part = rolling_forecast(ISK_CAPACITY[:cut], ISK_VELOCITY[:cut], measured[:cut], 5)
        assert part.avg_capacity == full.avg_capacity[:cut]
        assert part.avg_velocity == full.avg_velocity[:cut]
        assert part.planning_factor == full.planning_factor[:cut]
        assert part.predicted_velocity == full.predicted_velocity[:cut]


@pytest.mark.parametrize("window", [0, -1])
def test_a_window_below_one_is_refused(window: int) -> None:
    with pytest.raises(ValueError, match="window"):
        rolling_forecast([1.0], [1.0], [True], window)


def test_sequences_of_different_lengths_are_refused() -> None:
    with pytest.raises(ValueError, match="same length"):
        rolling_forecast([1.0, 2.0], [1.0], [True, True], 5)


# ── effort split ─────────────────────────────────────────────────────────────

S2 = CalendarSprint("s2", date(2026, 4, 20), date(2026, 5, 1))


def test_uncommitted_is_effort_minus_committed() -> None:
    split = effort_split_per_column(
        [S1], [ProjectSprint("s1", S1.start_date, S1.end_date, 47.0, committed_effort=32.0)]
    )
    assert (split.effort, split.committed, split.uncommitted) == ([47.0], [32.0], [15.0])


def test_nothing_flagged_is_all_uncommitted() -> None:
    split = effort_split_per_column([S1], [ProjectSprint("s1", S1.start_date, S1.end_date, 30.0)])
    assert (split.effort, split.committed, split.uncommitted) == ([30.0], [0.0], [30.0])


def test_the_split_sums_several_sprints_on_identical_dates() -> None:
    split = effort_split_per_column(
        [S1],
        [
            ProjectSprint("b1", S1.start_date, S1.end_date, 3.0, committed_effort=2.0),
            ProjectSprint("b2", S1.start_date, S1.end_date, 4.0, committed_effort=1.0),
        ],
    )
    assert (split.effort, split.committed, split.uncommitted) == ([7.0], [3.0], [4.0])


def test_the_split_is_none_where_no_sprint_matches_or_undated() -> None:
    split = effort_split_per_column(
        [S1, S2, UNDATED], [ProjectSprint("s1", S1.start_date, S1.end_date, 5.0)]
    )
    assert split.effort == [5.0, None, None]
    assert split.committed == [0.0, None, None]
    assert split.uncommitted == [5.0, None, None]


def test_committed_never_exceeds_the_effort_placed() -> None:
    split = effort_split_per_column(
        [S1], [ProjectSprint("s1", S1.start_date, S1.end_date, 5.0, committed_effort=8.0)]
    )
    assert (split.committed, split.uncommitted) == ([5.0], [0.0])


# ── team totals ──────────────────────────────────────────────────────────────


def test_effort_converts_through_each_factor_and_skips_manual_projects() -> None:
    totals = team_totals(
        [
            ProjectTotalsInput(True, 0.5, achieved=[2], effort=[10]),
            ProjectTotalsInput(False, 1.0, achieved=[99], effort=[99]),
        ],
        [30.0],
    )
    assert totals.effort_pd == [20.0]
    assert totals.realised_of_effort == [pytest.approx(0.2)]


def test_realised_of_effort_over_no_effort_is_none() -> None:
    totals = team_totals([ProjectTotalsInput(True, 1.0, achieved=[0], effort=[0])], [10.0])
    assert totals.effort_pd == [0.0]
    assert totals.realised_of_effort == [None]
    assert totals.realised == [0.0]


def test_a_project_without_effort_leaves_the_effort_total_unknown() -> None:
    totals = team_totals([ProjectTotalsInput(True, 1.0, achieved=[4])], [10.0])
    assert totals.effort_pd == [None]
    assert totals.realised_of_effort == [None]
