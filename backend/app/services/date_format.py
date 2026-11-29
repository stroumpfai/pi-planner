"""How the app writes a date or a time for people to read: ``05.03.2026`` and
``05.03.2026 16:05 UTC``.

One format everywhere a person reads a date — reports, exports, the dashboard, the
sentences that describe an absence or a meeting, error messages — matching the
frontend's `fmtDate` / `fmtDateTime` (frontend/src/utils/dates.ts). Data stays ISO:
JSON fields, file names (which sort by it) and anything parsed back.
"""

from datetime import date, datetime, timezone

DATE_FORMAT = "%d.%m.%Y"


def fmt_date(day: date | None, missing: str = "—") -> str:
    """``05.03.2026``, or ``missing`` when there is no date."""
    return day.strftime(DATE_FORMAT) if day is not None else missing


def fmt_sprint_range(start: date | None, end: date | None) -> str:
    """``06.04.–17.04.``: a sprint's days without the year, as the board's sprint
    headers write them. A missing end reads ``?``; both missing read ``—``."""
    if start is None and end is None:
        return "—"

    def day(d: date | None) -> str:
        return d.strftime("%d.%m.") if d is not None else "?"

    return f"{day(start)}–{day(end)}"


def fmt_stamp(moment: datetime) -> str:
    """``05.03.2026 16:05 UTC``: a moment in UTC, to the minute."""
    return moment.astimezone(timezone.utc).strftime(f"{DATE_FORMAT} %H:%M UTC")


def now_stamp() -> str:
    """The current moment as `fmt_stamp` writes it, for a report's "Generated" line."""
    return fmt_stamp(datetime.now(timezone.utc))
