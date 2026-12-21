import json
from dataclasses import dataclass, field
from datetime import date, datetime, timezone
from typing import Annotated, Any
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, Response, UploadFile, status
from fastapi.responses import JSONResponse
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.database import get_session
from app.middleware.deps import get_current_user, require_editor_or_above
from app.models.project import Project
from app.models.team import (
    DEFAULT_FORECAST_SPRINTS,
    MAX_FORECAST_SPRINTS,
    MIN_FORECAST_SPRINTS,
    Absence,
    Meeting,
    MeetingAttendee,
    MemberPatternVersion,
    Team,
    TeamMember,
    TeamProject,
    TeamProjectAllocation,
)
from app.models.user import User
from app.schemas import (
    MAX_ABSENCES_PER_MEMBER,
    MAX_MEETINGS_PER_TEAM,
    MAX_MEMBERS_PER_TEAM,
    MAX_PATTERN_VERSIONS_PER_MEMBER,
    MAX_TEAMS,
    MemberLoad,
    TeamCreate,
    TeamImportResponse,
    TeamResponse,
    TeamUpdate,
    UpcomingOverload,
)
from app.services.allocation_timeline import Assignment, clamp, in_force_on
from app.services.assignment_scope import assignment_from_row, member_loads, upcoming_overloads
from app.services.clock import utc_today
from app.services.concurrency import IfMatch, check_if_match, set_etag
from app.services.events import broadcaster, team_channel
from app.services.holiday_import import apply_holiday_import, plan_holiday_import
from app.services.holidays import forget_team
from app.services.team_colors import resolve_team_color
from app.services.team_events import ACHIEVEMENT_CHANGED
from app.services.team_export import serialize_team

_IMPORT_MAX_BYTES = 10 * 1024 * 1024  # 10 MB

# No require_edit_lock anywhere below. These paths carry no project_id, so
# _resolve_locked_project_id would return None and the dependency would be a
# no-op — team endpoints are outside the single-writer lock by construction
# (spec/teams.md §4.1). Concurrency here is If-Match, per row (§4.2).
router = APIRouter(prefix="/api/v1/teams", tags=["teams"])


async def _get_or_404(db: AsyncSession, team_id: str) -> Team:
    team = await db.get(Team, team_id)
    if not team:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Team not found")
    return team


@dataclass
class _Summary:
    """What a team row carries beyond the team itself."""

    member_count: int = 0
    # (project_id, share_pct, share_days), in period order.
    assignments: list[tuple[str, int, float | None]] = field(default_factory=list)
    member_loads: list[MemberLoad] = field(default_factory=list)
    upcoming_overloads: list[UpcomingOverload] = field(default_factory=list)
    remaining_project_id: str | None = None


async def _summaries(
    db: AsyncSession, team_ids: list[str], on: date | None = None
) -> dict[str, _Summary]:
    """Member counts, served projects with their shares, and member loads on *on*.

    A fixed number of queries however many teams are listed: the landing page
    reads every team at once (§7.1). *on* is today when omitted; the Projects tab
    passes the date it is showing, so its loads match its allocations (ADR 0020).
    """
    summaries = {team_id: _Summary() for team_id in team_ids}
    if not team_ids:
        return summaries

    member_rows = (
        await db.execute(
            select(TeamMember)
            .where(TeamMember.team_id.in_(team_ids))
            # A load in days converts against each member's current contract.
            .options(selectinload(TeamMember.pattern_versions))
            .order_by(TeamMember.order_index.asc(), TeamMember.created_at.asc())
        )
    ).scalars().all()
    members: dict[str, list[TeamMember]] = {}
    for member in member_rows:
        members.setdefault(member.team_id, []).append(member)

    assignment_rows = list(
        (
            await db.execute(
                select(TeamProject)
                .where(TeamProject.team_id.in_(team_ids))
                .options(
                    selectinload(TeamProject.allocations).selectinload(
                        TeamProjectAllocation.members
                    )
                )
            )
        ).scalars().all()
    )
    assignment_rows.sort(key=lambda a: (a.active_from or date.min, a.created_at))
    assignments: dict[str, list[Assignment]] = {}
    for row in assignment_rows:
        assignments.setdefault(row.team_id, []).append(assignment_from_row(row))

    today = on or utc_today()
    for team_id, summary in summaries.items():
        team_members = members.get(team_id, [])
        team_assignments = assignments.get(team_id, [])
        summary.member_count = len(team_members)
        # The allocation in force today, or the nearest one for a project whose
        # period has not started or has ended: what the home page names.
        current = [(a, a.allocation_on(clamp(a, today))) for a in team_assignments]
        summary.assignments = [
            (a.project_id, alloc.share_pct, alloc.share_days) for a, alloc in current
        ]
        in_force = in_force_on(team_assignments, today)
        summary.remaining_project_id = next(
            (a.project_id for a in team_assignments
             if a.system_id in in_force and in_force[a.system_id][0].remaining),
            None,
        )
        summary.member_loads = member_loads(team_members, team_assignments, today)
        summary.upcoming_overloads = upcoming_overloads(team_members, team_assignments, today)
    return summaries


