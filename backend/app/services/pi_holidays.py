"""The holidays a PI's sprints lose to the serving teams' holiday calendars.

Shared by the PI board's sprint headers and timeline (``GET /pis/{id}/holidays``)
and the PNG export's timeline band, so both show the same days.
"""

from datetime import date

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.holiday import HolidayEntry
from app.models.pi import PI
from app.models.sprint import Sprint
from app.models.team import Team, TeamProject
from app.schemas.holiday import ProjectHolidaysResponse, SprintHoliday, SprintHolidays
from app.services.holidays import entry_half_days, load_team_holidays
from app.services.team_capacity import resolve_version
from app.services.team_capacity_report import load_members


async def pi_sprint_holidays(db: AsyncSession, pi: PI) -> ProjectHolidaysResponse:
    """Per sprint of the PI, the holidays that cost a serving team working time.

    An entry counts when it removes at least one contracted half-day from at least
    one member who counts towards capacity: a Saturday holiday, or one only
    part-timers are off for anyway, is not news to the sprint. Undated sprints get
    nothing, never a zero.

    With several teams (ADR 0028) the sprint lists the union: each holiday once,
    naming the teams it costs time. A team counts only in the sprints that
    overlap the period it serves the project.
    """
    pi_id = pi.system_id
    teams = (await db.execute(
        select(Team, TeamProject)
        .join(TeamProject, TeamProject.team_id == Team.system_id)
        .where(TeamProject.project_id == pi.project_id)
        .order_by(TeamProject.created_at.asc(), Team.name.asc())
    )).all()
    team_ids = [team.system_id for team, _ in teams]
    sprints = list((await db.execute(
        select(Sprint).where(Sprint.pi_id == pi_id).order_by(Sprint.sprint_index.asc())
    )).scalars().all())
    dated = [s for s in sprints if s.start_date is not None and s.end_date is not None]
    if not teams or not dated:
        return ProjectHolidaysResponse(
            project_id=pi.project_id, team_id=team_ids[0] if team_ids else None, team_ids=team_ids,
            sprints=[SprintHolidays(sprint_id=s.system_id, holidays=[]) for s in sprints],
        )

    span_start = min(s.start_date for s in dated if s.start_date is not None)
    span_end = max(s.end_date for s in dated if s.end_date is not None)

    # sprint id → holiday (by what the chip shows) → the teams it costs time.
    Key = tuple[str, str, date, str, date, str]
    found: dict[str, dict[Key, list[str]]] = {s.system_id: {} for s in sprints}
    for team, assignment in teams:
        holidays = await load_team_holidays(db, team.system_id, span_start, span_end)
        counted = [
            m for _, m in await load_members(db, team.system_id) if m.counts_towards_capacity
        ]

        def costs_time(entry: HolidayEntry, start: date, end: date) -> bool:
            for day, half in entry_half_days(entry, start, end):
                for member in counted:
                    if not member.is_active_on(day) or not member.versions:
                        continue
                    if (member.member_id, entry.system_id, day) in holidays.exceptions:
                        continue
                    if resolve_version(member.versions, day).owes(day, half):
                        return True
            return False

        for sprint in dated:
            assert sprint.start_date is not None and sprint.end_date is not None
            if assignment.active_from is not None and sprint.end_date < assignment.active_from:
                continue
            if assignment.active_to is not None and sprint.start_date > assignment.active_to:
                continue
            for entry in holidays.entries:
                if entry.end_date < sprint.start_date or entry.start_date > sprint.end_date:
                    continue
                if costs_time(entry, sprint.start_date, sprint.end_date):
                    key: Key = (
                        entry.label, holidays.calendars[entry.calendar_id].name,
                        entry.start_date, entry.start_half, entry.end_date, entry.end_half,
                    )
                    names = found[sprint.system_id].setdefault(key, [])
                    if team.name not in names:
                        names.append(team.name)

    return ProjectHolidaysResponse(
        project_id=pi.project_id, team_id=team_ids[0], team_ids=team_ids,
        sprints=[
            SprintHolidays(
                sprint_id=sprint.system_id,
                holidays=[
                    SprintHoliday(
                        label=label, calendar_name=calendar_name,
                        start_date=start_date, start_half=start_half,
                        end_date=end_date, end_half=end_half,
                        team_names=names,
                    )
                    for (label, calendar_name, start_date, start_half, end_date, end_half), names
                    in sorted(found[sprint.system_id].items(), key=lambda kv: (kv[0][2], kv[0][0]))
                ],
            )
            for sprint in sprints
        ],
    )
