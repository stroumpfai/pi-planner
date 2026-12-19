"""Is this sprint index one of this PI's sprints? Asked of the rows, not of a constant.

A PI has as many sprints as it has ``Sprint`` rows, indexed ``0 … n-1``. Nothing
else — no schema bound, no project setting — says how many there are.
"""
from collections.abc import Iterable
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.group import Group
from app.models.sprint import Sprint
from app.schemas.group import UnscheduledGroup
from app.services.increment_term import IncrementTerm, a_or_an, payload_term, pi_term

#: The most sprints a PI can have: a semester of one-week sprints.
MAX_SPRINTS = 26


async def sprint_count(db: AsyncSession, pi_id: str) -> int:
    """How many sprints the PI has."""
    count = await db.scalar(select(func.count()).select_from(Sprint).where(Sprint.pi_id == pi_id))
    return int(count or 0)


async def require_sprint_index(db: AsyncSession, pi_id: str, index: int | None) -> None:
    """Refuse an index that is not one of the PI's sprints. ``None`` (unscheduled) passes."""
    if index is None:
        return
    count = await sprint_count(db, pi_id)
    if 0 <= index < count:
        return
    one = (await pi_term(db, pi_id)).lower_one
    raise HTTPException(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        detail={
            "error": "SPRINT_NOT_IN_PI",
            "message": (
                f"Sprint index {index} is not in this {one}: it has {count} sprints "
                f"(indices 0–{count - 1})." if count else
                f"Sprint index {index} is not in this {one}: it has no sprints."
            ),
            "details": {"sprint_index": index, "sprint_count": count},
        },
    )


async def unschedule_out_of_range(
    db: AsyncSession, groups: Iterable[Group], pi_id: str
) -> list[UnscheduledGroup]:
    """Clear the sprint of every group placed past *pi_id*'s last sprint.

    Called wherever groups land in a PI they were not placed against — a feature
    moved or carried whole to a shorter PI. The group keeps its swimlane and its
    stories; the caller tells the user which groups it names.
    """
    count = await sprint_count(db, pi_id)
    cleared: list[UnscheduledGroup] = []
    for group in groups:
        index = group.sprint_index
        if index is not None and not 0 <= index < count:
            cleared.append(UnscheduledGroup(system_id=group.system_id, name=group.name, sprint_number=index + 1))
            group.sprint_index = None
    return cleared


def _invalid_sprints(pi_name: str, problem: str, term: IncrementTerm) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        detail={
            "error": "INVALID_SPRINTS",
            "message": f"{term.one} '{pi_name}' {problem}",
            "details": {"pi_name": pi_name},
        },
    )


def check_payload_sprints(proj_data: dict[str, Any]) -> None:
    """Refuse a serialized project whose PIs' sprints are not ``0 … n-1``, 1 ≤ n ≤ 26.

    Snapshots and exports are written from the database and always pass; only a
    hand-edited file fails, and it fails before anything is written.
    """
    term = payload_term(proj_data)
    for pi in proj_data.get("pis", []):
        name = str(pi.get("name", "?"))
        indices = [s.get("sprint_index") for s in pi.get("sprints", [])]
        if not 1 <= len(indices) <= MAX_SPRINTS:
            raise _invalid_sprints(
                name, f"has {len(indices)} sprints; {a_or_an(term.lower_one)} has 1 to {MAX_SPRINTS}.", term,
            )
        if sorted(i for i in indices if isinstance(i, int)) != list(range(len(indices))):
            raise _invalid_sprints(name, "must number its sprints 0, 1, 2… without gaps or repeats.", term)


def unschedule_payload_groups(proj_data: dict[str, Any]) -> list[UnscheduledGroup]:
    """Clear, in place, the sprint of every serialized group past its PI's last sprint.

    Run after ``check_payload_sprints``. Returns the groups under their ids in
    *proj_data*; an import remaps them to the new ids itself.
    """
    cleared: list[UnscheduledGroup] = []
    for pi in proj_data.get("pis", []):
        count = len(pi.get("sprints", []))
        for swimline in pi.get("swimlines", []):
            for group in swimline.get("groups", []):
                index = group.get("sprint_index")
                if isinstance(index, int) and not 0 <= index < count:
                    cleared.append(UnscheduledGroup(
                        system_id=str(group["system_id"]), name=str(group.get("name", "")), sprint_number=index + 1,
                    ))
                    group["sprint_index"] = None
    return cleared