def _response(team: Team, summary: _Summary) -> TeamResponse:
    return TeamResponse.model_validate(team).model_copy(
        update={
            "member_count": summary.member_count,
            "project_ids": [project_id for project_id, _, _ in summary.assignments],
            "project_shares": {project_id: pct for project_id, pct, _ in summary.assignments},
            "project_share_days": {
                project_id: days for project_id, _, days in summary.assignments if days is not None
            },
            "remaining_project_id": summary.remaining_project_id,
            "member_loads": summary.member_loads,
            "upcoming_overloads": summary.upcoming_overloads,
        }
    )


async def _one_response(db: AsyncSession, team: Team, on: date | None = None) -> TeamResponse:
    summaries = await _summaries(db, [team.system_id], on)
    return _response(team, summaries[team.system_id])


def _name_taken(name: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail={"error": "TEAM_NAME_TAKEN", "message": f"A team named '{name}' already exists"},
    )


@router.get("")
async def list_teams(
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(get_current_user)],
) -> list[TeamResponse]:
    result = await db.execute(select(Team).order_by(func.lower(Team.name).asc()))
    teams = list(result.scalars().all())
    summaries = await _summaries(db, [t.system_id for t in teams])
    return [_response(t, summaries[t.system_id]) for t in teams]


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_team(
    body: TeamCreate,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(require_editor_or_above)],
) -> TeamResponse:
    existing = await db.scalar(select(func.count(Team.system_id)))
    if (existing or 0) >= MAX_TEAMS:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "error": "TEAM_LIMIT_REACHED",
                "message": f"An instance holds at most {MAX_TEAMS} teams.",
            },
        )

    team = Team(
        name=body.name,
        description=body.description,
        normal_day_hours=body.normal_day_hours,
        color=await resolve_team_color(db, body.color),
    )
    db.add(team)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise _name_taken(body.name)
    await db.refresh(team)
    # No create event: a team nobody is watching yet has no channel with listeners,
    # exactly as a newly created project has none.

    # Stamp the tag here too, so "create then immediately rename" does not need a
    # GET in between purely to learn a value this response already knows.
    set_etag(response, team.modified_at)
    return _response(team, _Summary())


@router.get("/{team_id}")
async def get_team(
    team_id: str,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(get_current_user)],
    as_of: Annotated[
        date | None,
        Query(description="The date the member loads and shares describe; today when omitted"),
    ] = None,
) -> TeamResponse:
    team = await _get_or_404(db, team_id)
    # The tag a later PATCH or DELETE has to quote back in If-Match (§4.2).
    set_etag(response, team.modified_at)
    return await _one_response(db, team, as_of)


