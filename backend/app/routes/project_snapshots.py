import copy
from datetime import datetime, timezone
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import HTMLResponse
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_session
from app.middleware.deps import require_edit_lock, require_editor_or_above
from app.models.activity_log import ActorType
from app.models.edit_lock import EditLock
from app.models.feature import Feature
from app.models.pbi import PBI
from app.models.pi import PI
from app.models.pi_plan_baseline import PIPlanBaseline
from app.models.project import Project
from app.models.project_snapshot import ProjectSnapshot
from app.models.project_state import ProjectState
from app.models.user import User
from app.schemas import (
    SnapshotCreate,
    SnapshotDiffResponse,
    SnapshotResponse,
)
from app.schemas.project import ProjectRestoreResponse
from app.services.activity import log_activity
from app.services.current_pi import project_response
from app.services.date_format import fmt_stamp
from app.services.events import broadcaster
from app.services.increment_term import project_term
from app.services.ownership import apply_rules, project_teams
from app.services.pi_plan import lift_project_baselines, restore_lifted_baselines
from app.services.snapshot import (
    available_dropped_note,
    dropped_owner_count,
    increment_term_from,
    owners_dropped_note,
    restore_continuations_and_stories,
    restore_features,
    restore_groups,
    restore_pbis,
    restore_pi_structures,
    restore_states,
    serialize_project,
    sprint_length_weeks_from,
    sprints_per_increment_from,
    take_snapshot,
)
from app.services.snapshot_diff import diff_project_states
from app.services.snapshot_diff_html import render_diff_html
from app.services.sprint_index import check_payload_sprints, unschedule_payload_groups
from app.services.team_events import notify_team_achievement

router = APIRouter(prefix="/api/v1/projects/{project_id}/snapshots", tags=["project-snapshots"])


async def _get_project_or_404(db: AsyncSession, project_id: str) -> Project:
    project = await db.get(Project, project_id)
    if not project:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")
    return project


async def _get_snapshot_or_404(db: AsyncSession, project_id: str, snapshot_id: str) -> ProjectSnapshot:
    snapshot = await db.get(ProjectSnapshot, snapshot_id)
    if not snapshot or snapshot.project_id != project_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Snapshot not found")
    return snapshot


@router.post("/", status_code=status.HTTP_201_CREATED)
async def create_snapshot(
    project_id: str,
    body: SnapshotCreate,
    db: Annotated[AsyncSession, Depends(get_session)],
    current_user: Annotated[User, Depends(require_editor_or_above)],
) -> SnapshotResponse:
    project = await _get_project_or_404(db, project_id)
    snapshot = await take_snapshot(db, project, body.name, current_user.username)
    await db.commit()
    await db.refresh(snapshot)

    await log_activity(
        db,
        actor_type=ActorType.human,
        actor_username=current_user.username,
        action="snapshot.create",
        resource_type="snapshot",
        resource_id=snapshot.system_id,
        project_id=project_id,
        details={"name": snapshot.name},
    )
    await broadcaster.broadcast(
        project_id, "snapshot:created", {"system_id": snapshot.system_id, "name": snapshot.name}
    )
    return SnapshotResponse.model_validate(snapshot)


@router.get("/")
async def list_snapshots(
    project_id: str,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(require_editor_or_above)],
) -> list[SnapshotResponse]:
    await _get_project_or_404(db, project_id)
    result = await db.execute(
        select(ProjectSnapshot, PI.name)
        .outerjoin(PIPlanBaseline, PIPlanBaseline.snapshot_id == ProjectSnapshot.system_id)
        .outerjoin(PI, PI.system_id == PIPlanBaseline.pi_id)
        .where(ProjectSnapshot.project_id == project_id)
        .order_by(ProjectSnapshot.created_at.desc())
    )
    return [
        SnapshotResponse.model_validate(snapshot).model_copy(update={"pi_plan_of": pi_name})
        for snapshot, pi_name in result.all()
    ]


async def _resolve_baseline(
    db: AsyncSession, project_id: str, snapshot_id: str | None
) -> ProjectSnapshot:
    """The named snapshot, or the newest one when ``snapshot_id`` is omitted."""
    if snapshot_id:
        return await _get_snapshot_or_404(db, project_id, snapshot_id)
    result = await db.execute(
        select(ProjectSnapshot)
        .where(ProjectSnapshot.project_id == project_id)
        .order_by(ProjectSnapshot.created_at.desc())
        .limit(1)
    )
    snapshot = result.scalar_one_or_none()
    if not snapshot:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No snapshot to diff against",
        )
    return snapshot


