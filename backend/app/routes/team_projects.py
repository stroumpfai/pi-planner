"""Which projects a team serves, for which period, with how much of the team.

Assignment is a join and little else: **a project is served by at most one
team, a team serves many** (spec/teams.md §6.1). The one-team rule is a unique
index on ``project_id``, so a second team assigning the same project is refused
rather than resolved.

**An assignment runs for a period, and its allocation is a dated history**
(ADR 0020). The period is ``active_from`` – ``active_to``; outside it the team
does not feed the project. How much of the team the project gets is a list of
allocation versions under the dated-version rules of ADR 0019. Every change to
either is planned first (``services/allocation_changes``), previewed on the same
plan, and stored from it — so what the preview shows is what the write does.

Three rules here read as omissions and are not:

**Shares over 100% are allowed.** A team's shares may sum past 100 and nothing
here blocks it. Teams really are overcommitted, and a planner that refuses to
represent the situation it exists to reveal is worse than one that colours it
amber (§6.3). The warning is per member, today and ahead of time, and reads
``member_loads`` / ``upcoming_overloads`` on the team.

**Removing an assignment writes nothing to the project.** Every sprint's
Available stays exactly as it stands, at whatever was last pushed, and the
project is back to manual because the row carrying ``available_source`` is gone.
The whole allocation history goes with it, permanently (§6.1).

**No ``require_edit_lock``.** These paths carry a ``project_id``, but they write
**team** data, not project data — nothing here touches a sprint. The push that
does is project-scoped and locked.
"""

from datetime import date, datetime, timezone
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_session
from app.middleware.deps import get_current_user, require_editor_or_above
from app.models.project import Project
from app.models.team import Team, TeamMember, TeamProject, TeamProjectAllocation
from app.models.user import User
from app.schemas import (
    MAX_PROJECTS_PER_TEAM,
    AllocationChange,
    AllocationChangeAdd,
    AllocationChangeContinue,
    AllocationChangeDelete,
    AllocationChangeEdit,
    AllocationChangePeriod,
    AllocationChangePreview,
    AllocationVersionCreate,
    AllocationVersionResponse,
    AllocationVersionUpdate,
    AssignmentPeriod,
    EndAndContinue,
    TeamCapacityResponse,
    TeamProjectCreate,
    TeamProjectResponse,
    TeamProjectUpdate,
)
from app.services.allocation_changes import (
    NEW,
    Plan,
    allocation_of,
    plan_assign,
    plan_change,
    version_on,
)
from app.services.allocation_preview import preview_change
from app.services.allocation_timeline import SINCE_EVER, Assignment, clamp, same_allocation
from app.services.assignment_scope import (
    allocation_from_row,
    check_scope,
    member_shares_response,
    store_assignment,
)
from app.services.clock import utc_today
from app.services.concurrency import (
    IfMatch,
    OptionalIfMatch,
    check_if_match,
    etag_for,
    require_if_match_present,
    set_etag,
)
from app.services.dated_versions import VersionRuleError, same_as_previous
from app.services.events import broadcaster, team_channel
from app.services.sprint_alignment import conflicts_for_project
from app.services.team_calendar import load_assignments, served_from
from app.services.team_capacity_report import build_report

router = APIRouter(prefix="/api/v1/teams/{team_id}", tags=["team-projects"])

AsOf = Annotated[
    date | None,
    Query(description="The date the allocation fields describe; today when omitted"),
]


async def _team_or_404(db: AsyncSession, team_id: str) -> Team:
    team = await db.get(Team, team_id)
    if not team:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Team not found")
    return team


async def _member_order(db: AsyncSession, team_id: str) -> list[str]:
    return list(
        (
            await db.execute(
                select(TeamMember.system_id)
                .where(TeamMember.team_id == team_id)
                .order_by(TeamMember.order_index.asc(), TeamMember.created_at.asc())
            )
        ).scalars().all()
    )