@router.patch("/{team_id}")
async def update_team(
    team_id: str,
    body: TeamUpdate,
    if_match: IfMatch,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(require_editor_or_above)],
) -> TeamResponse:
    team = await _get_or_404(db, team_id)
    check_if_match(if_match, team.modified_at, await _one_response(db, team))

    shown_changed = (body.name is not None and body.name != team.name) or (
        body.color is not None and body.color != team.color
    )
    if body.name is not None:
        team.name = body.name
    if "description" in body.model_fields_set:
        team.description = body.description
    if body.normal_day_hours is not None:
        team.normal_day_hours = body.normal_day_hours
    if body.color is not None:
        team.color = body.color
    window_changed = (
        body.forecast_sprints is not None and body.forecast_sprints != team.forecast_sprints
    )
    if body.forecast_sprints is not None:
        team.forecast_sprints = body.forecast_sprints
    team.modified_at = datetime.now(timezone.utc)

    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise _name_taken(body.name or team.name)
    await db.refresh(team)

    await broadcaster.broadcast(team_channel(team_id), "team:updated", {"system_id": team_id})
    if shown_changed:
        # Each board of a project the team serves names and colours its lines.
        served = await db.execute(
            select(TeamProject.project_id).where(TeamProject.team_id == team_id)
        )
        for project_id in served.scalars().all():
            await broadcaster.broadcast(project_id, "ownership:updated", {})
    if window_changed:
        # Every forecast figure moves with the window; an open Achievement view refetches.
        await broadcaster.broadcast(
            team_channel(team_id), ACHIEVEMENT_CHANGED, {"team_id": team_id}
        )
    set_etag(response, team.modified_at)
    return await _one_response(db, team)


@router.delete("/{team_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_team(
    team_id: str,
    if_match: IfMatch,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(require_editor_or_above)],
) -> None:
    team = await _get_or_404(db, team_id)
    check_if_match(if_match, team.modified_at, await _one_response(db, team))

    # Blocked while the team serves anything, so nobody loses a capacity model by
    # accident — unassigning is the explicit step (§10). The names come back with
    # the error because "unassign every project first" is useless without them.
    assigned = await db.execute(
        select(TeamProject.project_id, Project.name)
        .join(Project, Project.system_id == TeamProject.project_id)
        .where(TeamProject.team_id == team_id)
        .order_by(Project.name.asc())
    )
    projects = [{"system_id": pid, "name": name} for pid, name in assigned.all()]
    if projects:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "error": "TEAM_HAS_PROJECTS",
                "message": "Unassign this team's projects before deleting it.",
                "projects": projects,
            },
        )

    await forget_team(db, team_id)
    await db.delete(team)
    await db.commit()
    await broadcaster.broadcast(team_channel(team_id), "team:deleted", {"system_id": team_id})


async def _unique_team_name(db: AsyncSession, base_name: str) -> str:
    name = base_name
    suffix = 1
    while True:
        result = await db.execute(select(Team).where(func.lower(Team.name) == name.lower()))
        if not result.scalar_one_or_none():
            return name
        name = f"{base_name} (imported)" if suffix == 1 else f"{base_name} (imported {suffix})"
        suffix += 1


#: 1.0 has no holiday calendars and imports as it always did, permanently;
#: 1.1 carries them (public-holidays.md §8.2).
SUPPORTED_IMPORT_VERSIONS = ("1.0", "1.1")


def _validate_team_import_payload(payload: object) -> dict[str, Any]:
    if not isinstance(payload, dict) or "version" not in payload or "team" not in payload:
        raise HTTPException(
            status_code=422,
            detail={"error": "INVALID_FORMAT", "message": "Missing required top-level fields: version, team"},
        )
    if payload["version"] not in SUPPORTED_IMPORT_VERSIONS:
        raise HTTPException(
            status_code=422,
            detail={"error": "UNSUPPORTED_VERSION", "message": f"Unsupported export version: {payload['version']}"},
        )
    team_data = payload["team"]
    if not isinstance(team_data, dict) or "name" not in team_data:
        raise HTTPException(
            status_code=422,
            detail={"error": "INVALID_FORMAT", "message": "Field 'team' must be an object with a 'name'"},
        )
    return team_data


def _imported_forecast_sprints(team_data: dict[str, Any]) -> int:
    """The file's forecast window, or the default when absent or out of range.

    Exports made before the setting existed carry none; a value outside 1–12 is
    not worth refusing a whole team over.
    """
    value = team_data.get("forecast_sprints")
    if isinstance(value, int) and not isinstance(value, bool):
        if MIN_FORECAST_SPRINTS <= value <= MAX_FORECAST_SPRINTS:
            return value
    return DEFAULT_FORECAST_SPRINTS


