from datetime import datetime, timezone
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import delete as sql_delete
from sqlalchemy import func, select
from sqlalchemy import update as sql_update
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_session
from app.middleware.deps import get_current_user, require_edit_lock
from app.models.feature import Feature
from app.models.group import Group
from app.models.pbi import PBI
from app.models.pi import PI
from app.models.project import Project
from app.models.swimline import Swimline
from app.models.user import User
from app.schemas import (
    BulkDeleteResponse,
    FeatureCarryPlan,
    FeatureCarryRequest,
    FeatureCreate,
    FeatureDeletionPreview,
    FeatureResponse,
    FeatureSplitRequest,
    FeatureUpdate,
)
from app.schemas.feature import FeatureMoveResponse
from app.schemas.group import UnscheduledGroup
from app.services.effort import feature_efforts
from app.services.events import broadcaster
from app.services.feature_carry import carry_plan, deletion_preview
from app.services.feature_delete import delete_features
from app.services.increment_term import a_or_an, project_term
from app.services.lineage_order import check_lineage_order
from app.services.ownership import check_owner
from app.services.pbi_delete import detach_pbi_from_group
from app.services.placement import pi_in_project, swimline_in_project
from app.services.project_state import resolve_state_assignment, validate_state_id
from app.services.sprint_index import unschedule_out_of_range
from app.services.swimline_create import add_swimline_for_move
from app.services.team_events import notify_team_achievement
from app.services.validation import is_user_id_available

router = APIRouter(tags=["features"])


def _id_conflict(user_id: int) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail={"error": "ID_ALREADY_EXISTS", "message": f"ID {user_id} already used in this project"},
    )


async def _get_feature_or_404(db: AsyncSession, feature_id: str) -> Feature:
    feature = await db.get(Feature, feature_id)
    if not feature:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Feature not found")
    return feature


async def _enrich(db: AsyncSession, feature: Feature) -> FeatureResponse:
    efforts = await feature_efforts(db, [feature.system_id])
    return FeatureResponse.model_validate(feature).model_copy(
        update={"effort": efforts.get(feature.system_id, 0)}
    )


async def _moved(
    db: AsyncSession, feature: Feature, unscheduled: list[UnscheduledGroup]
) -> FeatureMoveResponse:
    enriched = await _enrich(db, feature)
    return FeatureMoveResponse(**enriched.model_dump(), unscheduled_groups=unscheduled)


async def _apply_metadata_fields(
    db: AsyncSession, feature: Feature, body: FeatureUpdate, fields: set[str]
) -> None:
    """Apply the title/description/id/State fields present on the body."""
    if "id" in fields and body.id != feature.user_id:
        if body.id is not None and not await is_user_id_available(
            db, feature.project_id, body.id, exclude_feature_id=feature.system_id
        ):
            raise _id_conflict(body.id)
        feature.user_id = body.id
    if "title" in fields and body.title is not None:
        feature.title = body.title
    if "description" in fields:
        feature.description = body.description

    assignment = await resolve_state_assignment(
        db, feature.project_id, "feature", fields, body.state_id
    )
    if assignment.changed:
        feature.state_id = assignment.state_id
    if "team_id" in fields:
        await check_owner(db, feature.project_id, body.team_id, feature.area_path, feature.team_id)
        feature.team_id = body.team_id


