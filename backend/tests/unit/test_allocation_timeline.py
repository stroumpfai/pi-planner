"""The pure side of dated allocations (ADR 0020): segments, scopes per day, plans."""
from datetime import date

import pytest

from app.schemas.team import (
    AllocationChangeAdd,
    AllocationChangeContinue,
    AllocationChangeDelete,
    AllocationChangeEdit,
    AllocationChangePeriod,
    MemberShare,
)
from app.services.allocation_changes import Edit, merged, plan_change, with_period
from app.services.allocation_timeline import (
    SINCE_EVER,
    Allocation,
    Assignment,
    Span,
    allocations_between,
    change_dates,
    changed_span,
    clamp,
    in_force_on,
    project_window,
    remaining_clash,
    segments,
    share_for,
)
from app.services.dated_versions import VersionRuleError
from app.services.team_capacity import Member, MemberCapacity, PatternVersion, Share

D = date


def _v(start: date, pct: int = 100, *, system_id: str = "", **kw: object) -> Allocation:
    return Allocation(system_id=system_id or f"v{start.isoformat()}", effective_from=start,
                      share_pct=pct, **kw)  # type: ignore[arg-type]


def _a(project: str, *versions: Allocation, start: date | None = None, end: date | None = None) -> Assignment:
    return Assignment(system_id=f"a-{project}", project_id=project, allocations=versions,
                      active_from=start, active_to=end)


ISK = _a("isk", _v(SINCE_EVER), _v(D(2026, 7, 1), 60), end=D(2026, 12, 31))
SEARCH = _a("search", _v(D(2027, 1, 1), remaining=True), start=D(2027, 1, 1))


def test_change_dates_are_new_versions_period_starts_and_the_day_after_an_end():
    assert change_dates([ISK, SEARCH]) == [D(2026, 7, 1), D(2027, 1, 1)]


def test_a_window_is_cut_at_every_change_inside_it():
    assert segments([ISK, SEARCH], D(2026, 12, 28), D(2027, 1, 8)) == [
        (D(2026, 12, 28), D(2026, 12, 31)), (D(2027, 1, 1), D(2027, 1, 8)),
    ]
    assert segments([ISK], D(2026, 3, 2), D(2026, 3, 13)) == [(D(2026, 3, 2), D(2026, 3, 13))]


def test_only_projects_served_that_day_are_in_force_and_the_remainder_ignores_the_rest():
    billing = _a("billing", _v(SINCE_EVER, 40))
    team = [ISK, billing, SEARCH]
    december = in_force_on(team, D(2026, 12, 1))
    assert set(december) == {"a-isk", "a-billing"}
    january = in_force_on(team, D(2027, 1, 4))
    assert set(january) == {"a-billing", "a-search"}
    allocation, scope = january["a-search"]
    # ISK has ended: Search takes what Billing alone leaves.
    assert share_for(allocation, scope, "anna") == Share(remaining_of=(Share(pct=40),))


def test_clamp_moves_a_date_into_the_period():
    assert clamp(ISK, D(2027, 5, 1)) == D(2026, 12, 31)
    assert clamp(SEARCH, D(2026, 5, 1)) == D(2027, 1, 1)
    assert clamp(SEARCH, D(2027, 5, 1)) == D(2027, 5, 1)


def _capacity(start: date, end: date) -> dict[str, MemberCapacity]:
    days = sum(1 for o in range((end - start).days + 1) if date.fromordinal(start.toordinal() + o).weekday() < 5)
    hours = days * 8.0
    return {"anna": MemberCapacity(member_id="anna", net_hours=hours, person_days=days,
                                   net_hours_by_version={D(2026, 1, 1): hours})}


ANNA = Member(
    member_id="anna",
    versions=(PatternVersion(effective_from=D(2026, 1, 1), worked=frozenset(
        (day, half) for day in range(5) for half in ("am", "pm"))),),
)


def test_a_sprint_across_an_end_counts_only_the_days_served():
    window = project_window(ISK, [ISK, SEARCH], [ANNA], 8.0, D(2026, 12, 28), D(2027, 1, 8), _capacity)
    # 28–31.12 is four working days at 60%.
    assert window.coverage == "part"
    assert window.person_days == pytest.approx(4 * 0.6)
    assert window.counted_person_days == 4
    after = project_window(ISK, [ISK, SEARCH], [ANNA], 8.0, D(2027, 1, 11), D(2027, 1, 22), _capacity)
    assert after.coverage == "none" and after.person_days == 0


def test_the_span_of_a_change_runs_from_the_first_to_the_last_day_that_differs():
    ended = _a("isk", _v(SINCE_EVER), _v(D(2026, 7, 1), 60), end=D(2026, 9, 30))
    assert changed_span([ISK], [ended]) == Span(start=D(2026, 10, 1), end=D(2026, 12, 31))
    assert changed_span([ISK], [ISK]) is None


