"""The PI forecast's small decisions, with no database (spec/pi-plan-baseline.md §2.2)."""
from datetime import date

import pytest

from app.schemas.team_capacity import ShareShown
from app.services.pi_forecast import _share_on, sprint_status

START, END = date(2026, 4, 6), date(2026, 4, 17)


@pytest.mark.parametrize(
    ("today", "expected"),
    [
        (date(2026, 4, 5), "future"),
        (date(2026, 4, 6), "running"),  # first day
        (date(2026, 4, 17), "running"),  # last day: not over yet
        (date(2026, 4, 18), "closed"),
    ],
)
def test_a_sprint_closes_the_day_after_its_last(today: date, expected: str) -> None:
    assert sprint_status(START, END, today) == expected


def test_an_undated_sprint_is_never_closed() -> None:
    assert sprint_status(None, None, date(2030, 1, 1)) == "future"
    assert sprint_status(START, None, date(2030, 1, 1)) == "future"


def _share(day: date, pct: int) -> ShareShown:
    return ShareShown(from_date=day, share_pct=pct)


def test_the_share_in_force_on_the_sprints_first_day() -> None:
    shares = [_share(date(2026, 1, 1), 60), _share(date(2026, 4, 10), 40)]
    assert _share_on(shares, date(2026, 4, 6)) == shares[0]
    assert _share_on(shares, date(2026, 4, 10)) == shares[1]
    assert _share_on(shares, date(2026, 5, 1)) == shares[1]


def test_no_share_without_a_date_or_shares() -> None:
    assert _share_on([], date(2026, 4, 6)) is None
    assert _share_on([_share(date(2026, 1, 1), 60)], None) is None