def _check_import_limits(team_data: dict[str, Any]) -> None:
    members = team_data.get("members", [])
    if len(members) > MAX_MEMBERS_PER_TEAM:
        raise HTTPException(
            status_code=422,
            detail={
                "error": "IMPORT_LIMIT_EXCEEDED",
                "message": f"A team holds at most {MAX_MEMBERS_PER_TEAM} members.",
            },
        )
    for member in members:
        versions = member.get("pattern_versions", [])
        if len(versions) > MAX_PATTERN_VERSIONS_PER_MEMBER:
            raise HTTPException(
                status_code=422,
                detail={
                    "error": "IMPORT_LIMIT_EXCEEDED",
                    "message": f"A member holds at most {MAX_PATTERN_VERSIONS_PER_MEMBER} pattern versions.",
                },
            )

    absences_per_member: dict[str, int] = {}
    for absence in team_data.get("absences", []):
        member_id = absence.get("member_id")
        absences_per_member[member_id] = absences_per_member.get(member_id, 0) + 1
    if any(count > MAX_ABSENCES_PER_MEMBER for count in absences_per_member.values()):
        raise HTTPException(
            status_code=422,
            detail={
                "error": "IMPORT_LIMIT_EXCEEDED",
                "message": f"A member holds at most {MAX_ABSENCES_PER_MEMBER} absences.",
            },
        )

    if len(team_data.get("meetings", [])) > MAX_MEETINGS_PER_TEAM:
        raise HTTPException(
            status_code=422,
            detail={
                "error": "IMPORT_LIMIT_EXCEEDED",
                "message": f"A team holds at most {MAX_MEETINGS_PER_TEAM} meetings.",
            },
        )


def _opt_date(value: str | None) -> date | None:
    return date.fromisoformat(value) if value else None


def _remapped_member_id(member_id_map: dict[str, str], old_id: str | None) -> str:
    member_id = member_id_map.get(old_id) if old_id else None
    if member_id is None:
        raise HTTPException(
            status_code=422,
            detail={"error": "DANGLING_REFERENCE", "message": f"Unknown member reference: {old_id!r}"},
        )
    return member_id


def _add_members(
    db: AsyncSession, team_data: dict[str, Any], new_team_id: str, member_id_map: dict[str, str]
) -> None:
    for order_index, member in enumerate(team_data.get("members", [])):
        new_member_id = member_id_map[member["system_id"]]
        db.add(TeamMember(
            system_id=new_member_id,
            team_id=new_team_id,
            name=member["name"],
            role=member.get("role"),
            organisation=member.get("organisation"),
            active_from=_opt_date(member.get("active_from")),
            active_to=_opt_date(member.get("active_to")),
            counts_towards_capacity=member.get("counts_towards_capacity", True),
            order_index=member.get("order_index", order_index),
        ))
        for version in member.get("pattern_versions", []):
            db.add(MemberPatternVersion(
                system_id=str(uuid4()),
                member_id=new_member_id,
                effective_from=date.fromisoformat(version["effective_from"]),
                hours_per_day=version.get("hours_per_day", 8.0),
                focus=version.get("focus", 1.0),
                note=version.get("note"),
                **{field: version.get(field, True) for field in (
                    "mon_am", "mon_pm", "tue_am", "tue_pm", "wed_am", "wed_pm",
                    "thu_am", "thu_pm", "fri_am", "fri_pm",
                )},
                **{field: version.get(field, False) for field in ("sat_am", "sat_pm", "sun_am", "sun_pm")},
            ))


def _add_absences(
    db: AsyncSession, team_data: dict[str, Any], new_team_id: str, member_id_map: dict[str, str]
) -> None:
    seen_uids: set[tuple[str, str]] = set()
    for absence in team_data.get("absences", []):
        member_id = _remapped_member_id(member_id_map, absence.get("member_id"))
        # The import key is unique per member. A hand-edited file repeating one
        # keeps it on the first row only, and the rest become hand-entered.
        source_uid = absence.get("source_uid") or None
        if source_uid is not None:
            if (member_id, source_uid) in seen_uids:
                source_uid = None
            else:
                seen_uids.add((member_id, source_uid))
        db.add(Absence(
            system_id=str(uuid4()),
            team_id=new_team_id,
            member_id=member_id,
            label=absence.get("label"),
            kind=absence["kind"],
            start_date=date.fromisoformat(absence["start_date"]),
            end_date=_opt_date(absence.get("end_date")),
            start_half=absence.get("start_half"),
            end_half=absence.get("end_half"),
            weekday=absence.get("weekday"),
            halves=absence.get("halves"),
            interval_weeks=absence.get("interval_weeks"),
            source_uid=source_uid,
        ))


