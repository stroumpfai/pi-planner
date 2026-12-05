"""Loading the rows the capacity maths needs, and assembling what a view reads.

The split is deliberate and load-bearing: `team_capacity.py` is pure arithmetic
over plain data with no session in sight, and everything that touches the
database lives here. That is what lets the formula be tested against a
hand-computed fixture without fixtures, and what will let step 7's push reuse the
identical numbers rather than a second implementation of them.

**The sprint calendar is the team's** — the sprints of the projects served at
each date (``team_calendar``, ADR 0020). A team with no project has no
calendar, and the report says so with an empty column list rather than
inventing months (§7.0.1).

**A project's figure in a sprint is summed piece by piece.** The sprint is cut
wherever an allocation version starts or a period begins or ends, and each piece
uses the allocations in force then (``allocation_timeline.project_window``).
"""

from collections.abc import Mapping, Sequence
from dataclasses import replace
from datetime import date

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.team import Team, TeamMember
from app.schemas.team import Coverage
from app.schemas.team_capacity import (
    CapacityBreakdown,
    CapacitySprint,
    MemberCapacityRow,
    ProjectCapacityRow,
    ShareShown,
    TeamCapacityResponse,
)
from app.services.absences import build_lookup, load_absences
from app.services.allocation_timeline import Assignment, allocations_between, clamp, project_window
from app.services.assignment_scope import member_shares_response
from app.services.clock import utc_today
from app.services.holidays import holiday_lookup
from app.services.meetings import build_lookup as build_meeting_lookup
from app.services.meetings import load_meetings, load_sprint_calendar
from app.services.team_calendar import (
    Served,
    load_assignments,
    load_calendar,
    load_served,
    unserved_spans,
)
from app.services.team_capacity import (
    AbsenceLookup,
    MeetingLookup,
    Member,
    MemberCapacity,
    PatternVersion,
    compute_member_capacity,
    no_absences,
    no_meetings,
    pattern_version_from_row,
    round_half_up,
)

__all__ = ["CapacityCache", "build_report", "load_assignments", "load_members", "team_lookups"]

async def load_members(db: AsyncSession, team_id: str) -> list[tuple[TeamMember, Member]]:
    """The team's members as rows *and* as the maths sees them, in display order.

    Both are returned because the report needs the name from one and the numbers
    from the other, and loading twice to keep the layers apart would cost a query
    to save an import.
    """
    result = await db.execute(
        select(TeamMember)
        .where(TeamMember.team_id == team_id)
        .options(selectinload(TeamMember.pattern_versions))
        .order_by(TeamMember.order_index.asc(), TeamMember.created_at.asc())
    )
    members = list(result.scalars().all())
    return [
        (
            row,
            Member(
                member_id=row.system_id,
                versions=tuple(
                    pattern_version_from_row(version)
                    for version in sorted(row.pattern_versions, key=lambda v: v.effective_from)
                ),
                active_from=row.active_from,
                active_to=row.active_to,
                counts_towards_capacity=row.counts_towards_capacity,
            ),
        )
        for row in members
    ]


def _breakdown(capacity: MemberCapacity) -> CapacityBreakdown:
    return CapacityBreakdown(
        contracted_half_days=capacity.contracted_half_days,
        contracted_hours=capacity.contracted_hours,
        absent_half_days=capacity.absent_half_days,
        holiday_half_days=capacity.holiday_half_days,
        holiday_hours=capacity.holiday_hours,
        hours_after_absences=capacity.hours_after_absences,
        meeting_hours=capacity.meeting_hours,
        hours_after_meetings=capacity.hours_after_meetings,
        net_hours=capacity.net_hours,
        person_days=capacity.person_days,
        present_days=capacity.present_days,
    )


def _totalled(cells: list[CapacityBreakdown]) -> CapacityBreakdown:
    """Team totals: every step summed, so an expanded team cell traces too.

    ``team_PD`` is summed rather than recomputed from ``team_hours``. The two are
    the same number — the divisor is shared (§5.2) — and summing keeps the row
    consistent with the members above it to the last decimal.
    """
    return CapacityBreakdown(
        contracted_half_days=sum(c.contracted_half_days for c in cells),
        contracted_hours=sum(c.contracted_hours for c in cells),
        absent_half_days=sum(c.absent_half_days for c in cells),
        holiday_half_days=sum(c.holiday_half_days for c in cells),
        holiday_hours=sum(c.holiday_hours for c in cells),
        hours_after_absences=sum(c.hours_after_absences for c in cells),
        meeting_hours=sum(c.meeting_hours for c in cells),
        hours_after_meetings=sum(c.hours_after_meetings for c in cells),
        net_hours=sum(c.net_hours for c in cells),
        person_days=sum(c.person_days for c in cells),
        present_days=sum(c.present_days for c in cells),
    )