def _response(
    row: TeamProject,
    project: Project,
    assignment: Assignment,
    as_of: date,
    member_order: list[str],
) -> TeamProjectResponse:
    """One assignment, joined to the project it names, with its allocation on *as_of*.

    Built field by field rather than validated from the row: ``project_name`` and
    ``effort_unit`` live on the project, and the allocation on a version. Scoped
    members come back in the team's display order, so the list reads the way the
    Members view does.
    """
    on = clamp(assignment, as_of)
    current = assignment.allocation_on(on)
    return TeamProjectResponse(
        system_id=row.system_id,
        team_id=row.team_id,
        project_id=row.project_id,
        project_name=project.name,
        effort_unit=project.effort_unit,
        active_from=assignment.active_from,
        active_to=assignment.active_to,
        as_of=on,
        allocation_id=current.system_id,
        allocation_from=current.effective_from,
        allocation_count=len(assignment.allocations),
        share_pct=current.share_pct,
        share_days=current.share_days,
        remaining=current.remaining,
        available_source=row.available_source,
        units_per_pd=row.units_per_pd,
        all_members=current.all_members or current.remaining,
        member_ids=[m for m in member_order if not current.all_members and m in current.member_ids],
        member_shares=member_shares_response(current.scope, member_order),
        note=current.note,
        created_at=row.created_at,
        modified_at=row.modified_at,
        etag=etag_for(row.modified_at),
    )


async def _all_responses(
    db: AsyncSession, team_id: str, as_of: date | None = None
) -> list[TeamProjectResponse]:
    rows = await load_assignments(db, team_id)
    member_order = await _member_order(db, team_id)
    on = as_of or utc_today()
    return [
        _response(row, project, served.assignment, on, member_order)
        for (row, project), served in zip(rows, served_from(rows))
    ]


async def _one_response(
    db: AsyncSession, team_id: str, project_id: str, as_of: date | None = None
) -> TeamProjectResponse:
    for response in await _all_responses(db, team_id, as_of):
        if response.project_id == project_id:
            return response
    raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Assignment not found")


async def _assignment_or_404(db: AsyncSession, team_id: str, project_id: str) -> TeamProject:
    assignment = await db.scalar(
        select(TeamProject).where(
            TeamProject.team_id == team_id, TeamProject.project_id == project_id
        )
    )
    if not assignment:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="This team does not serve that project"
        )
    return assignment


def _rule_conflict(exc: VersionRuleError) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail={"error": exc.code, "message": exc.message, **exc.details},
    )


def _version_not_found() -> HTTPException:
    return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Allocation version not found")


async def _check_members(db: AsyncSession, team_id: str, change: object) -> None:
    """Refuse members who are not on the team, for any change that names some."""
    all_members = getattr(change, "all_members", None)
    member_ids = getattr(change, "member_ids", None)
    member_shares = getattr(change, "member_shares", None)
    if all_members is None and member_ids is None and member_shares is None:
        return
    await check_scope(
        db, team_id,
        all_members if all_members is not None else member_ids is None,
        member_ids or [],
        member_shares or [],
    )


async def _check_alignment(
    db: AsyncSession, after: list[Assignment], project_id: str, project_name: str
) -> None:
    """§6.8 over the periods as they would be: only sprints inside them must align.

    Existing misalignment is reported as a blocking list to fix, and is never
    rewritten automatically — moving somebody's sprint dates to satisfy a rule
    they have just met for the first time is the worst way to introduce it.
    """
    siblings = [a.project_id for a in after if a.project_id != project_id]
    periods = {a.project_id: (a.active_from, a.active_to) for a in after}
    conflicts = await conflicts_for_project(db, project_id, sibling_ids=siblings, periods=periods)
    if conflicts:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "error": "SPRINT_DATES_MISALIGNED",
                "message": (
                    f"'{project_name}' cannot be served then: its sprint dates do not match "
                    f"the projects served at the same time. {conflicts[0].message()}"
                ),
                "conflicts": [conflict.as_dict() for conflict in conflicts],
            },
        )


async def _check_assignable(db: AsyncSession, team_id: str, project_id: str) -> Project:
    """The project, when this team may take it on: it exists, no team serves it, room is left."""
    project = await db.get(Project, project_id)
    if not project:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")
    existing = await db.scalar(select(TeamProject).where(TeamProject.project_id == project_id))
    if existing is not None:
        # Naming the holder matters: "already assigned" without it leaves the user
        # hunting through every team for the one that has it.
        holder = await db.get(Team, existing.team_id)
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "error": "PROJECT_ALREADY_ASSIGNED",
                "message": (
                    f"'{project.name}' is already served by "
                    f"'{holder.name if holder else 'another team'}'. A project has at most "
                    "one team — remove it there first."
                ),
                "team_id": existing.team_id,
            },
        )
    count = await db.scalar(
        select(func.count(TeamProject.system_id)).where(TeamProject.team_id == team_id)
    )
    if (count or 0) >= MAX_PROJECTS_PER_TEAM:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "error": "PROJECT_LIMIT_REACHED",
                "message": f"A team serves at most {MAX_PROJECTS_PER_TEAM} projects.",
            },
        )
    return project


