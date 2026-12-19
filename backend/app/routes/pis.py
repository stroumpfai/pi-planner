from datetime import date, datetime, timezone
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_session
from app.middleware.deps import get_current_user, require_edit_lock
from app.models.feature import Feature
from app.models.pi import PI
from app.models.project import Project
from app.models.sprint import Sprint
from app.models.swimline import Swimline
from app.models.user import User
from app.schemas import (
    PICreate,
    PIIterationPaths,
    PIIterationPathsResponse,
    PIResponse,
    PIUpdate,
    SprintIterationPath,
)
from app.services.effort import pi_effort_and_available
from app.services.events import broadcaster
from app.services.export_naming import (
    CSV_LABEL,
    DASHBOARD_LABEL,
    PNG_LAYOUT_LABELS,
    REPORT_TYPE_LABELS,
    Disposition,
    content_disposition,
    export_filename,
)
from app.services.increment_term import IncrementTerm, project_term, term_of
from app.services.iteration_placement import first_conflicting_path, iteration_path_taken
from app.services.pi_dashboard import DashboardOptions, export_pi_dashboard
from app.services.pi_export import PNGExportOptions, export_pi_csv, export_pi_png
from app.services.pi_forecast import announce_plan_saved, save_pi_plan
from app.services.pi_plan import delete_pi_baselines
from app.services.pi_report import (
    REPORT_FORMATS,
    REPORT_TYPES,
    ReportOptions,
    export_pi_report,
)
from app.services.sprint_alignment import refuse_misalignment
from app.services.sprint_dates import sprint_dates
from app.services.sprint_index import sprint_count

router = APIRouter(tags=["pis"])

async def _pi_response(db: AsyncSession, pi: PI) -> PIResponse:
    effort, available = await pi_effort_and_available(db, pi.system_id)
    return PIResponse.model_validate(pi).model_copy(
        update={
            "total_effort": effort,
            "total_available": available,
            "sprint_count": await sprint_count(db, pi.system_id),
        }
    )


async def _get_or_404(db: AsyncSession, pi_id: str) -> PI:
    pi = await db.get(PI, pi_id)
    if not pi:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="PI not found")
    return pi


async def _export_disposition(
    db: AsyncSession, pi: PI, kind: str, ext: str, disposition: Disposition = "attachment",
) -> str:
    """Content-Disposition for a PI export, named "<Project> - <PI> - <kind>.<ext>"."""
    project = await db.get(Project, pi.project_id)
    name = export_filename(project.name if project else None, pi.name, kind, ext)
    return content_disposition(name, disposition)


async def _assert_not_closed(db: AsyncSession, pi: PI) -> None:
    if pi.state == "closed":
        term = await project_term(db, pi.project_id)
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Closed {term.lower_many} are read-only",
        )


async def _check_no_active_pi(db: AsyncSession, project_id: str, exclude_pi_id: str | None = None) -> None:
    q = select(PI).where(PI.project_id == project_id, PI.state == "in_progress")
    if exclude_pi_id:
        q = q.where(PI.system_id != exclude_pi_id)
    result = await db.execute(q)
    if result.scalar_one_or_none():
        term = await project_term(db, project_id)
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "error": "ACTIVE_PI_EXISTS",
                "message": f"Another {term.lower_one} is already in progress. Close it before starting a new one.",
            },
        )


def _iteration_path_conflict(path: str, term: IncrementTerm) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail={
            "error": "ITERATION_PATH_TAKEN",
            "message": f'Another {term.lower_one} or sprint in this project already has iteration path "{path}"',
        },
    )


def _create_sprints(
    db: AsyncSession, pi_id: str, count: int, dates: list[tuple[date, date]] | None = None
) -> None:
    for i in range(count):
        start, end = dates[i] if dates else (None, None)
        db.add(Sprint(pi_id=pi_id, sprint_index=i, available=0, start_date=start, end_date=end))


