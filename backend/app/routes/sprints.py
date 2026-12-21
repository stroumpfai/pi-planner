from datetime import datetime, timezone
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_session
from app.middleware.deps import get_current_user, require_edit_lock
from app.models.feature import Feature
from app.models.group import Group
from app.models.pbi import PBI
from app.models.pi import PI
from app.models.project import Project
from app.models.sprint import Sprint
from app.models.swimline import Swimline
from app.models.user import User
from app.schemas import SprintResponse, SprintUpdate
from app.schemas.group import UnscheduledGroup
from app.schemas.sprint import (
    SprintRemovalGroup,
    SprintRemovalPreview,
    SprintRemovalResult,
    TeamAvailableUpdate,
)
from app.services import team_push
from app.services.events import broadcaster
from app.services.increment_term import IncrementTerm, project_term
from app.services.increment_term import a_or_an as _a
from app.services.iteration_placement import iteration_path_taken
from app.services.sprint_alignment import refuse_misalignment
from app.services.sprint_available import set_team_available
from app.services.sprint_dates import next_sprint_dates
from app.services.sprint_index import MAX_SPRINTS, sprint_count
from app.services.sprint_view import sprint_response, sprint_responses
from app.services.team_events import notify_team_achievement

router = APIRouter(tags=["sprints"])


async def _closed(db: AsyncSession, pi: PI) -> HTTPException:
    term = await project_term(db, pi.project_id)
    return HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=f"Closed {term.lower_many} are read-only")


async def _get_or_404(db: AsyncSession, sprint_id: str) -> Sprint:
    sprint = await db.get(Sprint, sprint_id)
    if not sprint:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Sprint not found")
    return sprint


def _refuse_derived(context: team_push.PushContext) -> None:
    """A team's Available is read-only when the team derives it (§6.4, WP-7D).

    Without this an agent — or the sprint dialog — writes a number the next push
    silently reverts, which is worse than a refusal: the value looks accepted
    right up until it disappears. The same guard covers the MCP ``update_sprint``
    and ``set_sprint_capacities`` tools, because both write through these routes.
    """
    if context.is_manual:
        return
    raise HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail={
            "error": "AVAILABLE_IS_DERIVED",
            "message": (
                f"Team '{context.team.name}' derives its Available for this project. "
                "Push from the team to change it, or switch the assignment back to a "
                "hand-typed budget."
            ),
            "team_id": context.team.system_id,
            "team_name": context.team.name,
        },
    )


@router.get("/api/v1/pis/{pi_id}/sprints")
async def list_sprints(
    pi_id: str,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(get_current_user)],
) -> list[SprintResponse]:
    pi = await db.get(PI, pi_id)
    if not pi:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="PI not found")
    result = await db.execute(
        select(Sprint).where(Sprint.pi_id == pi_id).order_by(Sprint.sprint_index.asc())
    )
    return await sprint_responses(db, pi.project_id, pi_id, result.scalars().all())


async def _type_available(db: AsyncSession, sprint: Sprint, project_id: str, value: int) -> None:
    """A typed total: the sprint's own on an unserved project, its one team's otherwise.

    With several teams the total is a sum and is never typed — each `manual`
    team types its own part (ADR 0028).
    """
    contexts = await team_push.load_contexts(db, project_id)
    if not contexts:
        sprint.available = value
        return
    if len(contexts) > 1:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "error": "AVAILABLE_IS_PER_TEAM",
                "message": (
                    "Several teams serve this project, so a sprint's Available is the sum "
                    "of theirs. Set one team's value instead (team_id)."
                ),
                "team_ids": [context.team.system_id for context in contexts],
            },
        )
    _refuse_derived(contexts[0])
    # A hand-typed value is not a pushed one, so the row stops claiming a push
    # it no longer reflects.
    await set_team_available(db, sprint, contexts[0].assignment_id, value, None)