async def _plan(
    db: AsyncSession, team_id: str, project_id: str, change: AllocationChange
) -> tuple[Plan, list[tuple[TeamProject, Project]], Project | None]:
    """Check *change* the way both its preview and its write do, and plan it."""
    rows = await load_assignments(db, team_id)
    if not any(row.project_id == project_id for row, _ in rows):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="This team does not serve that project"
        )
    await _check_members(db, team_id, change)
    created: Project | None = None
    if isinstance(change, AllocationChangeContinue):
        created = await _check_assignable(db, team_id, change.project_id)
    names = {project.system_id: project.name for _, project in rows}
    if created is not None:
        names[created.system_id] = created.name
    try:
        plan = plan_change(
            [s.assignment for s in served_from(rows)], project_id, change, names
        )
    except VersionRuleError as exc:
        raise _rule_conflict(exc) from exc
    except LookupError as exc:
        raise _version_not_found() from exc
    if isinstance(change, AllocationChangePeriod):
        await _check_alignment(db, plan.after, project_id, names[project_id])
    if created is not None:
        await _check_alignment(db, plan.after, created.system_id, created.name)
    return plan, rows, created


async def _store(
    db: AsyncSession, team_id: str, plan: Plan, rows: list[tuple[TeamProject, Project]]
) -> None:
    """Store a plan: every assignment it changes, and the one it creates."""
    now = datetime.now(timezone.utc)
    by_id = {row.system_id: row for row, _ in rows}
    for planned in plan.after:
        if planned.system_id == NEW:
            assert plan.created is not None
            row = TeamProject(
                team_id=team_id,
                project_id=planned.project_id,
                available_source=plan.created.available_source,
                units_per_pd=plan.created.units_per_pd,
                allocations=[],
            )
            db.add(row)
            await store_assignment(db, row, planned, now)
        else:
            await store_assignment(db, by_id[planned.system_id], planned, now)
    try:
        await db.commit()
    except IntegrityError as exc:
        # A unique index, in case a concurrent write raced past the checks.
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "error": "CONCURRENT_CHANGE",
                "message": "Someone changed this team's projects at the same time. Reload and retry.",
            },
        ) from exc


def _version_response(
    row: TeamProjectAllocation, member_order: list[str], same: bool = False
) -> AllocationVersionResponse:
    allocation = allocation_from_row(row)
    return AllocationVersionResponse(
        system_id=row.system_id,
        team_project_id=row.team_project_id,
        effective_from=row.effective_from,
        share_pct=row.share_pct,
        share_days=row.share_days,
        remaining=row.share_remaining,
        all_members=row.all_members or row.share_remaining,
        member_ids=[
            m for m in member_order if not allocation.all_members and m in allocation.member_ids
        ],
        member_shares=member_shares_response(allocation.scope, member_order),
        note=row.note,
        same_as_previous=same,
        created_at=row.created_at,
        modified_at=row.modified_at,
        etag=etag_for(row.modified_at),
    )


async def _versions(
    db: AsyncSession, team_id: str, project_id: str
) -> tuple[TeamProject, list[TeamProjectAllocation]]:
    for row, _ in await load_assignments(db, team_id):
        if row.project_id == project_id:
            return row, sorted(row.allocations, key=lambda a: a.effective_from)
    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND, detail="This team does not serve that project"
    )


async def _version_or_404(
    db: AsyncSession, team_id: str, project_id: str, version_id: str
) -> TeamProjectAllocation:
    _, versions = await _versions(db, team_id, project_id)
    found = next((v for v in versions if v.system_id == version_id), None)
    if found is None:
        raise _version_not_found()
    return found


async def _changed(team_id: str, project_ids: list[str]) -> None:
    for project_id in project_ids:
        await broadcaster.broadcast(
            team_channel(team_id), "team:project:updated", {"project_id": project_id}
        )


# ── assignments ──────────────────────────────────────────────────────────────


