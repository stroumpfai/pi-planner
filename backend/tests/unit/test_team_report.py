"""The Team report's pure helpers (spec/teams.md §7.7) — no database."""
from datetime import date

from app.services.occurrences import ScheduleRule
from app.services.team_report import (
    AM,
    FULL,
    OFF,
    PM,
    ReportColumn,
    SprintCell,
    absence_lines,
    merge_spans,
    pattern_cells,
    sprint_cell,
    sprint_text,
    total_cell,
    versions_changing_within,
    weekend_needed,
    window_of,
)
from tests.unit.test_team_capacity import member, pattern

# Mon 5 – Fri 16 Oct 2026, ten working days.
START = date(2026, 10, 5)
END = date(2026, 10, 16)
SPRINT = ReportColumn("PI.1", START, END)


def test_pattern_cells_render_both_halves_one_half_or_neither():
    version = pattern("mon-wed,thu_am,fri_pm")
    assert pattern_cells(version) == [FULL, FULL, FULL, AM, PM, OFF, OFF]


def test_weekend_columns_only_when_someone_works_a_weekend_half():
    assert not weekend_needed([pattern("mon-fri"), pattern("mon-thu")])
    assert weekend_needed([pattern("mon-fri"), pattern("tue-fri,sat_am")])


def test_versions_changing_within_take_effect_after_the_first_day_and_by_the_last():
    on_first = pattern("mon-fri", effective_from=START)
    inside = pattern("mon-thu", effective_from=date(2026, 10, 12))
    on_last = pattern("mon-wed", effective_from=END)
    before = pattern("mon-fri", effective_from=date(2026, 1, 1))
    after = pattern("mon-fri", effective_from=date(2026, 10, 17))
    versions = [before, on_first, inside, on_last, after]
    # The first day's version is the one in effect, already shown, not a change.
    assert versions_changing_within(versions, START, END) == [inside, on_last]


def _range(start: date, end: date, start_half="am", end_half="pm") -> ScheduleRule:
    return ScheduleRule(kind="range", start_date=start, end_date=end,
                        start_half=start_half, end_half=end_half)


def test_a_range_absence_is_clipped_at_both_window_ends():
    rule = _range(date(2026, 9, 28), date(2026, 10, 30))
    assert absence_lines([rule], START, END) == ["Absent: 05.10.2026 – 16.10.2026"]


def test_half_day_edges_are_named():
    assert absence_lines([_range(date(2026, 10, 6), date(2026, 10, 8), "pm", "am")], START, END) == [
        "Absent: 06.10.2026 (pm) – 08.10.2026 (am)"
    ]
    assert absence_lines([_range(date(2026, 10, 14), date(2026, 10, 14), "am", "am")], START, END) == [
        "Absent: 14.10.2026 (am)"
    ]
    assert absence_lines([_range(date(2026, 10, 14), date(2026, 10, 14))], START, END) == [
        "Absent: 14.10.2026"
    ]


def test_overlapping_ranges_merge_into_one_span():
    rules = [_range(date(2026, 10, 5), date(2026, 10, 7)), _range(date(2026, 10, 7), date(2026, 10, 9))]
    assert absence_lines(rules, START, END) == ["Absent: 05.10.2026 – 09.10.2026"]


def test_a_gap_of_one_half_keeps_two_spans():
    spans = merge_spans([(date(2026, 10, 5), "am"), (date(2026, 10, 6), "am")])
    assert [s.text() for s in spans] == ["05.10.2026 (am)", "06.10.2026 (am)"]


def test_recurring_rules_read_as_their_sentence_not_their_dates():
    weekly = ScheduleRule(kind="weekly", start_date=date(2026, 1, 7), weekday=2, halves=("pm",))
    fortnightly = ScheduleRule(
        kind="interval", start_date=date(2026, 1, 2), weekday=4, interval_weeks=2,
        end_date=date(2026, 12, 31),
    )
    assert absence_lines([weekly, fortnightly], START, END) == [
        "Absent: every Wednesday pm, from 07.01.2026, ongoing",
        "Absent: every 2nd Friday am, pm, from 02.01.2026 until 31.12.2026",
    ]