async def _apply_move_to_swimlane(
    db: AsyncSession, feature: Feature, body: FeatureUpdate, fields: set[str]
) -> list[UnscheduledGroup]:
    """Move the feature and its groups to the body's swimlane.

    Groups keep their sprint where the new PI has it; a group past its last
    sprint becomes unscheduled, and is returned so the caller can say so (D7).
    """
    if body.swimlane_id is None:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="swimlane_id required")
    # The swimlane names the board, so it must be one of this project's: its PI is
    # taken from it, and a pi_id sent alongside may only agree.
    swimline = await swimline_in_project(db, body.swimlane_id, feature.project_id)
    if "pi_id" in fields and body.pi_id != swimline.pi_id:
        one = (await project_term(db, feature.project_id)).lower_one
        raise _unprocessable("SWIMLANE_PI_MISMATCH", f"Swimline does not belong to the given {one}")

    # Another PI: the move must not run the feature's work backwards (ADR 0004).
    if feature.location != "pi" or feature.pi_id != swimline.pi_id:
        target_pi = await db.get(PI, swimline.pi_id)
        if target_pi is not None:
            await check_lineage_order(db, feature, target_pi, as_new_part=False)

    # Carry groups to the new swimlane, preserving their sprint assignment
    groups = (await db.execute(
        select(Group).where(Group.feature_system_id == feature.system_id)
    )).scalars().all()
    for g in groups:
        g.swimline_id = body.swimlane_id
    unscheduled = await unschedule_out_of_range(db, groups, swimline.pi_id)

    feature.location = "pi"
    feature.swimlane_id = body.swimlane_id
    feature.pi_id = swimline.pi_id
    return unscheduled


async def _apply_move_to_backlog(db: AsyncSession, feature: Feature) -> None:
    groups = (await db.execute(
        select(Group).where(Group.feature_system_id == feature.system_id)
    )).scalars().all()
    if groups:
        group_ids = [g.system_id for g in groups]
        await db.execute(sql_update(PBI).where(PBI.group_id.in_(group_ids)).values(group_id=None))
    for g in groups:
        await db.delete(g)
    feature.location = "backlog"
    feature.pi_id = None
    feature.swimlane_id = None


_PLACEMENT_FIELDS = {"location", "pi_id", "swimlane_id"}


def _refuse_loose_placement(fields: set[str]) -> None:
    """Placement changes only as a whole: to a swimlane (its PI follows) or to the backlog.

    Setting location, pi_id or swimlane_id on their own could leave a feature "in a PI"
    with no swimlane, or in a PI its swimlane is not part of.
    """
    if fields & _PLACEMENT_FIELDS:
        raise _unprocessable(
            "PLACEMENT_INCOMPLETE",
            "Move a feature by giving swimlane_id (its PI follows) or location='backlog'",
        )


@router.get("/api/v1/projects/{project_id}/features")
async def list_features(
    project_id: str,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(get_current_user)],
    sort: Annotated[str, Query(pattern="^(created_at|name)$")] = "created_at",
) -> list[FeatureResponse]:
    if not await db.get(Project, project_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")
    q = select(Feature).where(Feature.project_id == project_id)
    q = q.order_by(Feature.title.asc() if sort == "name" else Feature.created_at.desc())
    features = (await db.execute(q)).scalars().all()
    efforts = await feature_efforts(db, [f.system_id for f in features])
    return [
        FeatureResponse.model_validate(f).model_copy(update={"effort": efforts.get(f.system_id, 0)})
        for f in features
    ]


@router.post("/api/v1/projects/{project_id}/features", status_code=status.HTTP_201_CREATED)
async def create_feature(
    project_id: str,
    body: FeatureCreate,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(require_edit_lock)],
) -> FeatureResponse:
    if not await db.get(Project, project_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")

    user_id = body.id
    if user_id is not None and not await is_user_id_available(db, project_id, user_id):
        raise _id_conflict(user_id)

    state_id = await validate_state_id(db, project_id, "feature", body.state_id)
    await check_owner(db, project_id, body.team_id, None, None)

    feature = Feature(
        project_id=project_id,
        user_id=user_id,
        title=body.title,
        description=body.description,
        state_id=state_id,
        team_id=body.team_id,
    )
    db.add(feature)
    await db.commit()
    await db.refresh(feature)
    await broadcaster.broadcast(project_id, "feature:created", {"system_id": feature.system_id})
    return await _enrich(db, feature)


@router.get("/api/v1/features/{feature_id}")
async def get_feature(
    feature_id: str,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(get_current_user)],
) -> FeatureResponse:
    return await _enrich(db, await _get_feature_or_404(db, feature_id))