@router.get("/projects")
async def list_team_projects(
    team_id: str,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(get_current_user)],
    as_of: AsOf = None,
) -> list[TeamProjectResponse]:
    """The projects this team serves, in the order of their periods.

    Each with the allocation in force on ``as_of`` — today when omitted — or,
    for a project not served that day, the nearest one inside its period.
    """
    await _team_or_404(db, team_id)
    return await _all_responses(db, team_id, as_of)


@router.post("/projects", status_code=status.HTTP_201_CREATED)
async def assign_project(
    team_id: str,
    body: TeamProjectCreate,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(require_editor_or_above)],
) -> TeamProjectResponse:
    """Serve a project from ``active_from`` to ``active_to``, with a first allocation.

    The first version starts on ``active_from``, or on ``SINCE_EVER`` for a
    period without a start (ADR 0020).
    """
    await _team_or_404(db, team_id)
    project = await _check_assignable(db, team_id, body.project_id)
    await check_scope(db, team_id, body.all_members, body.member_ids, body.member_shares)

    rows = await load_assignments(db, team_id)
    names = {p.system_id: p.name for _, p in rows} | {project.system_id: project.name}
    first = allocation_of(
        body.active_from or SINCE_EVER,
        share_pct=body.share_pct, share_days=body.share_days,
        all_members=body.all_members, member_ids=body.member_ids,
        member_shares=body.member_shares, remaining=body.remaining, note=body.note,
    )
    planned = Assignment(
        system_id=NEW, project_id=body.project_id,
        active_from=body.active_from, active_to=body.active_to, allocations=(first,),
    )
    try:
        after = plan_assign([s.assignment for s in served_from(rows)], planned, names)
    except VersionRuleError as exc:
        raise _rule_conflict(exc) from exc
    # §6.8: alignment starts the moment a second project is served at the same time.
    await _check_alignment(db, after, project.system_id, project.name)

    row = TeamProject(
        team_id=team_id,
        project_id=body.project_id,
        available_source=body.available_source,
        units_per_pd=body.units_per_pd,
        allocations=[],
    )
    db.add(row)
    await store_assignment(db, row, planned, datetime.now(timezone.utc))
    try:
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "error": "PROJECT_ALREADY_ASSIGNED",
                "message": f"'{project.name}' is already served by a team.",
            },
        ) from exc
    await db.refresh(row)

    await broadcaster.broadcast(
        team_channel(team_id), "team:project:assigned", {"project_id": body.project_id}
    )
    set_etag(response, row.modified_at)
    return await _one_response(db, team_id, body.project_id)


@router.patch("/projects/{project_id}")
async def update_assignment(
    team_id: str,
    project_id: str,
    body: TeamProjectUpdate,
    if_match: IfMatch,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(require_editor_or_above)],
) -> TeamProjectResponse:
    """Change the Available source, and the allocation version in force on ``as_of``.

    The allocation fields edit that version in place — the Edit dialog's
    "correct what holds then". Starting a new version from a date is the
    allocation history's ``POST``.
    """
    await _team_or_404(db, team_id)
    row = await _assignment_or_404(db, team_id, project_id)
    check_if_match(if_match, row.modified_at, await _one_response(db, team_id, project_id, body.as_of))

    fields = body.model_dump(
        exclude_unset=True, exclude={"as_of", "available_source", "units_per_pd"}
    )
    if fields:
        rows = await load_assignments(db, team_id)
        mine = next(
            s.assignment for s in served_from(rows) if s.project.system_id == project_id
        )
        edit = AllocationChangeEdit(
            action="edit",
            version_id=version_on(mine, body.as_of or utc_today()).system_id,
            **fields,
        )
        plan, rows, _created = await _plan(db, team_id, project_id, edit)
        await _store(db, team_id, plan, rows)
    if body.available_source is not None:
        row.available_source = body.available_source
    if body.units_per_pd is not None:
        row.units_per_pd = body.units_per_pd
    row.modified_at = datetime.now(timezone.utc)
    await db.commit()
    await db.refresh(row)

    await _changed(team_id, [project_id])
    set_etag(response, row.modified_at)
    return await _one_response(db, team_id, project_id, body.as_of)


