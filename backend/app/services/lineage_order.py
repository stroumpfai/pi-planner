"""Work moves forward along a feature's lineage, never back.

A continuation is the same feature carried into a later PI (ADR 0004). Putting a
part of it into the PI of an earlier part — or into a PI that starts before one —
does not undo the carry: it leaves two cards of the same feature side by side in
the earlier PI, which reads as a duplicate. Bringing stories back is what
``cancel-continuation`` is for, so every placement route refuses it with
``LINEAGE_ORDER`` and says so.

Parts in sibling branches (one feature split twice into the same later PI) are
not ordered against each other and are left alone.
"""

from fastapi import HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.feature import Feature
from app.models.pi import PI
from app.services.continuation import descendant_ids


def _refuse(message: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        detail={"error": "LINEAGE_ORDER", "message": message},
    )


async def _ancestors(db: AsyncSession, feature: Feature) -> list[Feature]:
    """The parts *feature* continues, nearest first. Guards against a cycle."""
    found: list[Feature] = []
    seen = {feature.system_id}
    current = feature
    while current.continued_from_feature_id is not None:
        parent = await db.get(Feature, current.continued_from_feature_id)
        if parent is None or parent.system_id in seen:
            break
        seen.add(parent.system_id)
        found.append(parent)
        current = parent
    return found


async def _placed_pis(db: AsyncSession, parts: list[Feature]) -> list[PI]:
    pis: list[PI] = []
    for part in parts:
        if part.location == "pi" and part.pi_id is not None:
            pi = await db.get(PI, part.pi_id)
            if pi is not None:
                pis.append(pi)
    return pis


async def check_lineage_order(db: AsyncSession, feature: Feature, target: PI, *, as_new_part: bool) -> None:
    """Refuse putting work of *feature* into *target* against the lineage's order.

    ``as_new_part``: the work becomes a new continuation of *feature* (a partial
    split or carry), so *feature* itself counts as an earlier part. Otherwise
    *feature* itself moves, and its own continuations are later parts.
    """
    earlier = await _ancestors(db, feature)
    later: list[Feature] = []
    if as_new_part:
        earlier = [feature, *earlier]
    else:
        for sid in await descendant_ids(db, [feature.system_id]):
            part = await db.get(Feature, sid)
            if part is not None:
                later.append(part)

    earlier_pis = await _placed_pis(db, earlier)
    later_pis = await _placed_pis(db, later)

    if as_new_part and feature.location == "pi" and feature.pi_id == target.system_id:
        raise _refuse(f"The feature is already in {target.name}.")
    # The PI itself first: the likeliest case is someone moving stories back, and
    # the message should point them at the cancel.
    if any(pi.system_id == target.system_id for pi in earlier_pis):
        raise _refuse(
            f"{target.name} already holds an earlier part of this feature. "
            "To bring stories back, cancel the continuation instead."
        )
    if any(pi.system_id == target.system_id for pi in later_pis):
        raise _refuse(f"{target.name} already holds a later part of this feature.")

    if target.start_date is None:
        return
    for pi in earlier_pis:
        if pi.start_date and target.start_date < pi.start_date:
            raise _refuse(f"{target.name} starts before {pi.name}, which holds an earlier part of this feature.")
    for pi in later_pis:
        if pi.start_date and target.start_date > pi.start_date:
            raise _refuse(f"{target.name} starts after {pi.name}, which holds a later part of this feature.")
