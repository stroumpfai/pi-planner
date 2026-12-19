"""Is this sprint index one of this PI's sprints? Asked of the rows, not of a constant.

A PI has as many sprints as it has ``Sprint`` rows, indexed ``0 … n-1``. Nothing
else — no schema bound, no project setting — says how many there are.
"""
from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.sprint import Sprint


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
    raise HTTPException(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        detail={
            "error": "SPRINT_NOT_IN_PI",
            "message": (
                f"Sprint index {index} is not in this PI: it has {count} sprints "
                f"(indices 0–{count - 1})." if count else
                f"Sprint index {index} is not in this PI: it has no sprints."
            ),
            "details": {"sprint_index": index, "sprint_count": count},
        },
    )