@router.get("/api/v1/projects/{project_id}/pis")
async def list_pis(
    project_id: str,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(get_current_user)],
) -> list[PIResponse]:
    if not await db.get(Project, project_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")
    result = await db.execute(
        select(PI).where(PI.project_id == project_id).order_by(PI.created_at.asc())
    )
    pis = result.scalars().all()
    return [await _pi_response(db, p) for p in pis]


@router.post("/api/v1/projects/{project_id}/pis", status_code=status.HTTP_201_CREATED)
async def create_pi(
    project_id: str,
    body: PICreate,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(require_edit_lock)],
) -> PIResponse:
    project = await db.get(Project, project_id)
    if not project:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")

    if body.state == "in_progress":
        await _check_no_active_pi(db, project_id)
    if body.iteration_path and await iteration_path_taken(db, project_id, body.iteration_path):
        raise _iteration_path_conflict(body.iteration_path, term_of(project))

    count = body.sprint_count or project.sprints_per_increment
    # D5: a start date and a sprint length give every sprint its dates, and a
    # blank end date becomes the last sprint's end. A given end date is kept even
    # when it differs; the dialog shows the difference before saving.
    dates = None
    if body.generate_sprint_dates and body.start_date and project.sprint_length_weeks:
        dates = sprint_dates(body.start_date, project.sprint_length_weeks, count)
    pi = PI(
        project_id=project_id,
        name=body.name,
        description=body.description,
        state=body.state,
        start_date=body.start_date,
        end_date=body.end_date or (dates[-1][1] if dates else None),
        iteration_path=body.iteration_path,
    )
    db.add(pi)
    await db.flush()  # obtain pi.system_id before creating sprints
    _create_sprints(db, pi.system_id, count, dates)
    if dates:
        await refuse_misalignment(db, project_id)
    await db.commit()
    await db.refresh(pi)
    await broadcaster.broadcast(project_id, "pi:created", {"system_id": pi.system_id})
    return await _pi_response(db, pi)


@router.get("/api/v1/pis/{pi_id}")
async def get_pi(
    pi_id: str,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(get_current_user)],
) -> PIResponse:
    return await _pi_response(db, await _get_or_404(db, pi_id))


@router.patch("/api/v1/pis/{pi_id}")
async def update_pi(
    pi_id: str,
    body: PIUpdate,
    db: Annotated[AsyncSession, Depends(get_session)],
    current_user: Annotated[User, Depends(require_edit_lock)],
) -> PIResponse:
    pi = await _get_or_404(db, pi_id)
    await _assert_not_closed(db, pi)

    fields = body.model_fields_set

    started = False
    if "state" in fields and body.state is not None and body.state != pi.state:
        if body.state == "in_progress":
            await _check_no_active_pi(db, pi.project_id, exclude_pi_id=pi_id)
            started = pi.state == "draft"
        pi.state = body.state

    if "name" in fields and body.name is not None:
        pi.name = body.name
    if "description" in fields:
        pi.description = body.description
    if "start_date" in fields:
        pi.start_date = body.start_date
    if "end_date" in fields:
        pi.end_date = body.end_date
    if "iteration_path" in fields:
        if body.iteration_path and await iteration_path_taken(
            db, pi.project_id, body.iteration_path, exclude_pi_id=pi.system_id
        ):
            raise _iteration_path_conflict(body.iteration_path, await project_term(db, pi.project_id))
        pi.iteration_path = body.iteration_path

    pi.modified_at = datetime.now(timezone.utc)
    if started:
        # The plan is saved as it stands when the PI starts, in the same
        # transaction as the start (spec/pi-plan-baseline.md §3). Saved after the
        # other fields, so it is taken with the PI's new name and dates.
        await save_pi_plan(db, pi, current_user, "pi_started")
    await db.commit()
    await db.refresh(pi)

    event = "pi:state_changed" if "state" in fields else "pi:updated"
    await broadcaster.broadcast(pi.project_id, event, {"system_id": pi_id, "state": pi.state})
    if started:
        await announce_plan_saved(db, pi, current_user, "pi_started")
    return await _pi_response(db, pi)