@router.patch("/api/v1/sprints/{sprint_id}")
async def update_sprint(
    sprint_id: str,
    body: SprintUpdate,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(require_edit_lock)],
) -> SprintResponse:
    sprint = await _get_or_404(db, sprint_id)

    pi = await db.get(PI, sprint.pi_id)
    if pi and pi.state == "closed":
        raise await _closed(db, pi)

    fields = body.model_fields_set
    project_id = pi.project_id if pi else None
    if "available" in fields and body.available is not None:
        if project_id:
            await _type_available(db, sprint, project_id, body.available)
        else:  # pragma: no cover - a sprint always has a PI
            sprint.available = body.available
    if "start_date" in fields:
        sprint.start_date = body.start_date
    if "end_date" in fields:
        sprint.end_date = body.end_date
    if "iteration_path" in fields:
        if body.iteration_path and project_id and await iteration_path_taken(
            db, project_id, body.iteration_path, exclude_sprint_id=sprint.system_id
        ):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={
                    "error": "ITERATION_PATH_TAKEN",
                    "message": (
                        f"Another {(await project_term(db, project_id)).lower_one} or sprint in this "
                        f'project already has iteration path "{body.iteration_path}"'
                    ),
                },
            )
        sprint.iteration_path = body.iteration_path

    sprint.modified_at = datetime.now(timezone.utc)
    if project_id and fields & {"start_date", "end_date"}:
        await refuse_misalignment(db, project_id)
    await db.commit()
    await db.refresh(sprint)

    if pi:
        await broadcaster.broadcast(pi.project_id, "sprint:capacity_changed", {"system_id": sprint_id})
        return await sprint_response(db, pi.project_id, sprint)
    return SprintResponse.model_validate(sprint)  # pragma: no cover - a sprint always has a PI


@router.put("/api/v1/sprints/{sprint_id}/team-available/{team_id}")
async def set_sprint_team_available(
    sprint_id: str,
    team_id: str,
    body: TeamAvailableUpdate,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(require_edit_lock)],
) -> SprintResponse:
    """Type what one `manual` team gives the sprint; the sprint's total follows.

    Refused for a team that derives its Available (409 AVAILABLE_IS_DERIVED) —
    that number comes from a push — and for a closed PI.
    """
    sprint = await _get_or_404(db, sprint_id)
    pi = await _pi_or_404(db, sprint.pi_id)
    if pi.state == "closed":
        raise await _closed(db, pi)
    context = await team_push.load_context(db, pi.project_id, team_id)
    if context is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "error": "TEAM_NOT_ON_PROJECT",
                "message": "That team does not serve this project.",
            },
        )
    _refuse_derived(context)
    await set_team_available(db, sprint, context.assignment_id, body.available, None)
    await db.commit()
    await db.refresh(sprint)
    await broadcaster.broadcast(pi.project_id, "sprint:capacity_changed", {"system_id": sprint_id})
    return await sprint_response(db, pi.project_id, sprint)


# ── Adding and removing sprints (plan-sprint-cadence.md, D3) ───────────────────
#
# Only at the end: inserting or reordering would renumber the indices that groups,
# CSV iteration paths and the meeting calendar's labels depend on. Adding is an
# ordinary write; removing is previewed, refused outside a draft, and — because a
# sprint holds placed groups — a human act: MCP has add_sprint and no remove
# (ADR 0021).

_SPRINTS_CHANGED = "pi:sprints_changed"


async def _pi_or_404(db: AsyncSession, pi_id: str) -> PI:
    pi = await db.get(PI, pi_id)
    if not pi:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="PI not found")
    return pi


async def _ordered_sprints(db: AsyncSession, pi_id: str) -> list[Sprint]:
    result = await db.execute(
        select(Sprint).where(Sprint.pi_id == pi_id).order_by(Sprint.sprint_index.asc())
    )
    return list(result.scalars().all())


async def _groups_in(db: AsyncSession, pi_id: str, sprint_index: int) -> list[Group]:
    result = await db.execute(
        select(Group)
        .join(Swimline, Swimline.system_id == Group.swimline_id)
        .where(Swimline.pi_id == pi_id, Group.sprint_index == sprint_index)
        .order_by(Group.name.asc())
    )
    return list(result.scalars().all())


def _removal_refusal(pi: PI, count: int, term: IncrementTerm) -> tuple[str, str] | None:
    """Why the last sprint cannot be removed, as (code, message); None when it can."""
    if pi.state != "draft":
        return (
            "PI_NOT_DRAFT",
            f"{pi.name} is not a draft: its sprints are being worked, so they can be added "
            "to but not taken away. Move it back to Draft first.",
        )
    if count <= 1:
        return ("ONLY_SPRINT", f"{pi.name} has one sprint; {_a(term.lower_one)} keeps at least one.")
    return None


