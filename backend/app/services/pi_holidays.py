"""The holidays a PI's sprints lose to the serving team's holiday calendars.

Shared by the PI board's sprint headers and timeline (``GET /pis/{id}/holidays``)
and the PNG export's timeline band, so both show the same days.
"""

from datetime import date

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.holiday import HolidayEntry
from app.models.pi import PI
from app.models.sprint import Sprint
from app.models.team import TeamProject
from app.schemas.holiday import ProjectHolidaysResponse, SprintHoliday, SprintHolidays
from app.services.holidays import entry_half_days, load_team_holidays
from app.services.team_capacity import resolve_version
from app.services.team_capacity_report import load_members


async def pi_sprint_holidays(db: AsyncSession, pi: PI) -> ProjectHolidaysResponse:
    """Per sprint of the PI, the holidays that cost the serving team working time.

    An entry counts when it removes at least one contracted half-day from at least
    one member who counts towards capacity: a Saturday holiday, or one only
    part-timers are off for anyway, is not news to the sprint. Undated sprints get
    nothing, never a zero.
    """
    pi_id = pi.system_id
    team_id = (await db.execute(
        select(TeamProject.team_id).where(TeamProject.project_id == pi.project_id)
    )).scalar_one_or_none()
    sprints = list((await db.execute(
        select(Sprint).where(Sprint.pi_id == pi_id).order_by(Sprint.sprint_index.asc())
    )).scalars().all())
    dated = [s for s in sprints if s.start_date is not None and s.end_date is not None]
    if team_id is None or not dated:
        return ProjectHolidaysResponse(
            project_id=pi.project_id, team_id=team_id,
            sprints=[SprintHolidays(sprint_id=s.system_id, holidays=[]) for s in sprints],
        )

    span_start = min(s.start_date for s in dated if s.start_date is not None)
    span_end = max(s.end_date for s in dated if s.end_date is not None)
    holidays = await load_team_holidays(db, team_id, span_start, span_end)
    counted = [m for _, m in await load_members(db, team_id) if m.counts_towards_capacity]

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

    rows: list[SprintHolidays] = []
    for sprint in sprints:
        found: list[SprintHoliday] = []
        if sprint.start_date is not None and sprint.end_date is not None:
            for entry in holidays.entries:
                if entry.end_date < sprint.start_date or entry.start_date > sprint.end_date:
                    continue
                if costs_time(entry, sprint.start_date, sprint.end_date):
                    found.append(SprintHoliday(
                        label=entry.label,
                        calendar_name=holidays.calendars[entry.calendar_id].name,
                        start_date=entry.start_date,
                        start_half=entry.start_half,
                        end_date=entry.end_date,
                        end_half=entry.end_half,
                    ))
        rows.append(SprintHolidays(sprint_id=sprint.system_id, holidays=found))
    return ProjectHolidaysResponse(project_id=pi.project_id, team_id=team_id, sprints=rows)