@router.delete("/projects/{project_id}", status_code=status.HTTP_204_NO_CONTENT)
async def unassign_project(
    team_id: str,
    project_id: str,
    if_match: IfMatch,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(require_editor_or_above)],
) -> None:
    """Remove the assignment and its whole history, permanently.

    **Nothing is written to the project** (§6.1): its sprints keep the Available
    last pushed, and it is back to a hand-typed budget.
    """
    await _team_or_404(db, team_id)
    assignment = await _assignment_or_404(db, team_id, project_id)
    check_if_match(
        if_match, assignment.modified_at, await _one_response(db, team_id, project_id)
    )

    # The history goes with it through the ORM cascade: every version and its
    # member rows, permanently (ADR 0020).
    await db.delete(assignment)
    await db.commit()

    await broadcaster.broadcast(
        team_channel(team_id), "team:project:unassigned", {"project_id": project_id}
    )


@router.put("/projects/{project_id}/period")
async def change_period(
    team_id: str,
    project_id: str,
    body: AssignmentPeriod,
    if_match: IfMatch,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(require_editor_or_above)],
) -> TeamProjectResponse:
    """Set the days the team serves the project.

    A version starting after the new end would never apply and is deleted; so is
    one superseded before the new start, and the version in force on the new
    start is moved onto it. The preview lists them first (ADR 0020).
    """
    await _team_or_404(db, team_id)
    row = await _assignment_or_404(db, team_id, project_id)
    check_if_match(if_match, row.modified_at, await _one_response(db, team_id, project_id))
    change = AllocationChangePeriod(
        action="period", active_from=body.active_from, active_to=body.active_to
    )
    plan, rows, _created = await _plan(db, team_id, project_id, change)
    await _store(db, team_id, plan, rows)
    await db.refresh(row)
    await _changed(team_id, [project_id])
    set_etag(response, row.modified_at)
    return await _one_response(db, team_id, project_id)


@router.post("/projects/{project_id}/end-and-continue", status_code=status.HTTP_201_CREATED)
async def end_and_continue(
    team_id: str,
    project_id: str,
    body: EndAndContinue,
    if_match: IfMatch,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(require_editor_or_above)],
) -> list[TeamProjectResponse]:
    """End this project on ``ends_on`` and serve ``project_id`` from ``starts_on``.

    One step for a handover between projects: the ending project's period is cut
    (versions after the end deleted, as a period change does), and the next one
    is assigned with the allocation given. Returns both assignments.
    """
    await _team_or_404(db, team_id)
    row = await _assignment_or_404(db, team_id, project_id)
    check_if_match(if_match, row.modified_at, await _one_response(db, team_id, project_id))
    change = AllocationChangeContinue(action="continue", **body.model_dump())
    plan, rows, _created = await _plan(db, team_id, project_id, change)
    await _store(db, team_id, plan, rows)
    await broadcaster.broadcast(
        team_channel(team_id), "team:project:assigned", {"project_id": body.project_id}
    )
    await _changed(team_id, [project_id])
    return [
        await _one_response(db, team_id, project_id),
        await _one_response(db, team_id, body.project_id),
    ]


# ── the allocation history ───────────────────────────────────────────────────


@router.get("/projects/{project_id}/allocations")
async def list_allocation_versions(
    team_id: str,
    project_id: str,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(get_current_user)],
) -> list[AllocationVersionResponse]:
    """The project's allocation versions, oldest first, each marked if it repeats the one before."""
    await _team_or_404(db, team_id)
    _row, versions = await _versions(db, team_id, project_id)
    member_order = await _member_order(db, team_id)
    repeats = same_as_previous(
        [allocation_from_row(v) for v in versions], same_allocation
    )
    return [
        _version_response(version, member_order, same)
        for version, same in zip(versions, repeats)
    ]


@router.post("/projects/{project_id}/allocations/preview")
async def preview_allocation_change(
    team_id: str,
    project_id: str,
    body: AllocationChange,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(get_current_user)],
) -> AllocationChangePreview:
    """What a change to the allocation history or the period would do — nothing is written.

    The days it touches, the versions it would delete, and every project whose
    figure moves in a sprint of the team calendar, before and after (ADR 0020).
    Refuses with the same errors as the write itself, so a change that previews
    cleanly is one the write accepts. Any signed-in user may preview.
    """
    team = await _team_or_404(db, team_id)
    _plan_result, rows, created = await _plan(db, team_id, project_id, body)
    try:
        return await preview_change(db, team, served_from(rows), project_id, body, created)
    except VersionRuleError as exc:  # pragma: no cover - _plan refused it already
        raise _rule_conflict(exc) from exc


