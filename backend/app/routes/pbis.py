from datetime import date, datetime, timezone
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_session
from app.middleware.deps import get_current_user, require_edit_lock
from app.models.feature import Feature
from app.models.group import Group
from app.models.pbi import PBI
from app.models.project import Project
from app.models.project_state import ProjectState
from app.models.swimline import Swimline
from app.models.user import User
from app.schemas import PBICreate, PBIResponse, PBIUpdate, PlaceStoryRequest, PlaceStoryResponse
from app.schemas.group import GroupResponse
from app.services.completion import apply_completion, is_done, load_state
from app.services.events import broadcaster
from app.services.ownership import check_owner
from app.services.pbi_delete import delete_pbi_and_empty_group
from app.services.placement import group_of_story, pi_in_project, swimline_in_project
from app.services.project_state import (
    resolve_state_assignment,
    state_item_type_for_pbi,
    validate_state_id,
)
from app.services.sprint_index import require_sprint_index
from app.services.team_events import notify_team_achievement
from app.services.validation import is_user_id_available

router = APIRouter(tags=["pbis"])

_EVT_PBI_UPDATED = "pbi:updated"
_EVT_PBI_CREATED = "pbi:created"
_EVT_PBI_DELETED = "pbi:deleted"
_EVT_GROUP_CREATED = "group:created"
_EVT_GROUP_DELETED = "group:deleted"


def _id_conflict(user_id: int) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail={"error": "ID_ALREADY_EXISTS", "message": f"ID {user_id} already used in this project"},
    )


async def _get_or_404(db: AsyncSession, pbi_id: str) -> PBI:
    pbi = await db.get(PBI, pbi_id)
    if not pbi:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="PBI not found")
    return pbi


@router.get("/api/v1/projects/{project_id}/pbis")
async def list_pbis(
    project_id: str,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(get_current_user)],
    feature_id: Annotated[str | None, Query()] = None,
) -> list[PBIResponse]:
    if not await db.get(Project, project_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")
    q = select(PBI).where(PBI.project_id == project_id)
    if feature_id:
        q = q.where(PBI.parent_feature_system_id == feature_id)
    result = await db.execute(q.order_by(PBI.created_at.asc()))
    return [PBIResponse.model_validate(p) for p in result.scalars().all()]


@router.post("/api/v1/projects/{project_id}/pbis", status_code=status.HTTP_201_CREATED)
async def create_pbi(
    project_id: str,
    body: PBICreate,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(require_edit_lock)],
) -> PBIResponse:
    if not await db.get(Project, project_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")

    feature = await db.get(Feature, body.parent_feature_system_id)
    if not feature or feature.project_id != project_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Parent feature not found in this project")

    user_id = body.id
    if user_id is not None and not await is_user_id_available(db, project_id, user_id):
        raise _id_conflict(user_id)

    state_id = await validate_state_id(
        db, project_id, state_item_type_for_pbi(body.item_type), body.state_id
    )

    await check_owner(db, project_id, body.team_id, None, None)

    pbi = PBI(
        project_id=project_id,
        parent_feature_system_id=body.parent_feature_system_id,
        user_id=user_id,
        title=body.title,
        description=body.description,
        effort=body.effort,
        item_type=body.item_type,
        state_id=state_id,
        team_id=body.team_id,
    )
    apply_completion(pbi, None, await load_state(db, state_id))
    db.add(pbi)
    await db.commit()
    await db.refresh(pbi)
    await broadcaster.broadcast(
        project_id, _EVT_PBI_CREATED,
        {"system_id": pbi.system_id, "feature_id": body.parent_feature_system_id},
    )
    await notify_team_achievement(db, project_id)
    return PBIResponse.model_validate(pbi)


@router.get("/api/v1/pbis/{pbi_id}")
async def get_pbi(
    pbi_id: str,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(get_current_user)],
) -> PBIResponse:
    return PBIResponse.model_validate(await _get_or_404(db, pbi_id))


async def _apply_pbi_id(db: AsyncSession, pbi: PBI, body: PBIUpdate, fields: set[str]) -> None:
    if "id" not in fields or body.id == pbi.user_id:
        return
    if body.id is not None and not await is_user_id_available(
        db, pbi.project_id, body.id, exclude_pbi_id=pbi.system_id
    ):
        raise _id_conflict(body.id)
    pbi.user_id = body.id