def _add_meetings(
    db: AsyncSession, team_data: dict[str, Any], new_team_id: str, member_id_map: dict[str, str]
) -> None:
    for order_index, meeting in enumerate(team_data.get("meetings", [])):
        new_meeting_id = str(uuid4())
        db.add(Meeting(
            system_id=new_meeting_id,
            team_id=new_team_id,
            title=meeting["title"],
            kind=meeting["kind"],
            start_date=date.fromisoformat(meeting["start_date"]),
            end_date=_opt_date(meeting.get("end_date")),
            weekday=meeting.get("weekday"),
            interval_weeks=meeting.get("interval_weeks"),
            # Absent from exports written before ADR 0013 — read as the
            # week-only rule those meetings were.
            sprint_day=meeting.get("sprint_day"),
            sprint_offset=meeting.get("sprint_offset"),
            skip_sprint_days=meeting.get("skip_sprint_days") or "none",
            half=meeting["half"],
            duration_minutes=meeting["duration_minutes"],
            order_index=meeting.get("order_index", order_index),
        ))
        for attendee_id in meeting.get("attendee_member_ids", []):
            db.add(MeetingAttendee(
                meeting_id=new_meeting_id,
                member_id=_remapped_member_id(member_id_map, attendee_id),
            ))


@router.post(
    "/import",
    status_code=status.HTTP_201_CREATED,
    responses={422: {"description": "Invalid or malformed import payload"}},
)
async def import_team(
    file: UploadFile,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(require_editor_or_above)],
    create_missing_calendars: Annotated[
        bool,
        Query(description="Create holiday calendars the file names that don't exist here"),
    ] = False,
) -> TeamImportResponse:
    raw = await file.read(_IMPORT_MAX_BYTES + 1)
    if len(raw) > _IMPORT_MAX_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail={"error": "FILE_TOO_LARGE", "message": "Import file must be ≤ 10 MB"},
        )
    try:
        payload = json.loads(raw)
    except (json.JSONDecodeError, UnicodeDecodeError) as exc:
        raise HTTPException(status_code=422, detail={"error": "INVALID_JSON", "message": str(exc)})

    team_data = _validate_team_import_payload(payload)
    _check_import_limits(team_data)
    # Decided before anything is written, so a refusal leaves no half-imported team.
    holiday_plan = await plan_holiday_import(
        db, team_data, create_missing_calendars=create_missing_calendars
    )

    existing = await db.scalar(select(func.count(Team.system_id)))
    if (existing or 0) >= MAX_TEAMS:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "error": "TEAM_LIMIT_REACHED",
                "message": f"An instance holds at most {MAX_TEAMS} teams.",
            },
        )

    resolved_name = await _unique_team_name(db, team_data["name"])
    new_team_id = str(uuid4())
    member_id_map = {m["system_id"]: str(uuid4()) for m in team_data.get("members", [])}

    team = Team(
        system_id=new_team_id,
        name=resolved_name,
        description=team_data.get("description"),
        normal_day_hours=team_data.get("normal_day_hours", 8.0),
        forecast_sprints=_imported_forecast_sprints(team_data),
        color=await resolve_team_color(db, team_data.get("color")),
    )
    db.add(team)
    _add_members(db, team_data, new_team_id, member_id_map)
    _add_absences(db, team_data, new_team_id, member_id_map)
    _add_meetings(db, team_data, new_team_id, member_id_map)
    await db.flush()
    notes = await apply_holiday_import(db, holiday_plan, new_team_id, member_id_map)

    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"error": "TEAM_NAME_TAKEN", "message": f"A team named '{resolved_name}' already exists"},
        )
    await db.refresh(team)
    # No SSE broadcast: brand-new team has no subscribers yet.
    imported = await _one_response(db, team)
    return TeamImportResponse(**imported.model_dump(), import_notes=notes)


@router.get("/{team_id}/export")
async def export_team(
    team_id: str,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(require_editor_or_above)],
) -> Response:
    team = await _get_or_404(db, team_id)

    payload = await serialize_team(db, team)

    date_str = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    safe_name = team.name.replace(" ", "_").replace("/", "-")
    filename = f"{safe_name}_{date_str}.json"

    return JSONResponse(
        content=payload,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