def test_two_remainders_on_one_day_clash_but_one_after_the_other_do_not():
    early = _a("isk", _v(SINCE_EVER, remaining=True), end=D(2026, 12, 31))
    assert remaining_clash([early, SEARCH]) is None
    overlapping = _a("search", _v(D(2026, 12, 1), remaining=True), start=D(2026, 12, 1))
    clash = remaining_clash([early, overlapping])
    assert clash is not None and clash.on == D(2026, 12, 1)


def test_a_new_end_drops_later_versions_and_a_new_start_moves_the_one_in_force():
    history = _a("isk", _v(SINCE_EVER), _v(D(2026, 3, 1), 80), _v(D(2026, 7, 1), 60), _v(D(2026, 10, 1), 40))
    trimmed, dropped = with_period(history, D(2026, 4, 1), D(2026, 9, 15))
    assert [(v.effective_from, v.share_pct) for v in trimmed.allocations] == [
        (D(2026, 4, 1), 80), (D(2026, 7, 1), 60),
    ]
    assert dropped == [f"v{SINCE_EVER.isoformat()}", "v2026-10-01"]
    with pytest.raises(VersionRuleError):
        with_period(history, D(2026, 9, 1), D(2026, 8, 1))


def test_an_edit_keeps_what_it_does_not_name():
    scoped = _v(SINCE_EVER, 50, all_members=False, member_ids=frozenset({"anna", "bruno"}),
                overrides={"bruno": Share(days=2.0)})
    shares_only = merged(scoped, Edit(member_shares=[MemberShare(member_id="anna", share_pct=20)]))
    assert shares_only.member_ids == {"anna"}
    assert not shares_only.all_members and shares_only.overrides == {"anna": Share(pct=20)}
    pct = merged(_v(SINCE_EVER, remaining=True), Edit(share_pct=30))
    assert (pct.remaining, pct.share_pct) == (False, 30)
    taking = merged(scoped, Edit(remaining=True))
    assert taking.remaining and not taking.member_ids


def _plan(change: object, team: list[Assignment] | None = None) -> list[Assignment]:
    return plan_change(team or [ISK], "isk", change, {"isk": "ISK", "search": "Search"}).after  # type: ignore[arg-type]


def test_a_plan_adds_edits_and_deletes_versions_by_the_dated_version_rules():
    added = _plan(AllocationChangeAdd(action="add", effective_from=D(2026, 10, 1), share_pct=40))
    assert [v.share_pct for v in added[0].allocations] == [100, 60, 40]
    edited = _plan(AllocationChangeEdit(action="edit", version_id="v2026-07-01", share_pct=70))
    assert [v.share_pct for v in edited[0].allocations] == [100, 70]
    deleted = _plan(AllocationChangeDelete(action="delete", version_id="v2026-07-01"))
    assert len(deleted[0].allocations) == 1
    with pytest.raises(VersionRuleError):
        _plan(AllocationChangeDelete(action="delete", version_id=f"v{SINCE_EVER.isoformat()}"))
    with pytest.raises(VersionRuleError):
        _plan(AllocationChangeAdd(action="add", effective_from=D(2027, 2, 1)))
    with pytest.raises(LookupError):
        _plan(AllocationChangeDelete(action="delete", version_id="nope"))


def test_a_plan_can_end_one_project_and_continue_with_the_next():
    after = _plan(AllocationChangeContinue(
        action="continue", ends_on=D(2026, 9, 30), project_id="search", starts_on=D(2026, 10, 1),
        remaining=True,
    ))
    assert after[0].active_to == D(2026, 9, 30)
    assert after[1].project_id == "search" and after[1].active_from == D(2026, 10, 1)
    period = _plan(AllocationChangePeriod(action="period", active_to=D(2026, 6, 30)))
    assert len(period[0].allocations) == 1


# ── versions over a window ───────────────────────────────────────────────────


def _between(assignment: Assignment, start: date, end: date) -> list[tuple[date, int]]:
    return [(day, a.share_pct) for day, a in allocations_between(assignment, start, end)]


def test_the_versions_in_a_window_start_with_the_one_in_force_on_its_first_day() -> None:
    assert _between(ISK, D(2026, 6, 1), D(2026, 8, 31)) == [(D(2026, 6, 1), 100), (D(2026, 7, 1), 60)]
    assert _between(ISK, D(2026, 8, 1), D(2026, 8, 31)) == [(D(2026, 8, 1), 60)]


def test_the_versions_in_a_window_stop_at_the_period() -> None:
    late = _a("late", _v(SINCE_EVER), _v(D(2027, 3, 1), 50), start=D(2027, 2, 1), end=D(2027, 2, 28))
    # The period starts inside the window, and the March version is outside it.
    assert _between(late, D(2027, 1, 1), D(2027, 3, 31)) == [(D(2027, 2, 1), 100)]
    assert _between(late, D(2027, 4, 1), D(2027, 4, 30)) == []