def _apply_scalar_fields(pbi: PBI, body: PBIUpdate, fields: set[str]) -> None:
    if "item_type" in fields and body.item_type is not None:
        pbi.item_type = body.item_type
    if "title" in fields and body.title is not None:
        pbi.title = body.title
    if "description" in fields:
        pbi.description = body.description
    if "effort" in fields:
        pbi.effort = body.effort
    if "location" in fields and body.location is not None:
        pbi.location = body.location


async def _apply_state_change(
    db: AsyncSession, pbi: PBI, body: PBIUpdate, fields: set[str], previous_item_type: str
) -> None:
    """Apply a State change, resolved against the PBI's (possibly new) item type.

    Stories and Bugs draw from separate State Lists, so switching type strands the old
    State — it is cleared unless this same request assigns a new one.
    """
    assignment = await resolve_state_assignment(
        db,
        pbi.project_id,
        state_item_type_for_pbi(pbi.item_type),
        fields,
        body.state_id,
    )
    if assignment.changed:
        pbi.state_id = assignment.state_id
    elif pbi.item_type != previous_item_type:
        pbi.state_id = None


def _explicit_completion_date(
    body: PBIUpdate, fields: set[str], new_state: ProjectState | None
) -> date | None:
    """The hand-corrected ``completed_on`` this request carries, if it may have one.

    Only an item holding a done-category State *after* this request's State change has a
    completion date to correct. Explicit null is refused too: leaving the done State is
    what clears the date, so a null here would be a second, contradictory way to do it.
    """
    if "completed_on" not in fields:
        return None
    if body.completed_on is None:
        raise _not_completed("completed_on cannot be cleared directly; move the item out of its done State")
    if not is_done(new_state):
        raise _not_completed("completed_on can only be set while the item holds a done State")
    return body.completed_on


def _not_completed(message: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        detail={"error": "NOT_COMPLETED", "message": message},
    )


async def _apply_placement_ids(db: AsyncSession, pbi: PBI, body: PBIUpdate, fields: set[str]) -> None:
    """pi_id and swimlane_id, each only if it is one of this project's (audit #4)."""
    if "pi_id" in fields:
        if body.pi_id is not None:
            await pi_in_project(db, body.pi_id, pbi.project_id)
        pbi.pi_id = body.pi_id
    if "swimlane_id" in fields:
        if body.swimlane_id is not None:
            await swimline_in_project(db, body.swimlane_id, pbi.project_id)
        pbi.swimlane_id = body.swimlane_id


async def _apply_group_change(db: AsyncSession, pbi: PBI, new_group_id: str | None) -> None:
    if new_group_id is not None:
        await group_of_story(db, new_group_id, pbi)
    old_group_id = pbi.group_id
    pbi.group_id = new_group_id
    if not old_group_id or old_group_id == new_group_id:
        return
    await db.flush()
    remaining = (await db.execute(
        select(func.count()).where(PBI.group_id == old_group_id)
    )).scalar_one()
    if remaining == 0:
        old_group = await db.get(Group, old_group_id)
        if old_group and old_group.is_implicit:
            await db.delete(old_group)


@router.patch("/api/v1/pbis/{pbi_id}")
async def update_pbi(
    pbi_id: str,
    body: PBIUpdate,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(require_edit_lock)],
) -> PBIResponse:
    pbi = await _get_or_404(db, pbi_id)
    fields = body.model_fields_set
    await _apply_pbi_id(db, pbi, body, fields)
    previous_item_type = pbi.item_type
    # Captured before the write: completion is about the edge, not where the item lands.
    old_state = await load_state(db, pbi.state_id)
    _apply_scalar_fields(pbi, body, fields)
    await _apply_placement_ids(db, pbi, body, fields)
    await _apply_state_change(db, pbi, body, fields, previous_item_type)
    new_state = await load_state(db, pbi.state_id)
    apply_completion(
        pbi, old_state, new_state,
        explicit_date=_explicit_completion_date(body, fields, new_state),
    )
    if "group_id" in fields:
        await _apply_group_change(db, pbi, body.group_id)
    if "team_id" in fields:
        await check_owner(db, pbi.project_id, body.team_id, pbi.area_path, pbi.team_id)
        pbi.team_id = body.team_id
    pbi.modified_at = datetime.now(timezone.utc)
    await db.commit()
    await db.refresh(pbi)
    await broadcaster.broadcast(pbi.project_id, _EVT_PBI_UPDATED, {"system_id": pbi_id})
    await notify_team_achievement(db, pbi.project_id)
    return PBIResponse.model_validate(pbi)


