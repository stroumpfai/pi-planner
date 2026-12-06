from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import Base, get_session
from app.middleware.deps import get_current_user
from app.models.project import Project
from app.models.team import Team
from app.models.user import User
from app.services.events import broadcaster, team_channel
from app.services.holidays import CALENDARS_CHANNEL

router = APIRouter(tags=["events"])

# Closed when the route returns, not when the stream ends: a stream lives for
# hours, and holding a pooled connection that long would drain the pool.
Db = Annotated[AsyncSession, Depends(get_session, scope="function")]

_SSE_HEADERS = {
    "Cache-Control": "no-cache",
    "X-Accel-Buffering": "no",
    "Connection": "keep-alive",
}


async def _exists_or_404(db: AsyncSession, model: type[Base], system_id: str, what: str) -> None:
    """A stream for nothing would hold a slot and a channel entry for nothing (audit #8)."""
    if await db.get(model, system_id) is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"{what} not found")


def _stream(channel: str, request: Request, user: User) -> StreamingResponse:
    return StreamingResponse(
        broadcaster.stream(channel, request, owner=user.username),
        media_type="text/event-stream",
        headers=_SSE_HEADERS,
    )


@router.get("/api/v1/projects/{project_id}/events")
async def project_events(
    project_id: str,
    request: Request,
    db: Db,
    user: Annotated[User, Depends(get_current_user)],
) -> StreamingResponse:
    await _exists_or_404(db, Project, project_id, "Project")
    return _stream(project_id, request, user)


@router.get("/api/v1/teams/{team_id}/events")
async def team_events(
    team_id: str,
    request: Request,
    db: Db,
    user: Annotated[User, Depends(get_current_user)],
) -> StreamingResponse:
    """Live team updates.

    Team data is its own aggregate, edited without the project lock, so readers
    watch it on its own channel rather than on any project's (teams.md §4).
    """
    await _exists_or_404(db, Team, team_id, "Team")
    return _stream(team_channel(team_id), request, user)


@router.get("/api/v1/holiday-calendar-events")
async def holiday_calendar_events(
    request: Request,
    user: Annotated[User, Depends(get_current_user)],
) -> StreamingResponse:
    """Live updates for the Calendars page.

    Calendars belong to no team, so their edits reach the page on one app-wide
    channel; teams hear them on their own (public-holidays.md §9.2).
    """
    return _stream(CALENDARS_CHANNEL, request, user)