def test_a_recurring_rule_that_does_not_reach_the_window_is_left_out():
    ended = ScheduleRule(kind="weekly", start_date=date(2026, 1, 7), weekday=2,
                         end_date=date(2026, 3, 1))
    assert absence_lines([ended], START, END) == []


def test_absent_days_exclude_halves_the_member_does_not_work():
    part_timer = member("p", pattern("mon-thu"))
    fridays_off = {(date(2026, 10, 9), h) for h in ("am", "pm")}
    cell = sprint_cell(part_timer, 8.0, SPRINT, absent=lambda m, d, h: (d, h) in fridays_off)
    assert cell == SprintCell(absent_half_days=0, contracted_half_days=16)
    assert sprint_text(cell) == "0 / 8"


def test_holidays_are_split_out_from_leave():
    full_time = member("f", pattern("mon-fri"))
    monday = date(2026, 10, 5)
    cell = sprint_cell(
        full_time, 8.0, SPRINT,
        absent=lambda m, d, h: d in (monday, date(2026, 10, 6)),
        holiday=lambda m, d, h: d == monday,
    )
    assert cell is not None
    # Leave on the holiday is not leave spent (public-holidays.md §4.2).
    assert (cell.leave_days, cell.holiday_days, cell.working_days) == (1, 1, 10)
    assert sprint_text(cell) == "1 + 1 PH / 10"


def test_a_member_active_from_mid_sprint_counts_only_active_days():
    joiner = member("j", pattern("mon-fri"), active_from=date(2026, 10, 12))
    assert sprint_text(sprint_cell(joiner, 8.0, SPRINT)) == "0 / 5"


def test_a_member_inactive_across_the_sprint_is_flagged_not_zeroed():
    leaver = member("l", pattern("mon-fri"), active_to=date(2026, 9, 30))
    cell = sprint_cell(leaver, 8.0, SPRINT)
    assert cell is not None and not cell.active
    assert sprint_text(cell) == "not active"


def test_an_undated_sprint_reads_as_unknown():
    assert sprint_cell(member("m", pattern("mon-fri")), 8.0, ReportColumn("PI.2")) is None
    assert sprint_text(None) == "—"


def test_totals_sum_present_cells():
    total = total_cell([SprintCell(2, 0, 20), None, SprintCell(1, 1, 10)])
    assert total == SprintCell(3, 1, 30)


def test_the_window_spans_the_dated_columns_only():
    columns = [ReportColumn("a", START, END), ReportColumn("b"), ReportColumn("c", date(2026, 10, 19), date(2026, 10, 30))]
    assert window_of(columns) == (START, date(2026, 10, 30))
    assert window_of([ReportColumn("b")]) is None


# ── a long increment's Absences table is cut into readable tables ───────────────


def test_a_six_sprint_increment_keeps_one_absences_table():
    from app.services.team_report import sprint_column_slices

    assert sprint_column_slices(6) == [slice(0, 6)]


def test_twenty_six_sprints_are_cut_into_tables_a_page_can_hold():
    """Found in the cadence manual session: 26 sprint columns on one landscape page
    left each header overlapping the next and the names one letter per line."""
    from app.services.team_report import MAX_SPRINT_COLUMNS, sprint_column_slices

    slices = sprint_column_slices(26)
    covered = [i for s in slices for i in range(26)[s]]
    assert covered == list(range(26))
    assert all(s.stop - s.start <= MAX_SPRINT_COLUMNS for s in slices)
    assert len(slices) > 1


def test_an_increment_without_sprint_columns_still_gets_its_table():
    from app.services.team_report import sprint_column_slices

    assert sprint_column_slices(0) == [slice(0, 0)]