async def _build_diff(
    db: AsyncSession, project_id: str, snapshot_id: str | None, pi_id: str | None
) -> dict[str, Any]:
    project = await _get_project_or_404(db, project_id)
    if pi_id is not None:
        pi = await db.get(PI, pi_id)
        if not pi or pi.project_id != project_id:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="PI not found")
    snapshot = await _resolve_baseline(db, project_id, snapshot_id)

    baseline_project = snapshot.snapshot_data["project"]
    current_project = (await serialize_project(db, project))["project"]
    meta = {
        "system_id": snapshot.system_id,
        "name": snapshot.name,
        "created_at": snapshot.created_at.isoformat(),
        "created_by": snapshot.created_by,
    }
    return diff_project_states(
        baseline_project, current_project, snapshot_meta=meta, pi_id=pi_id
    )


@router.get("/diff")
async def diff_snapshot(
    project_id: str,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(require_editor_or_above)],
    snapshot_id: Annotated[str | None, Query()] = None,
    pi_id: Annotated[str | None, Query()] = None,
) -> SnapshotDiffResponse:
    """Diff the live project against a snapshot (latest when snapshot_id omitted).

    Pass ``pi_id`` to scope the diff to a single PI (including items moved into or
    out of it). Returns per-entity added/removed/changed lists, a summary with an
    effort delta, and a natural-language narrative.
    """
    diff = await _build_diff(db, project_id, snapshot_id, pi_id)
    return SnapshotDiffResponse(**diff)


@router.get("/diff/html", response_class=HTMLResponse)
async def diff_snapshot_html(
    project_id: str,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(require_editor_or_above)],
    snapshot_id: Annotated[str | None, Query()] = None,
    pi_id: Annotated[str | None, Query()] = None,
    refresh_seconds: Annotated[int, Query(ge=0, le=3600)] = 0,
) -> HTMLResponse:
    """Self-contained HTML rendering of the snapshot diff (twin of /diff)."""
    diff = await _build_diff(db, project_id, snapshot_id, pi_id)
    return HTMLResponse(render_diff_html(diff, refresh_seconds, await project_term(db, project_id)))


@router.delete("/{snapshot_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_snapshot(
    project_id: str,
    snapshot_id: str,
    db: Annotated[AsyncSession, Depends(get_session)],
    current_user: Annotated[User, Depends(require_editor_or_above)],
) -> None:
    snapshot = await _get_snapshot_or_404(db, project_id, snapshot_id)
    held_by = (await db.execute(
        select(PI.name)
        .join(PIPlanBaseline, PIPlanBaseline.pi_id == PI.system_id)
        .where(PIPlanBaseline.snapshot_id == snapshot_id)
    )).scalar_one_or_none()
    if held_by is not None:
        # The saved plan's item-level record (spec/pi-plan-baseline.md §6). It goes
        # with its PI, or is replaced by "Save plan again"; never on its own.
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "error": "SNAPSHOT_HOLDS_PI_PLAN",
                "message": f'This snapshot holds the saved plan of "{held_by}".',
                "details": {"pi_name": held_by},
            },
        )
    await db.delete(snapshot)
    await db.commit()

    await log_activity(
        db,
        actor_type=ActorType.human,
        actor_username=current_user.username,
        action="snapshot.delete",
        resource_type="snapshot",
        resource_id=snapshot_id,
        project_id=project_id,
        details={"name": snapshot.name},
    )
    await broadcaster.broadcast(project_id, "snapshot:deleted", {"system_id": snapshot_id})


