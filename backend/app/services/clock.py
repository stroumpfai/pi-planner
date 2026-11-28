"""The app's one notion of "today".

Every date the backend computes for "now" — a member's first pattern version, a
completion date, a team's current assignments, a report's reference day, an export
stamp — is the UTC date, whatever time zone the host runs in. A local date would
differ from it for hours around midnight and make the same request answer
differently on a laptop and in the container. Ruff's DTZ rules (pyproject.toml)
keep `date.today()` and naive `datetime.now()` out of `app/`.
"""

from datetime import date, datetime, timezone


def utc_today() -> date:
    return datetime.now(timezone.utc).date()
