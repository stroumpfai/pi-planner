"""Which PI a project is in today — by dates alone (plan-home-page.md, B1)."""

from datetime import date

from app.models.pi import PI
from app.services.current_pi import pick_current_pi

TODAY = date(2026, 11, 29)


def _pi(name: str, start: date | None, end: date | None, state: str = "draft") -> PI:
    return PI(name=name, project_id="p", state=state, start_date=start, end_date=end)


def test_a_pi_covering_today_is_current() -> None:
    pi = _pi("PI 9", date(2026, 11, 27), date(2027, 3, 18))
    assert pick_current_pi([pi], TODAY) is pi


def test_the_first_and_last_day_count() -> None:
    starts = _pi("starts today", TODAY, date(2027, 1, 1))
    ends = _pi("ends today", date(2026, 9, 1), TODAY)
    assert pick_current_pi([starts], TODAY) is starts
    assert pick_current_pi([ends], TODAY) is ends


def test_state_decides_nothing() -> None:
    # Marked in progress, but its dates are over: not what the project is doing now.
    stale = _pi("PI 8", date(2026, 6, 1), date(2026, 9, 30), state="in_progress")
    running = _pi("PI 9", date(2026, 10, 1), date(2027, 1, 31), state="draft")
    assert pick_current_pi([stale], TODAY) is None
    assert pick_current_pi([stale, running], TODAY) is running


def test_overlapping_pis_pick_the_latest_start() -> None:
    older = _pi("PI 8", date(2026, 9, 1), date(2026, 12, 31))
    newer = _pi("PI 9", date(2026, 11, 27), date(2027, 3, 18))
    assert pick_current_pi([older, newer], TODAY) is newer
    assert pick_current_pi([newer, older], TODAY) is newer


def test_pis_without_both_dates_cover_no_day() -> None:
    assert pick_current_pi([_pi("no dates", None, None)], TODAY) is None
    assert pick_current_pi([_pi("no end", date(2026, 1, 1), None)], TODAY) is None
    assert pick_current_pi([_pi("no start", None, date(2027, 1, 1))], TODAY) is None


def test_no_pis_means_no_current_pi() -> None:
    assert pick_current_pi([], TODAY) is None
    assert pick_current_pi([_pi("future", date(2027, 1, 1), date(2027, 3, 1))], TODAY) is None