@router.patch("/api/v1/features/{feature_id}")
async def update_feature(
    feature_id: str,
    body: FeatureUpdate,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(require_edit_lock)],
) -> FeatureMoveResponse:
    feature = await _get_feature_or_404(db, feature_id)
    fields = body.model_fields_set
    unscheduled: list[UnscheduledGroup] = []
    owner_before = feature.team_id

    await _apply_metadata_fields(db, feature, body, fields)

    moving_to_swimlane = "swimlane_id" in fields and body.swimlane_id is not None
    moving_to_backlog = "location" in fields and body.location == "backlog"

    if moving_to_swimlane:
        unscheduled = await _apply_move_to_swimlane(db, feature, body, fields)
    elif moving_to_backlog:
        await _apply_move_to_backlog(db, feature)
    else:
        _refuse_loose_placement(fields)

    feature.modified_at = datetime.now(timezone.utc)
    await db.commit()
    await db.refresh(feature)
    event = "feature:moved" if (moving_to_swimlane or moving_to_backlog) else "feature:updated"
    await broadcaster.broadcast(feature.project_id, event, {"system_id": feature_id})
    owner_changed = feature.team_id != owner_before
    if owner_changed:
        # Its stories count for another team now: sprint loads and forecasts move.
        await broadcaster.broadcast(feature.project_id, "ownership:updated", {})
    if moving_to_swimlane or moving_to_backlog or owner_changed:
        await notify_team_achievement(db, feature.project_id)
    return await _moved(db, feature, unscheduled)


async def _move_stories(
    db: AsyncSession,
    feature: Feature,
    target_pi_id: str,
    target_swimline_id: str,
    selected_ids: set[str],
    all_pbi_ids: set[str],
) -> FeatureMoveResponse:
    """Move these stories of *feature* to a later PI: the whole feature when they are
    all of its stories, else a continuation holding them. Commits and broadcasts."""
    if selected_ids == all_pbi_ids:
        # Every PBI is moving — no split needed, just relocate the whole feature.
        update_body = FeatureUpdate(swimlane_id=target_swimline_id, pi_id=target_pi_id)
        unscheduled = await _apply_move_to_swimlane(db, feature, update_body, update_body.model_fields_set)
        feature.modified_at = datetime.now(timezone.utc)
        await db.commit()
        await db.refresh(feature)
        await broadcaster.broadcast(feature.project_id, "feature:moved", {"system_id": feature.system_id})
        return await _moved(db, feature, unscheduled)

    new_feature = Feature(
        project_id=feature.project_id,
        title=feature.title,
        description=feature.description,
        location="pi",
        pi_id=target_pi_id,
        swimlane_id=target_swimline_id,
        continued_from_feature_id=feature.system_id,
        # The continuation is the same work carried into a later PI, so it starts from
        # the same State. Both lists are the project's feature list, so the id is valid.
        state_id=feature.state_id,
        # Azure DevOps knows one work item; the continuation carries its fields.
        epic_id=feature.epic_id,
        epic_title=feature.epic_title,
        area_path=feature.area_path,
        # Same work, same owner — from the same area path, or the same hand.
        team_id=feature.team_id,
        state_changed_on=feature.state_changed_on,
        # A later-PI part of a placeholder is still a placeholder.
        is_placeholder=feature.is_placeholder,
    )
    db.add(new_feature)
    await db.flush()

    pbis = (await db.execute(select(PBI).where(PBI.system_id.in_(selected_ids)))).scalars().all()
    freed_group_ids: list[str] = []
    for pbi in pbis:
        freed = await detach_pbi_from_group(db, pbi)
        if freed:
            freed_group_ids.append(freed)
        pbi.parent_feature_system_id = new_feature.system_id
        pbi.pi_id = target_pi_id
        pbi.swimlane_id = target_swimline_id
        pbi.modified_at = datetime.now(timezone.utc)

    await db.commit()
    await db.refresh(new_feature)

    await broadcaster.broadcast(feature.project_id, "feature:created", {"system_id": new_feature.system_id})
    await broadcaster.broadcast(feature.project_id, "feature:updated", {"system_id": feature.system_id})
    for pbi_id in selected_ids:
        await broadcaster.broadcast(feature.project_id, "pbi:updated", {"system_id": pbi_id})
    for group_id in freed_group_ids:
        await broadcaster.broadcast(feature.project_id, "group:deleted", {"system_id": group_id})
    await notify_team_achievement(db, feature.project_id)

    return await _moved(db, new_feature, [])


