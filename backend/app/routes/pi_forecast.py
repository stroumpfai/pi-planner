"""The PI forecast modal's read and its *Save plan again* (spec/pi-plan-baseline.md).

The save at the PI's start lives in ``routes/pis.py``, inside the state change.
"""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_session
from app.middleware.deps import get_current_user, require_edit_lock
from app.models.pi import PI
from app.models.user import User
from app.schemas.pi_forecast import PIForecastResponse
from app.services.increment_term import project_term
from app.services.pi_forecast import announce_plan_saved, pi_forecast_response, save_pi_plan

router = APIRouter(tags=["pi-forecast"])


async def _pi_or_404(db: AsyncSession, pi_id: str) -> PI:
    pi = await db.get(PI, pi_id)
    if pi is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="PI not found")
    return pi


@router.get("/api/v1/pis/{pi_id}/forecast")
async def get_pi_forecast(
    pi_id: str,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(get_current_user)],
) -> PIForecastResponse:
    """The PI's live forecast, plan and achieved, and its saved plan.

    Computed on read; only the saved plan is stored.
    """
    return await pi_forecast_response(db, await _pi_or_404(db, pi_id))


@router.post("/api/v1/pis/{pi_id}/plan-baseline")
async def save_pi_plan_again(
    pi_id: str,
    db: Annotated[AsyncSession, Depends(get_session)],
    current_user: Annotated[User, Depends(require_edit_lock)],
) -> PIForecastResponse:
    """Save the PI's plan and forecast as they stand now, replacing the earlier save.

    Only for a PI in progress: a draft shows its live values and is saved when it
    starts; a closed PI's plan is history.
    """
    pi = await _pi_or_404(db, pi_id)
    if pi.state != "in_progress":
        code = "PI_CLOSED" if pi.state == "closed" else "PI_NOT_STARTED"
        term = await project_term(db, pi.project_id)
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "error": code,
                "message": (
                    f"A closed {term.lower_one}'s plan cannot be saved again."
                    if pi.state == "closed"
                    else f"A draft {term.lower_one}'s plan is saved when the {term.lower_one} starts."
                ),
            },
        )
    await save_pi_plan(db, pi, current_user, "resaved")
    await db.commit()
    await announce_plan_saved(db, pi, current_user, "resaved")
    return await pi_forecast_response(db, pi)