@router.post("/projects/{project_id}/allocations", status_code=status.HTTP_201_CREATED)
async def create_allocation_version(
    team_id: str,
    project_id: str,
    body: AllocationVersionCreate,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_session)],
    if_match: OptionalIfMatch,
    _: Annotated[User, Depends(require_editor_or_above)],
) -> AllocationVersionResponse:
    """Add a version from a date, or replace the one already starting on it.

    Posting onto a taken date **edits** that version — one date, one version —
    and so carries the same ``If-Match`` contract as a ``PATCH`` of it.
    """
    await _team_or_404(db, team_id)
    row, versions = await _versions(db, team_id, project_id)
    existing = next((v for v in versions if v.effective_from == body.effective_from), None)
    member_order = await _member_order(db, team_id)
    if existing is not None:
        check_if_match(
            require_if_match_present(
                if_match,
                f"An allocation version already starts on {body.effective_from}. Posting onto "
                "it replaces it, so this write must carry the If-Match header from that "
                "version's last read.",
            ),
            existing.modified_at,
            _version_response(existing, member_order),
        )
    change = AllocationChangeAdd(action="add", **body.model_dump())
    plan, rows, _created = await _plan(db, team_id, project_id, change)
    await _store(db, team_id, plan, rows)
    _row, versions = await _versions(db, team_id, project_id)
    stored = next(v for v in versions if v.effective_from == body.effective_from)
    await _changed(team_id, [project_id])
    set_etag(response, stored.modified_at)
    return _version_response(stored, member_order)


@router.patch("/projects/{project_id}/allocations/{version_id}")
async def update_allocation_version(
    team_id: str,
    project_id: str,
    version_id: str,
    body: AllocationVersionUpdate,
    if_match: IfMatch,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(require_editor_or_above)],
) -> AllocationVersionResponse:
    """Change a version's start date, its values, or both."""
    await _team_or_404(db, team_id)
    version = await _version_or_404(db, team_id, project_id, version_id)
    member_order = await _member_order(db, team_id)
    check_if_match(if_match, version.modified_at, _version_response(version, member_order))
    change = AllocationChangeEdit(
        action="edit", version_id=version_id, **body.model_dump(exclude_unset=True)
    )
    plan, rows, _created = await _plan(db, team_id, project_id, change)
    await _store(db, team_id, plan, rows)
    stored = await _version_or_404(db, team_id, project_id, version_id)
    await _changed(team_id, [project_id])
    set_etag(response, stored.modified_at)
    return _version_response(stored, member_order)


@router.delete(
    "/projects/{project_id}/allocations/{version_id}", status_code=status.HTTP_204_NO_CONTENT
)
async def delete_allocation_version(
    team_id: str,
    project_id: str,
    version_id: str,
    if_match: IfMatch,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(require_editor_or_above)],
) -> None:
    """Delete a version; its days go back to the one before it. The earliest stays."""
    await _team_or_404(db, team_id)
    version = await _version_or_404(db, team_id, project_id, version_id)
    member_order = await _member_order(db, team_id)
    check_if_match(if_match, version.modified_at, _version_response(version, member_order))
    change = AllocationChangeDelete(action="delete", version_id=version_id)
    plan, rows, _created = await _plan(db, team_id, project_id, change)
    await _store(db, team_id, plan, rows)
    await _changed(team_id, [project_id])


# ── capacity ─────────────────────────────────────────────────────────────────


@router.get("/capacity")
async def get_team_capacity(
    team_id: str,
    db: Annotated[AsyncSession, Depends(get_session)],
    _: Annotated[User, Depends(get_current_user)],
    window_from: Annotated[
        date | None,
        Query(alias="from", description="Only sprints ending on or after this date"),
    ] = None,
    window_to: Annotated[
        date | None,
        Query(alias="to", description="Only sprints starting on or before this date"),
    ] = None,
) -> TeamCapacityResponse:
    """Capacity per member, per sprint, over the team calendar.

    A read, and only a read: nothing here writes a sprint. The number reaches a
    project through an explicit push (§6.7), which is why this endpoint is
    available to anyone who can see the team.
    """
    team = await _team_or_404(db, team_id)
    return await build_report(db, team, window_from=window_from, window_to=window_to)