class CapacityCache:
    """Every member's capacity over a window, computed once per window.

    A sprint cut into pieces asks for each piece; the Capacity view seeds the
    whole sprint from the figures it already computed for its cells, so a sprint
    nothing changes inside costs nothing extra.
    """

    def __init__(
        self,
        members: Sequence[Member],
        normal_day_hours: float,
        absent: AbsenceLookup = no_absences,
        meetings: MeetingLookup = no_meetings,
        holiday: AbsenceLookup = no_absences,
    ) -> None:
        self._members = members
        self._normal_day_hours = normal_day_hours
        self._absent = absent
        self._meetings = meetings
        self._holiday = holiday
        self._memo: dict[tuple[date, date], dict[str, MemberCapacity]] = {}

    def seed(self, start: date, end: date, capacities: dict[str, MemberCapacity]) -> None:
        self._memo[(start, end)] = capacities

    def __call__(self, start: date, end: date) -> Mapping[str, MemberCapacity]:
        found = self._memo.get((start, end))
        if found is None:
            found = {
                member.member_id: compute_member_capacity(
                    member, self._normal_day_hours, start, end,
                    absent=self._absent, meetings=self._meetings, holiday=self._holiday,
                )
                for member in self._members
            }
            self._memo[(start, end)] = found
        return found


def shares_shown(assignment: Assignment, columns: Sequence[CapacitySprint]) -> list[ShareShown]:
    """The shares *columns* count *assignment* with — the label beside them (ADR 0020).

    Undated columns count nothing, so only the dated ones span the window. A
    version repeating the share before it is left out: the label names shares,
    and a scope or note change under the same share does not change it.
    """
    dated = [(c.start_date, c.end_date) for c in columns if c.start_date and c.end_date]
    if not dated:
        return []
    shown: list[ShareShown] = []
    start, end = min(s for s, _ in dated), max(e for _, e in dated)
    for day, allocation in allocations_between(assignment, start, end):
        share = ShareShown(
            from_date=day,
            share_pct=allocation.share_pct,
            share_days=allocation.share_days,
            remaining=allocation.remaining,
        )
        if shown and shown[-1].model_dump(exclude={"from_date"}) == share.model_dump(exclude={"from_date"}):
            continue
        shown.append(share)
    return shown


async def team_lookups(
    db: AsyncSession, team_id: str, span_start: date, span_end: date
) -> tuple[AbsenceLookup, MeetingLookup, AbsenceLookup]:
    """Absences, meetings and holidays, each expanded once over the whole span.

    Absences union rather than sum: two absences on the same afternoon cost one
    half-day, never two (§3.4). Meetings **sum**, and it is the engine's per-day
    clamp that stops the total exceeding the hours a member has (§5.4 step 4);
    they are placed by the team's calendar, not this span's columns (ADR 0013).
    Holidays come from the team's enabled calendars, less each member's
    exceptions — a second seam, so the engine can report them apart (§4.1).
    """
    absent = build_lookup(await load_absences(db, team_id), span_start, span_end)
    booked = build_meeting_lookup(
        await load_meetings(db, team_id),
        await load_sprint_calendar(db, team_id),
        span_start,
        span_end,
    )
    on_holiday = await holiday_lookup(db, team_id, span_start, span_end)
    return absent, booked, on_holiday