@router.put("/api/v1/pis/{pi_id}/iteration-paths")
async def set_iteration_paths(
    pi_id: str,
    body: PIIterationPaths,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(require_edit_lock)],
) -> PIIterationPathsResponse:
    """Set a PI's iteration path and its sprints' paths in one transaction.

    Saving them one row at a time cannot move a path from a sprint to the PI, or
    swap two sprints' paths: whichever row saves first collides with the other's
    old value. Checking the whole intended set at once also stops two rows of the
    same edit both claiming one path, which separate requests can each let past.
    """
    pi = await _get_or_404(db, pi_id)
    await _assert_not_closed(db, pi)

    sprints = {
        s.system_id: s
        for s in (await db.execute(select(Sprint).where(Sprint.pi_id == pi_id))).scalars().all()
    }
    unknown = [row.system_id for row in body.sprints if row.system_id not in sprints]
    if unknown:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={
                "error": "SPRINT_NOT_IN_PI",
                "message": f"Every sprint must belong to this {(await project_term(db, pi.project_id)).lower_one}",
                "details": {"sprint_ids": unknown},
            },
        )

    intended = {sid: s.iteration_path for sid, s in sprints.items()}
    intended.update({row.system_id: row.iteration_path for row in body.sprints})
    conflict = await first_conflicting_path(
        db, pi.project_id, pi_id, [body.iteration_path, *intended.values()]
    )
    if conflict is not None:
        raise _iteration_path_conflict(conflict, await project_term(db, pi.project_id))

    now = datetime.now(timezone.utc)
    if pi.iteration_path != body.iteration_path:
        pi.iteration_path = body.iteration_path
        pi.modified_at = now
    for sid, path in intended.items():
        if sprints[sid].iteration_path != path:
            sprints[sid].iteration_path = path
            sprints[sid].modified_at = now
    await db.commit()

    await broadcaster.broadcast(pi.project_id, "pi:updated", {"system_id": pi_id, "state": pi.state})
    ordered = sorted(sprints.values(), key=lambda s: s.sprint_index or 0)
    return PIIterationPathsResponse(
        iteration_path=pi.iteration_path,
        sprints=[
            SprintIterationPath(system_id=s.system_id, iteration_path=s.iteration_path)
            for s in ordered
        ],
    )


@router.delete("/api/v1/pis/{pi_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_pi(
    pi_id: str,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(require_edit_lock)],
) -> None:
    pi = await _get_or_404(db, pi_id)
    project_id = pi.project_id

    # Return all features in this PI's swimlines back to backlog
    swimlines = (await db.execute(
        select(Swimline).where(Swimline.pi_id == pi_id)
    )).scalars().all()
    swimline_ids = [s.system_id for s in swimlines]

    if swimline_ids:
        features = (await db.execute(
            select(Feature).where(Feature.swimlane_id.in_(swimline_ids))
        )).scalars().all()
        for f in features:
            f.location = "backlog"
            f.pi_id = None
            f.swimlane_id = None

    # The saved plan goes, and the snapshot it took: its item-level plan describes a
    # PI that no longer exists (spec/pi-plan-baseline.md, Part 2 step 1).
    await delete_pi_baselines(db, [pi_id], with_snapshots=True)
    await db.delete(pi)
    await db.commit()
    await broadcaster.broadcast(project_id, "pi:deleted", {"system_id": pi_id})


@router.get("/api/v1/pis/{pi_id}/export/csv")
async def export_pi_csv_endpoint(
    pi_id: str,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(get_current_user)],
) -> Response:
    pi = await _get_or_404(db, pi_id)
    content = await export_pi_csv(db, pi)
    return Response(
        content=content,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": await _export_disposition(db, pi, CSV_LABEL, "csv")},
    )