@router.post("/api/v1/pis/{pi_id}/sprints", status_code=status.HTTP_201_CREATED)
async def add_sprint(
    pi_id: str,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(require_edit_lock)],
) -> SprintResponse:
    """Append one sprint after the PI's last: no path, 0 Available.

    Dated when the project has a sprint length and the last sprint has an end
    date: the new one follows on from it (D5). Otherwise undated.
    """
    pi = await _pi_or_404(db, pi_id)
    if pi.state == "closed":
        raise await _closed(db, pi)
    count = await sprint_count(db, pi_id)
    if count >= MAX_SPRINTS:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={
                "error": "SPRINT_LIMIT",
                "message": (
                    f"{pi.name} already has {MAX_SPRINTS} sprints, the most "
                    f"{_a((await project_term(db, pi.project_id)).lower_one)} can have."
                ),
            },
        )
    sprint = Sprint(pi_id=pi_id, sprint_index=count, available=0)
    project = await db.get(Project, pi.project_id)
    last = (await _ordered_sprints(db, pi_id))[-1:] if count else []
    if project and project.sprint_length_weeks and last and last[0].end_date:
        sprint.start_date, sprint.end_date = next_sprint_dates(last[0].end_date, project.sprint_length_weeks)
    db.add(sprint)
    if sprint.start_date:
        try:
            await refuse_misalignment(db, pi.project_id)
        except HTTPException as exc:
            # The dates were generated, not typed, and Add sprint has nothing to
            # untick: say how to add the sprint anyway.
            if isinstance(exc.detail, dict):
                exc.detail["message"] = (
                    f"{exc.detail['message']} To add the sprint without dates, clear the "
                    "last sprint's end date first, then date both by hand."
                )
            raise
    await db.commit()
    await db.refresh(sprint)
    await broadcaster.broadcast(pi.project_id, _SPRINTS_CHANGED, {"pi_id": pi_id})
    await db.refresh(sprint, attribute_names=["team_rows"])
    return await sprint_response(db, pi.project_id, sprint)


@router.get("/api/v1/pis/{pi_id}/sprints/last/removal-preview")
async def sprint_removal_preview(
    pi_id: str,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(get_current_user)],
) -> SprintRemovalPreview:
    """The groups removing the last sprint would leave unscheduled, and whether it may."""
    pi = await _pi_or_404(db, pi_id)
    sprints = await _ordered_sprints(db, pi_id)
    if not sprints:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="PI has no sprints")
    last = sprints[-1]
    index = last.sprint_index if last.sprint_index is not None else len(sprints) - 1
    groups = await _groups_in(db, pi_id, index)

    features = {
        f.system_id: f
        for f in (await db.execute(
            select(Feature).where(Feature.system_id.in_({g.feature_system_id for g in groups}))
        )).scalars().all()
    } if groups else {}
    efforts = dict((await db.execute(
        select(PBI.group_id, func.coalesce(func.sum(PBI.effort), 0))
        .where(PBI.group_id.in_([g.system_id for g in groups]))
        .group_by(PBI.group_id)
    )).all()) if groups else {}

    refusal = _removal_refusal(pi, len(sprints), await project_term(db, pi.project_id))
    return SprintRemovalPreview(
        sprint_id=last.system_id,
        sprint_number=index + 1,
        removable=refusal is None,
        reason=refusal[1] if refusal else None,
        groups=[
            SprintRemovalGroup(
                system_id=g.system_id,
                name=g.name,
                feature_system_id=g.feature_system_id,
                feature_id=features[g.feature_system_id].user_id if g.feature_system_id in features else None,
                feature_title=features[g.feature_system_id].title if g.feature_system_id in features else "",
                effort=float(efforts.get(g.system_id, 0) or 0),
            )
            for g in groups
        ],
    )


@router.delete("/api/v1/pis/{pi_id}/sprints/last")
async def remove_last_sprint(
    pi_id: str,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(require_edit_lock)],
) -> SprintRemovalResult:
    """Remove the PI's last sprint. Its groups stay in their swimlanes, unscheduled.

    Drafts only (409 PI_NOT_DRAFT): once a PI runs its sprints are being worked.
    A PI keeps at least one sprint (409 ONLY_SPRINT).
    """
    pi = await _pi_or_404(db, pi_id)
    sprints = await _ordered_sprints(db, pi_id)
    refusal = _removal_refusal(pi, len(sprints), await project_term(db, pi.project_id))
    if refusal is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"error": refusal[0], "message": refusal[1]},
        )
    last = sprints[-1]
    index = last.sprint_index if last.sprint_index is not None else len(sprints) - 1
    groups = await _groups_in(db, pi_id, index)
    cleared = [
        UnscheduledGroup(system_id=g.system_id, name=g.name, sprint_number=index + 1) for g in groups
    ]
    now = datetime.now(timezone.utc)
    for group in groups:
        group.sprint_index = None
        group.modified_at = now
    await db.delete(last)
    await db.commit()

    await broadcaster.broadcast(pi.project_id, _SPRINTS_CHANGED, {"pi_id": pi_id})
    await notify_team_achievement(db, pi.project_id)
    return SprintRemovalResult(
        removed_sprint_number=index + 1,
        sprint_count=len(sprints) - 1,
        unscheduled_groups=cleared,
    )