@router.post("/api/v1/features/{feature_id}/split")
async def split_feature(
    feature_id: str,
    body: FeatureSplitRequest,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(require_edit_lock)],
) -> FeatureMoveResponse:
    feature = await _get_feature_or_404(db, feature_id)
    if feature.location != "pi":
        one = (await project_term(db, feature.project_id)).lower_one
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={
                "error": "FEATURE_NOT_IN_PI",
                "message": f"Feature must be in {a_or_an(one)} to split",
            },
        )

    target_pi = await pi_in_project(db, body.target_pi_id, feature.project_id)
    if body.target_swimline_id is not None:
        swimline = await swimline_in_project(db, body.target_swimline_id, feature.project_id)
        if swimline.pi_id != body.target_pi_id:
            one = (await project_term(db, feature.project_id)).lower_one
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail={
                    "error": "SWIMLANE_PI_MISMATCH",
                    "message": f"Swimline does not belong to target {one}",
                },
            )

    all_pbi_ids = set((await db.execute(
        select(PBI.system_id).where(PBI.parent_feature_system_id == feature.system_id)
    )).scalars().all())
    selected_ids = set(body.pbi_ids)
    if not selected_ids.issubset(all_pbi_ids):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"error": "PBI_NOT_IN_FEATURE", "message": "One or more PBIs do not belong to this feature"},
        )

    return await _move_stories_to(
        db, feature, target_pi, body.target_swimline_id, body.new_swimline_name, selected_ids, all_pbi_ids
    )


async def _move_stories_to(
    db: AsyncSession,
    feature: Feature,
    target_pi: PI,
    swimline_id: str | None,
    new_swimline_name: str | None,
    selected_ids: set[str],
    all_pbi_ids: set[str],
) -> FeatureMoveResponse:
    """``_move_stories`` into an existing swimline, or into one made for the move.

    A new swimline is added only now, after every check has passed, and is committed
    with the move, so a refused move leaves the target PI as it was.
    """
    await check_lineage_order(db, feature, target_pi, as_new_part=selected_ids != all_pbi_ids)
    if new_swimline_name is None:
        assert swimline_id is not None
        return await _move_stories(db, feature, target_pi.system_id, swimline_id, selected_ids, all_pbi_ids)
    swimline = await add_swimline_for_move(db, target_pi, new_swimline_name)
    moved = await _move_stories(db, feature, target_pi.system_id, swimline.system_id, selected_ids, all_pbi_ids)
    await broadcaster.broadcast(feature.project_id, "swimline:created", {"system_id": swimline.system_id})
    return moved


def _unprocessable(error: str, message: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        detail={"error": error, "message": message},
    )


@router.get("/api/v1/features/{feature_id}/carry-plan")
async def get_carry_plan(
    feature_id: str,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(get_current_user)],
) -> FeatureCarryPlan:
    """Which of the feature's stories carrying it to a later PI would take.

    Planned stories (on a card in this PI) stay; the unfinished rest is preselected.
    """
    feature = await _get_feature_or_404(db, feature_id)
    return await carry_plan(db, feature)


async def _carry_target_swimline(
    db: AsyncSession, feature: Feature, target_pi: PI, swimline_id: str | None
) -> str:
    if swimline_id is not None:
        swimline = await db.get(Swimline, swimline_id)
        if not swimline:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Swimline not found")
        if swimline.pi_id != target_pi.system_id:
            one = (await project_term(db, target_pi.project_id)).lower_one
            raise _unprocessable("SWIMLANE_PI_MISMATCH", f"Swimline does not belong to target {one}")
        return swimline.system_id
    own = await db.get(Swimline, feature.swimlane_id) if feature.swimlane_id else None
    name = own.name.strip().lower() if own else None
    candidates = (await db.execute(
        select(Swimline).where(Swimline.pi_id == target_pi.system_id)
    )).scalars().all()
    match = next((sl for sl in candidates if name is not None and sl.name.strip().lower() == name), None)
    if match is None:
        raise _unprocessable(
            "NO_MATCHING_SWIMLANE",
            f"{target_pi.name} has no swimlane named like this feature's; name one.",
        )
    return match.system_id


