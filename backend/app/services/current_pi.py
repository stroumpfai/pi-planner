"""Which PI a project is in today, as the home page shows it.

The current PI is decided by **dates alone**: the PI whose ``start_date ≤ today ≤
end_date``. A PI's ``state`` plays no part — PIs are routinely left in ``draft`` while
they run, and a PI marked ``in_progress`` whose dates have passed is not what a
project is doing now. A PI without both dates covers no day.

Two PIs can cover the same day (dates are not checked for overlap), and then the one
that started latest wins: it is the one the team has moved on to.
"""

from collections.abc import Iterable, Sequence
from datetime import date

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.pi import PI
from app.models.project import Project
from app.schemas.project import CurrentPI, ProjectResponse
from app.services.clock import utc_today


def pick_current_pi(pis: Iterable[PI], today: date) -> PI | None:
    covering = [
        pi for pi in pis
        if pi.start_date is not None and pi.end_date is not None
        and pi.start_date <= today <= pi.end_date
    ]
    # The latest start wins; the name breaks a tie so the answer never depends on row order.
    return max(covering, key=lambda pi: (pi.start_date, pi.name), default=None)


async def current_pis(db: AsyncSession, project_ids: Sequence[str], today: date) -> dict[str, PI]:
    """The current PI of each project that has one, keyed by project id — in one query."""
    if not project_ids:
        return {}
    rows = await db.execute(
        select(PI).where(
            PI.project_id.in_(project_ids),
            PI.start_date <= today,
            PI.end_date >= today,
        )
    )
    by_project: dict[str, list[PI]] = {}
    for pi in rows.scalars():
        by_project.setdefault(pi.project_id, []).append(pi)
    picked = {pid: pick_current_pi(pis, today) for pid, pis in by_project.items()}
    return {pid: pi for pid, pi in picked.items() if pi is not None}


def _response(project: Project, pi: PI | None) -> ProjectResponse:
    response = ProjectResponse.model_validate(project)
    response.current_pi = CurrentPI.model_validate(pi) if pi is not None else None
    return response


async def project_responses(db: AsyncSession, projects: Sequence[Project]) -> list[ProjectResponse]:
    """Projects as the API returns them, each with its current PI filled in."""
    current = await current_pis(db, [p.system_id for p in projects], utc_today())
    return [_response(p, current.get(p.system_id)) for p in projects]


async def project_response(db: AsyncSession, project: Project) -> ProjectResponse:
    return (await project_responses(db, [project]))[0]
