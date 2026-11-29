from datetime import date, datetime, timedelta, timezone

from app.services.date_format import fmt_date, fmt_sprint_range, fmt_stamp


def test_a_date_reads_day_month_full_year() -> None:
    assert fmt_date(date(2026, 3, 5)) == "05.03.2026"
    assert fmt_date(None) == "—"
    assert fmt_date(None, "?") == "?"


def test_a_stamp_is_utc_to_the_minute() -> None:
    zurich = timezone(timedelta(hours=1))
    assert fmt_stamp(datetime(2026, 3, 5, 17, 5, 59, tzinfo=zurich)) == "05.03.2026 16:05 UTC"


def test_a_sprint_range_drops_the_year() -> None:
    assert fmt_sprint_range(date(2026, 4, 6), date(2026, 4, 17)) == "06.04.–17.04."
    assert fmt_sprint_range(date(2026, 12, 28), date(2027, 1, 8)) == "28.12.–08.01."
    assert fmt_sprint_range(date(2026, 4, 6), None) == "06.04.–?"
    assert fmt_sprint_range(None, None) == "—"