@router.post("/api/v1/features/{feature_id}/carry")
async def carry_feature(
    feature_id: str,
    body: FeatureCarryRequest,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(require_edit_lock)],
) -> FeatureMoveResponse:
    """Carry a feature's unplanned stories to a later PI.

    Planned stories stay, so this makes a continuation unless every story goes,
    in which case the feature itself moves. Unlike ``split``, which also carries
    a card's planned stories, a planned story here is refused.
    """
    feature = await _get_feature_or_404(db, feature_id)
    if feature.location != "pi" or feature.pi_id is None:
        one = (await project_term(db, feature.project_id)).lower_one
        raise _unprocessable("FEATURE_NOT_IN_PI", f"Feature must be in {a_or_an(one)} to carry")

    target = await db.get(PI, body.target_pi_id)
    if target is None or target.project_id != feature.project_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="PI not found")
    current = await db.get(PI, feature.pi_id)
    if target.system_id == feature.pi_id:
        one = (await project_term(db, feature.project_id)).lower_one
        raise _unprocessable("SAME_PI", f"The feature is already in this {one}")
    if target.state == "closed":
        raise _unprocessable("PI_CLOSED", f"{target.name} is closed and takes no new work")
    if current and current.start_date and target.start_date and target.start_date < current.start_date:
        raise _unprocessable("TARGET_PI_EARLIER", f"{target.name} starts before {current.name}")

    swimline_id = (
        None
        if body.new_swimline_name is not None
        else await _carry_target_swimline(db, feature, target, body.target_swimline_id)
    )

    plan = await carry_plan(db, feature)
    by_id = {s.system_id: s for s in plan.stories}
    if body.pbi_ids is None:
        selected = {s.system_id for s in plan.stories if s.carry}
    else:
        selected = set(body.pbi_ids)
        if not selected.issubset(by_id):
            raise _unprocessable("PBI_NOT_IN_FEATURE", "One or more PBIs do not belong to this feature")
        planned = [by_id[i] for i in selected if by_id[i].planned]
        if planned:
            labels = ", ".join(f"[{s.id}] {s.title}" if s.id else s.title for s in planned)
            raise _unprocessable(
                "STORY_PLANNED",
                f"Planned stories stay in their {(await project_term(db, feature.project_id)).lower_one}; "
                f"move their card instead: {labels}",
            )
    if not selected:
        raise _unprocessable("NOTHING_TO_CARRY", "No unplanned, unfinished story to carry")

    return await _move_stories_to(db, feature, target, swimline_id, body.new_swimline_name, selected, set(by_id))


@router.get("/api/v1/features/{feature_id}/deletion-preview")
async def get_deletion_preview(
    feature_id: str,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(get_current_user)],
) -> FeatureDeletionPreview:
    """Everything deleting the feature would remove, its continuations included (ADR 0004)."""
    await _get_feature_or_404(db, feature_id)
    return await deletion_preview(db, feature_id)