@router.post("/{snapshot_id}/restore")
async def restore_snapshot(
    project_id: str,
    snapshot_id: str,
    db: Annotated[AsyncSession, Depends(get_session)],
    current_user: Annotated[User, Depends(require_edit_lock)],
) -> ProjectRestoreResponse:
    # Refused while someone else holds the lock: a restore wipes and rebuilds the
    # whole project, which would silently overwrite that editor's work.
    project = await _get_project_or_404(db, project_id)
    snapshot = await _get_snapshot_or_404(db, project_id, snapshot_id)
    # A copy: the payload is normalised below, and the stored snapshot must not change.
    proj_data = copy.deepcopy(snapshot.snapshot_data["project"])
    # Checked before anything is wiped. A snapshot is written from the database, so
    # this fails only for data no PI could hold (D7); a group past its PI's last
    # sprint, equally impossible from the database, comes back unscheduled.
    check_payload_sprints(proj_data)
    unschedule_payload_groups(proj_data)

    # 1. Auto safety-snapshot of the current state before we wipe anything.
    safety_name = (
        f'Before restoring "{snapshot.name}" — '
        f'{fmt_stamp(datetime.now(timezone.utc))}'
    )
    safety_snapshot = await take_snapshot(db, project, safety_name, current_user.username)

    # 2. Wipe current PBIs, Features, then PIs (cascades remove Swimlines/Sprints/Groups).
    await db.execute(delete(PBI).where(PBI.project_id == project_id))
    await db.execute(delete(Feature).where(Feature.project_id == project_id))
    await db.flush()
    # States only after the items that reference them — the FK is RESTRICT.
    await db.execute(delete(ProjectState).where(ProjectState.project_id == project_id))
    await db.flush()
    # The PIs come back under their own system_ids, so their saved plans are lifted
    # here and put back below (spec/pi-plan-baseline.md, Part 2 step 1).
    lifted_baselines = await lift_project_baselines(db, project_id)
    pi_result = await db.execute(select(PI).where(PI.project_id == project_id))
    for pi in pi_result.scalars().all():
        await db.delete(pi)
    await db.flush()

    # 3. Rebuild in place from the snapshot payload, preserving original system_ids.

    # Each team's Available is kept while the team still serves the project; a
    # snapshot without per-team values gives the total to the default team, or
    # the project's first (ADR 0028).
    teams = await project_teams(db, project_id)
    fallback = next((a for a, _ in teams if a.is_default), teams[0][0] if teams else None)
    dropped_available = restore_pi_structures(
        db, proj_data, project_id,
        {team.system_id: assignment.system_id for assignment, team in teams},
        fallback.system_id if fallback is not None else None,
    )
    await db.flush()
    restore_lifted_baselines(
        db, lifted_baselines, {pi["system_id"] for pi in proj_data["pis"]}
    )
    await db.flush()

    # States first: features and PBIs FK to them.
    restore_states(db, proj_data, project_id)
    await db.flush()

    # An owner is kept only while its team still serves the project (ADR 0027).
    serving = {team.system_id for _, team in teams}
    dropped_owners = dropped_owner_count(proj_data, serving)
    restore_features(db, proj_data, project_id, serving)
    await db.flush()

    restore_groups(db, proj_data)
    await db.flush()

    restore_pbis(db, proj_data, project_id, serving)
    await db.flush()
    # The area path rules are today's, not the snapshot's: an item with an area
    # path gets the owner they name now.
    await apply_rules(db, project_id)

    # Second pass: link references that point at rows created in this same rebuild
    # (feature→feature continuation, group→story PBI), which cannot be set at insert time.
    await restore_continuations_and_stories(db, proj_data)

    # 4. Restore project-level fields (keep current name to avoid unique-constraint issues).
    project.description = proj_data.get("description")
    project.effort_unit = proj_data.get("effort_unit", "pts")
    project.sprints_per_increment = sprints_per_increment_from(proj_data)
    project.sprint_length_weeks = sprint_length_weeks_from(proj_data)
    for field, value in increment_term_from(proj_data).items():
        setattr(project, field, value)
    project.azure_devops_url = proj_data.get("azure_devops_url")
    project.work_item_path_template = proj_data.get("work_item_path_template")
    project.modified_at = datetime.now(timezone.utc)

    # 5. Release the edit lock. require_edit_lock has refused anyone else's live lock,
    #    so this ends only the caller's own (an MCP agent's acquire, say) or a stale one.
    lock_result = await db.execute(select(EditLock).where(EditLock.project_id == project_id))
    lock = lock_result.scalar_one_or_none()
    if lock:
        lock.expires_at = datetime.now(timezone.utc)

    await db.commit()

    await log_activity(
        db,
        actor_type=ActorType.human,
        actor_username=current_user.username,
        action="snapshot.restore",
        resource_type="snapshot",
        resource_id=snapshot.system_id,
        project_id=project_id,
        details={
            "snapshot_id": snapshot.system_id,
            "snapshot_name": snapshot.name,
            "safety_snapshot_id": safety_snapshot.system_id,
        },
    )

    if lock:
        await broadcaster.broadcast(project_id, "edit-lock:released", {"released_by": current_user.username})

    await broadcaster.broadcast(project_id, "project:restored", {
        "system_id": project_id,
        "snapshot_id": snapshot.system_id,
        "snapshot_name": snapshot.name,
        "safety_snapshot_id": safety_snapshot.system_id,
    })
    await notify_team_achievement(db, project_id)

    await db.refresh(project)
    response = await project_response(db, project)
    return ProjectRestoreResponse(
        **response.model_dump(),
        restore_notes=(
            ([owners_dropped_note(dropped_owners)] if dropped_owners else [])
            + ([available_dropped_note(dropped_available)] if dropped_available else [])
        ),
    )
