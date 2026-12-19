"""The alignment comparison itself, with no database in the way (§6.8).

`conflicts_between` is pure over two lists of PI windows, so the cases that are
awkward to stage through the API — an undated sprint, two PIs that never meet,
a PI with no dated sprint at all — are cheap to state here.
"""
from datetime import date

from app.services.sprint_alignment import PIWindow, conflicts_between

# Sprints are paired by date, never by index (ADR 0025): the cases below the
# original ones are what index pairing got wrong.


def _window(
    project: str,
    pi: str,
    sprints: dict[int, tuple[str, str]],
    span: tuple[str, str] | None = None,
) -> PIWindow:
    dated = {
        index: (date.fromisoformat(start), date.fromisoformat(end))
        for index, (start, end) in sprints.items()
    }
    if dated:
        start = min(pair[0] for pair in dated.values())
        end = max(pair[1] for pair in dated.values())
    elif span is not None:
        start, end = date.fromisoformat(span[0]), date.fromisoformat(span[1])
    else:
        start, end = None, None  # type: ignore[assignment]
    return PIWindow(
        project_id=project,
        project_name=project,
        pi_id=f"{project}-{pi}",
        pi_name=pi,
        start=start,
        end=end,
        sprints=dated,
    )


_ISK = {0: ("2026-04-06", "2026-04-17"), 1: ("2026-04-20", "2026-05-01")}


def test_identical_calendars_agree():
    mine = [_window("isk", "PI-7", _ISK)]
    theirs = [_window("dx", "Q2", _ISK)]
    assert conflicts_between(mine, theirs) == []


def test_a_shifted_sprint_is_a_conflict_naming_both_ranges():
    mine = [_window("isk", "PI-7", _ISK)]
    theirs = [_window("dx", "Q2", {**_ISK, 1: ("2026-04-21", "2026-05-02")})]

    found = conflicts_between(mine, theirs)
    assert len(found) == 1
    assert found[0].sprint_index == 1
    assert found[0].start_date == date(2026, 4, 20)
    assert found[0].other_start_date == date(2026, 4, 21)
    assert "Q2" in found[0].message() and "PI-7" in found[0].message()


def test_pis_that_never_overlap_are_never_compared():
    mine = [_window("isk", "PI-7", _ISK)]
    theirs = [_window("dx", "Q4", {0: ("2026-10-05", "2026-10-16")})]
    assert conflicts_between(mine, theirs) == []


def test_a_sprint_facing_an_undated_one_is_not_a_conflict():
    # Undated is not misaligned; it is not yet placed.
    mine = [_window("isk", "PI-7", _ISK)]
    theirs = [_window("dx", "Q2", {0: ("2026-04-06", "2026-04-17")})]
    assert conflicts_between(mine, theirs) == []


def test_a_pi_with_no_dated_sprint_cannot_overlap_anything():
    mine = [_window("isk", "PI-7", _ISK)]
    # Its span comes from its own PI dates, but it has no sprint to disagree over.
    theirs = [_window("dx", "Q2", {}, span=("2026-04-06", "2026-05-01"))]
    assert conflicts_between(mine, theirs) == []


def test_a_project_is_never_compared_against_itself():
    mine = [_window("isk", "PI-7", _ISK)]
    theirs = [_window("isk", "PI-8", {**_ISK, 0: ("2026-04-07", "2026-04-18")})]
    # Alignment is between projects. Two PIs of the *same* project overlapping is
    # a different problem, and not this rule's to police.
    assert conflicts_between(mine, theirs) == []


def _fortnights(first: str, count: int) -> dict[int, tuple[str, str]]:
    """*count* back-to-back two-week sprints, Monday to Friday of the next week."""
    start = date.fromisoformat(first)
    out = {}
    for k in range(count):
        begin = start.toordinal() + 14 * k
        out[k] = (date.fromordinal(begin).isoformat(), date.fromordinal(begin + 11).isoformat())
    return out


def test_pis_offset_by_one_sprint_on_the_same_rhythm_agree():
    # Index pairing compared sprint 1 with sprint 1 — different fortnights — and
    # refused every index, although the calendars line up exactly.
    mine = [_window("isk", "PI-7", _fortnights("2026-04-06", 5))]
    theirs = [_window("dx", "Q2", _fortnights("2026-04-20", 5))]
    assert conflicts_between(mine, theirs) == []


def test_a_six_sprint_quarter_beside_a_five_sprint_pi_on_the_same_rhythm_agrees():
    mine = [_window("isk", "PI-7", _fortnights("2026-04-06", 5))]
    theirs = [
        _window("dx", "Q2", _fortnights("2026-03-23", 6)),
        _window("dx", "Q3", _fortnights("2026-06-01", 6)),
    ]
    assert conflicts_between(mine, theirs) == []
    assert conflicts_between(theirs, mine) == []


def test_a_partial_overlap_is_a_conflict_naming_both_sprint_numbers():
    mine = [_window("isk", "PI-7", _fortnights("2026-04-06", 3))]
    # One week out of step: each of their sprints straddles two of ours.
    theirs = [_window("dx", "Q2", _fortnights("2026-04-13", 2))]

    found = conflicts_between(mine, theirs)
    pairs = [(c.sprint_index, c.other_sprint_index) for c in found]
    assert pairs == [(0, 0), (1, 0), (1, 1), (2, 1)]
    first = found[1].as_dict()
    assert first["sprint_number"] == 2 and first["other_sprint_number"] == 1
    assert found[1].message().startswith("Sprint 2 of PI-7 runs 20.04.2026–01.05.2026, but sprint 1 of 'dx' Q2")


def test_sprints_of_different_index_that_coincide_agree_and_same_index_need_not():
    # Their sprint 0 is our sprint 2: the same fortnight, so no conflict, even
    # though their sprint 0 and our sprint 0 are different dates.
    mine = [_window("isk", "PI-7", _fortnights("2026-04-06", 3))]
    theirs = [_window("dx", "Q2", {0: _fortnights("2026-04-06", 3)[2]})]
    assert conflicts_between(mine, theirs) == []


def test_a_sprint_overlap_outside_the_served_days_is_not_a_conflict():
    # The team serves isk until 10 April and dx from 13 April. Their sprints
    # overlap 13–17 April, but isk is no longer served then: a handover, not a
    # shared calendar (ADR 0020).
    mine = [_window("isk", "PI-7", {0: ("2026-04-06", "2026-04-17")})]
    theirs = [_window("dx", "Q2", {0: ("2026-04-08", "2026-04-21")})]
    periods = {"isk": (None, date(2026, 4, 10)), "dx": (date(2026, 4, 13), None)}
    assert conflicts_between(mine, theirs, periods) == []
    # Served together on those days, the same two sprints do conflict.
    assert len(conflicts_between(mine, theirs, {"isk": (None, None), "dx": (None, None)})) == 1