@router.post("/api/v1/features/{feature_id}/cancel-continuation")
async def cancel_continuation(
    feature_id: str,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(require_edit_lock)],
) -> FeatureResponse:
    feature = await _get_feature_or_404(db, feature_id)
    if feature.continued_from_feature_id is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"error": "NOT_A_CONTINUATION", "message": "Feature is not a continuation"},
        )

    downstream = (await db.execute(
        select(func.count()).where(Feature.continued_from_feature_id == feature.system_id)
    )).scalar_one()
    if downstream > 0:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"error": "HAS_CONTINUATIONS", "message": "Cancel its downstream continuations first"},
        )

    origin = await db.get(Feature, feature.continued_from_feature_id)
    if not origin:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Origin feature not found")

    pbis = (await db.execute(
        select(PBI).where(PBI.parent_feature_system_id == feature.system_id)
    )).scalars().all()
    moved_ids = [pbi.system_id for pbi in pbis]
    freed_group_ids: list[str] = []
    for pbi in pbis:
        freed = await detach_pbi_from_group(db, pbi)
        if freed:
            freed_group_ids.append(freed)
        pbi.parent_feature_system_id = origin.system_id
        pbi.pi_id = origin.pi_id
        pbi.swimlane_id = origin.swimlane_id
        pbi.location = origin.location
        pbi.modified_at = datetime.now(timezone.utc)

    # Re-parent the PBIs before deleting, then drop the stale ORM collection so the
    # delete-orphan cascade doesn't destroy the PBIs we just moved to the origin.
    await db.flush()
    db.expire(feature, ["pbis"])
    await db.delete(feature)
    await db.commit()
    await db.refresh(origin)

    await broadcaster.broadcast(origin.project_id, "feature:deleted", {"system_id": feature_id})
    await broadcaster.broadcast(origin.project_id, "feature:updated", {"system_id": origin.system_id})
    for pbi_id in moved_ids:
        await broadcaster.broadcast(origin.project_id, "pbi:updated", {"system_id": pbi_id})
    for group_id in freed_group_ids:
        await broadcaster.broadcast(origin.project_id, "group:deleted", {"system_id": group_id})
    await notify_team_achievement(db, origin.project_id)

    return await _enrich(db, origin)


@router.delete("/api/v1/projects/{project_id}/backlog")
async def clear_backlog(
    project_id: str,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(require_edit_lock)],
) -> BulkDeleteResponse:
    if not await db.get(Project, project_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")
    count = (await db.execute(
        select(func.count()).select_from(Feature).where(
            Feature.project_id == project_id, Feature.location == "backlog"
        )
    )).scalar_one()
    backlog_ids = select(Feature.system_id).where(
        Feature.project_id == project_id, Feature.location == "backlog"
    )
    await db.execute(sql_delete(PBI).where(PBI.parent_feature_system_id.in_(backlog_ids)))
    await db.execute(sql_delete(Feature).where(Feature.project_id == project_id, Feature.location == "backlog"))
    await db.commit()
    await broadcaster.broadcast(project_id, "backlog:cleared", {"project_id": project_id})
    await notify_team_achievement(db, project_id)
    return BulkDeleteResponse(deleted_features=count)


@router.delete("/api/v1/projects/{project_id}/features")
async def clear_all_features(
    project_id: str,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(require_edit_lock)],
) -> BulkDeleteResponse:
    if not await db.get(Project, project_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")
    count = (await db.execute(
        select(func.count()).select_from(Feature).where(Feature.project_id == project_id)
    )).scalar_one()
    # PBI.group_id → Group and Group.story_system_id → PBI form a cycle that SQLAlchemy's
    # unit-of-work cannot topologically sort. Delete in explicit dependency order instead.
    feature_ids = select(Feature.system_id).where(Feature.project_id == project_id)
    group_ids = select(Group.system_id).where(Group.feature_system_id.in_(feature_ids))
    await db.execute(sql_update(PBI).where(PBI.group_id.in_(group_ids)).values(group_id=None))
    await db.execute(sql_delete(Group).where(Group.feature_system_id.in_(feature_ids)))
    await db.execute(sql_delete(PBI).where(PBI.project_id == project_id))
    await db.execute(sql_delete(Feature).where(Feature.project_id == project_id))
    await db.commit()
    await broadcaster.broadcast(project_id, "features:cleared", {"project_id": project_id})
    await notify_team_achievement(db, project_id)
    return BulkDeleteResponse(deleted_features=count)


@router.delete("/api/v1/features/{feature_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_feature(
    feature_id: str,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(require_edit_lock)],
) -> None:
    feature = await _get_feature_or_404(db, feature_id)
    project_id = feature.project_id
    # Takes the feature's continuations with it, and unpicks the PBI↔Group cycle
    # first so a feature with placed stories can be deleted at all.
    deletion = await delete_features(db, [feature_id])
    await db.commit()
    for deleted_id in deletion.feature_ids:
        await broadcaster.broadcast(project_id, "feature:deleted", {"system_id": deleted_id})
    for group_id in deletion.group_ids:
        await broadcaster.broadcast(project_id, "group:deleted", {"system_id": group_id})
    await notify_team_achievement(db, project_id)