@router.post("/api/v1/pbis/{pbi_id}/place")
async def place_story_in_sprint(
    pbi_id: str,
    body: PlaceStoryRequest,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(require_edit_lock)],
) -> PlaceStoryResponse:
    pbi = await _get_or_404(db, pbi_id)

    if pbi.group_id is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"error": "STORY_ALREADY_GROUPED", "message": "Story is already in a group"},
        )

    feature = await db.get(Feature, pbi.parent_feature_system_id)
    if not feature or feature.location != "pi":
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"error": "FEATURE_NOT_IN_PI", "message": "Parent feature must be in a PI"},
        )
    if not feature.swimlane_id:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"error": "FEATURE_NOT_IN_SWIMLANE", "message": "Parent feature has no swimlane"},
        )
    swimlane = await db.get(Swimline, feature.swimlane_id)
    if swimlane:
        await require_sprint_index(db, swimlane.pi_id, body.sprint_index)

    group = Group(
        swimline_id=feature.swimlane_id,
        feature_system_id=feature.system_id,
        name=pbi.title,
        sprint_index=body.sprint_index,
        is_implicit=True,
        story_system_id=pbi.system_id,
    )
    db.add(group)
    await db.flush()

    pbi.group_id = group.system_id
    pbi.swimlane_id = feature.swimlane_id
    pbi.modified_at = datetime.now(timezone.utc)

    await db.commit()
    await db.refresh(group)
    await db.refresh(pbi)

    await broadcaster.broadcast(
        pbi.project_id, _EVT_GROUP_CREATED, {"system_id": group.system_id, "swimlane_id": group.swimline_id}
    )
    await broadcaster.broadcast(pbi.project_id, _EVT_PBI_UPDATED, {"system_id": pbi_id})
    await notify_team_achievement(db, pbi.project_id)

    return PlaceStoryResponse(
        story=PBIResponse.model_validate(pbi),
        group=GroupResponse.model_validate(group),
    )


@router.delete("/api/v1/pbis/{pbi_id}/place", status_code=status.HTTP_204_NO_CONTENT)
async def unplace_story(
    pbi_id: str,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(require_edit_lock)],
) -> None:
    pbi = await _get_or_404(db, pbi_id)
    old_group_id = pbi.group_id

    pbi.group_id = None
    pbi.swimlane_id = None
    pbi.modified_at = datetime.now(timezone.utc)

    deleted_group_id: str | None = None
    if old_group_id:
        group = await db.get(Group, old_group_id)
        if group and group.is_implicit:
            await db.delete(group)
            deleted_group_id = old_group_id

    await db.commit()
    await broadcaster.broadcast(pbi.project_id, _EVT_PBI_UPDATED, {"system_id": pbi_id})
    if deleted_group_id:
        await broadcaster.broadcast(pbi.project_id, _EVT_GROUP_DELETED, {"system_id": deleted_group_id})
    await notify_team_achievement(db, pbi.project_id)


@router.delete("/api/v1/pbis/{pbi_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_pbi(
    pbi_id: str,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(require_edit_lock)],
) -> None:
    pbi = await _get_or_404(db, pbi_id)
    project_id = pbi.project_id
    feature_id = pbi.parent_feature_system_id

    deleted_group_id = await delete_pbi_and_empty_group(db, pbi)

    await db.commit()
    await broadcaster.broadcast(
        project_id, _EVT_PBI_DELETED,
        {"system_id": pbi_id, "feature_id": feature_id},
    )
    if deleted_group_id:
        await broadcaster.broadcast(
            project_id, _EVT_GROUP_DELETED, {"system_id": deleted_group_id}
        )
    await notify_team_achievement(db, project_id)