@router.get("/api/v1/pis/{pi_id}/export/png")
async def export_pi_png_endpoint(
    pi_id: str,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(get_current_user)],
    layout: Annotated[str, Query()] = "roadmap",
    show_pi_effort: Annotated[bool, Query()] = False,
    show_sprint_effort: Annotated[bool, Query()] = False,
    show_swimlane_effort: Annotated[bool, Query()] = False,
    show_events: Annotated[bool, Query()] = False,
    show_event_lines: Annotated[bool, Query()] = True,
    swimlane_text_center: Annotated[bool, Query()] = False,
    show_export_date: Annotated[bool, Query()] = False,
    split_by_swimline: Annotated[bool, Query()] = False,
    show_id: Annotated[bool, Query()] = False,
    show_forecast_summary: Annotated[bool, Query()] = False,
    show_provenance: Annotated[bool, Query()] = True,
) -> Response:
    pi = await _get_or_404(db, pi_id)
    opts = PNGExportOptions(
        layout=layout,
        show_pi_effort=show_pi_effort,
        show_sprint_effort=show_sprint_effort,
        show_swimlane_effort=show_swimlane_effort,
        show_events=show_events,
        show_event_lines=show_event_lines,
        swimlane_text_center=swimlane_text_center,
        show_export_date=show_export_date,
        split_by_swimline=split_by_swimline,
        show_id=show_id,
        show_forecast_summary=show_forecast_summary,
        show_provenance=show_provenance,
    )
    content = await export_pi_png(db, pi, opts)
    kind = PNG_LAYOUT_LABELS.get(layout, PNG_LAYOUT_LABELS["roadmap"])
    return Response(
        content=content,
        media_type="image/png",
        headers={"Content-Disposition": await _export_disposition(db, pi, kind, "png")},
    )


@router.get("/api/v1/pis/{pi_id}/report")
async def export_pi_report_endpoint(
    pi_id: str,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(get_current_user)],
    report_type: Annotated[str, Query()] = "readiness",  # readiness | readout | breakdown | team
    fmt: Annotated[str, Query()] = "markdown",  # markdown | pdf
    show_ids: Annotated[bool, Query()] = True,
    show_states: Annotated[bool, Query()] = True,  # breakdown only
    include_unplaced: Annotated[bool, Query()] = True,  # breakdown only
) -> Response:
    if report_type not in REPORT_TYPES:
        raise HTTPException(status_code=422, detail=f"Invalid report_type: {report_type}")
    if fmt not in REPORT_FORMATS:
        raise HTTPException(status_code=422, detail=f"Invalid fmt: {fmt}")
    pi = await _get_or_404(db, pi_id)
    opts = ReportOptions(
        report_type=report_type,
        fmt=fmt,
        show_ids=show_ids,
        show_states=show_states,
        include_unplaced=include_unplaced,
    )
    content, media_type, ext = await export_pi_report(db, pi, opts)
    kind = REPORT_TYPE_LABELS[report_type]
    return Response(
        content=content,
        media_type=media_type,
        headers={"Content-Disposition": await _export_disposition(db, pi, kind, ext)},
    )


@router.get("/api/v1/pis/{pi_id}/export/html")
async def export_pi_dashboard_endpoint(
    pi_id: str,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(get_current_user)],
    refresh_seconds: Annotated[int, Query(ge=0, le=3600)] = 30,
    show_ids: Annotated[bool, Query()] = False,
) -> Response:
    pi = await _get_or_404(db, pi_id)
    opts = DashboardOptions(refresh_seconds=refresh_seconds, show_ids=show_ids)
    html = await export_pi_dashboard(db, pi, opts)
    disposition = await _export_disposition(db, pi, DASHBOARD_LABEL, "html", "inline")
    return Response(
        content=html,
        media_type="text/html; charset=utf-8",
        headers={"Content-Disposition": disposition},
    )
