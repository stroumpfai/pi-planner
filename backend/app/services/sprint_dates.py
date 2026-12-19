"""Sprint dates from a start date and a sprint length (plan-sprint-cadence.md, D5).

Sprint *k* of a run starting on ``start`` with sprints ``weeks`` long runs from
``start + k·L`` to ``start + (k+1)·L − 1 day``: back to back, each ending the day
before the next begins. A shorter last sprint or an innovation sprint is a
hand-edited date on its row; nothing here knows about either.

These only ever fill blanks. A date already on a sprint is never rewritten from
the project's length — not when the length changes, not when the PI's start
date moves (§6.8: dates are "never rewritten automatically").
"""
from datetime import date, timedelta


def sprint_dates(start: date, weeks: int, count: int) -> list[tuple[date, date]]:
    """The (start, end) of ``count`` back-to-back sprints from ``start``."""
    length = timedelta(weeks=weeks)
    return [(start + k * length, start + (k + 1) * length - timedelta(days=1)) for k in range(count)]


def next_sprint_dates(previous_end: date, weeks: int) -> tuple[date, date]:
    """The dates of a sprint that follows on from one ending on ``previous_end``."""
    start = previous_end + timedelta(days=1)
    return start, start + timedelta(weeks=weeks) - timedelta(days=1)