async def build_report(
    db: AsyncSession,
    team: Team,
    window_from: date | None = None,
    window_to: date | None = None,
    version_overrides: Mapping[str, tuple[PatternVersion, ...]] | None = None,
    served: Sequence[Served] | None = None,
) -> TeamCapacityResponse:
    """Capacity per member, per sprint, plus team and per-project rows (§7.6).

    ``version_overrides`` replaces the stored pattern versions of the members it
    names, and ``served`` the team's assignments, for this computation only.
    That is how a change is previewed: the same report, computed once as stored
    and once as it would be, so the preview cannot drift from the numbers the
    view will show (ADR 0019, ADR 0020).
    """
    if served is None:
        served = await load_served(db, team.system_id)
    columns = await load_calendar(db, served, window_from=window_from, window_to=window_to)

    members = await load_members(db, team.system_id)
    if version_overrides:
        members = [
            (row, replace(member, versions=version_overrides[member.member_id]))
            if member.member_id in version_overrides
            else (row, member)
            for row, member in members
        ]
    engine_members = [m for _, m in members]

    absent: AbsenceLookup = no_absences
    booked: MeetingLookup = no_meetings
    on_holiday: AbsenceLookup = no_absences
    dated = [c for c in columns if c.start_date is not None and c.end_date is not None]
    if dated:
        span_start = min(c.start_date for c in dated if c.start_date is not None)
        span_end = max(c.end_date for c in dated if c.end_date is not None)
        absent, booked, on_holiday = await team_lookups(db, team.system_id, span_start, span_end)
    cache = CapacityCache(engine_members, team.normal_day_hours, absent, booked, on_holiday)

    rows: list[MemberCapacityRow] = []
    per_sprint: list[list[CapacityBreakdown]] = [[] for _ in columns]
    by_column: list[dict[str, MemberCapacity]] = [{} for _ in columns]
    for row, member in members:
        cells: list[CapacityBreakdown | None] = []
        for index, column in enumerate(columns):
            if not column.computable:
                # Unknown, not empty — a zero here would read as a team that does
                # no work rather than a sprint nobody has dated (§5.3).
                cells.append(None)
                continue
            assert column.start_date is not None and column.end_date is not None
            capacity = compute_member_capacity(
                member,
                team.normal_day_hours,
                column.start_date,
                column.end_date,
                absent=absent,
                meetings=booked,
                holiday=on_holiday,
            )
            breakdown = _breakdown(capacity)
            by_column[index][member.member_id] = capacity
            # Shown, never totalled: someone tracked for their absences only
            # would otherwise inflate the team, every project's share, and the
            # minimap bars that read off the team row (§3.2, §7.6).
            if member.counts_towards_capacity:
                per_sprint[index].append(breakdown)
            cells.append(breakdown)
        rows.append(
            MemberCapacityRow(
                member_id=row.system_id,
                name=row.name,
                counts_towards_capacity=member.counts_towards_capacity,
                cells=cells,
            )
        )
    for index, column in enumerate(columns):
        if column.start_date is not None and column.end_date is not None:
            cache.seed(column.start_date, column.end_date, by_column[index])

    team_cells: list[CapacityBreakdown | None] = [
        _totalled(per_sprint[index]) if column.computable else None
        for index, column in enumerate(columns)
    ]

    timeline = [s.assignment for s in served]
    member_order = [row.system_id for row, _ in members]
    today = utc_today()
    projects: list[ProjectCapacityRow] = []
    for entry in served:
        assignment, project = entry.assignment, entry.project
        person_days: list[float | None] = []
        units: list[float | None] = []
        proposed: list[int | None] = []
        coverage: list[Coverage] = []
        counts: list[int] = []
        for column in columns:
            if column.start_date is None or column.end_date is None:
                person_days.append(None)
                units.append(None)
                proposed.append(None)
                coverage.append("full" if assignment.active_on(today) else "none")
                counts.append(0)
                continue
            window = project_window(
                assignment, timeline, engine_members, team.normal_day_hours,
                column.start_date, column.end_date, cache,
            )
            coverage.append(window.coverage)
            counts.append(window.allocations)
            if window.coverage == "none":
                # Not fed by the team at all: nothing, which is not 0 PD.
                person_days.append(None)
                units.append(None)
                proposed.append(None)
                continue
            in_units = window.person_days * entry.units_per_pd
            person_days.append(window.person_days)
            units.append(in_units)
            # Only a `factor` project has a number a push would write; a manual
            # one is typed by hand and nothing is meant to flow into it (§6.4).
            proposed.append(
                round_half_up(in_units) if entry.available_source == "factor" else None
            )
        current = assignment.allocation_on(clamp(assignment, today))
        projects.append(
            ProjectCapacityRow(
                project_id=project.system_id,
                name=project.name,
                effort_unit=project.effort_unit,
                share_pct=current.share_pct,
                share_days=current.share_days,
                remaining=current.remaining,
                available_source=entry.available_source,
                units_per_pd=entry.units_per_pd,
                all_members=current.all_members,
                member_ids=[m for m in member_order if not current.all_members and m in current.member_ids],
                member_shares=member_shares_response(current.scope, member_order),
                active_from=assignment.active_from,
                active_to=assignment.active_to,
                coverage=coverage,
                allocation_counts=counts,
                shares_shown=shares_shown(assignment, columns),
                person_days=person_days,
                units=units,
                proposed_available=proposed,
            )
        )

    return TeamCapacityResponse(
        team_id=team.system_id,
        normal_day_hours=team.normal_day_hours,
        has_projects=bool(served),
        unserved=unserved_spans(served, columns),
        sprints=columns,
        members=rows,
        team=team_cells,
        projects=projects,
    )
