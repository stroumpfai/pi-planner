"""Adding a swimline to a PI: at the bottom of its lanes, under a name it does not hold yet."""

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.pi import PI
from app.models.swimline import Swimline
from app.services.increment_term import pi_term


async def next_order_index(db: AsyncSession, pi_id: str) -> int:
    result = await db.execute(
        select(Swimline.order_index)
        .where(Swimline.pi_id == pi_id)
        .order_by(Swimline.order_index.desc())
        .limit(1)
    )
    current_max = result.scalar_one_or_none()
    return (current_max or 0) + 1


async def add_swimline_for_move(db: AsyncSession, pi: PI, name: str) -> Swimline:
    """A new last swimline of *pi*, flushed but not committed, for a move to land in.

    The move commits it along with everything else, so a refused move leaves no
    empty lane behind. A name the PI already holds, in any case, is a 409: the
    lane exists, and the caller should pick it rather than make a twin.
    """
    taken = await db.scalar(
        select(Swimline.system_id).where(
            Swimline.pi_id == pi.system_id, func.lower(func.trim(Swimline.name)) == name.strip().lower()
        )
    )
    if taken is not None:
        one = (await pi_term(db, pi.system_id)).lower_one
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"error": "NAME_TAKEN", "message": f"A swimline named '{name}' already exists in this {one}"},
        )
    swimline = Swimline(pi_id=pi.system_id, name=name, order_index=await next_order_index(db, pi.system_id))
    db.add(swimline)
    await db.flush()
    return swimline
