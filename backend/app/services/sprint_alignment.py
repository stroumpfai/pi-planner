"""Sprint date alignment between the projects one team serves (§6.8).

Per team (ADR 0028): a project served by several teams is compared with each
team's other projects, over that team's periods. Teams that share a project
therefore tie the sprint dates of their other projects to it.

The rule (ADR 0025, amending ADR 0020): *on days a team serves two projects, a
sprint of one that overlaps a sprint of the other must have identical start and
end dates.* The two projects cut time into the same sprints wherever both are
served, so the team calendar can take each column from whichever project is
served then. Pairing by PI name is not reliable — two teams name their increments
differently — and pairing by sprint *index* is not either: a 6-sprint quarter and
a 5-sprint PI on the same two-week rhythm line up exactly, yet their sprint 3s
are different fortnights once the increment boundaries differ. Dates are the only
common ground.

This is exactly what `team_calendar.load_calendar` relies on: it merges the
projects' sprints by date and drops the second of two overlapping sprints, which
is harmless only when the two were the same sprint.

**Only PIs inside the period the team serves a project count.** A project that
comes to the team on a date may have run on another cadence before it, and one
that has left may change cadence after: neither is the team's calendar.

Enforcement is deliberate, and deliberately narrow:

**It is a rejection, not a warning.** "Must align" is a constraint. The
alternative is a capacity number quietly attributed to the wrong fortnight, which
no badge makes safe.

**It starts when the second project is assigned.** A team serving one project has
nothing to align to, so a single-project team pays nothing for this rule — no
extra query, no new failure mode. Pre-existing misalignment is reported *at
assignment time* as a blocking list to fix, and is never rewritten automatically:
silently moving someone's sprint dates to satisfy a constraint they have just met
for the first time would be the worst possible way to introduce it.

**An undated sprint conflicts with nothing.** Undated is not misaligned; it is
not yet placed. A dated sprint facing a gap in the other project's calendar is
not misaligned either: nothing there to disagree with. Only two dated sprints of
different projects that overlap on a day both are served can disagree.
"""

from dataclasses import dataclass
from datetime import date

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.pi import PI
from app.models.project import Project
from app.models.sprint import Sprint
from app.models.team import TeamProject
from app.services.date_format import fmt_date


@dataclass(frozen=True)
class PIWindow:
    """One PI reduced to what alignment cares about: a span and dated sprints."""

    project_id: str
    project_name: str
    pi_id: str
    pi_name: str
    start: date | None
    end: date | None
    sprints: dict[int, tuple[date, date]]

    def overlaps(self, other: "PIWindow") -> bool:
        if self.start is None or self.end is None:
            return False
        if other.start is None or other.end is None:
            return False
        return self.start <= other.end and other.start <= self.end


@dataclass(frozen=True)
class AlignmentConflict:
    """Two overlapping sprints of two projects whose dates differ, both named."""

    sprint_index: int
    pi_name: str
    project_name: str
    start_date: date
    end_date: date
    other_project_id: str
    other_project_name: str
    other_pi_name: str
    other_sprint_index: int
    other_start_date: date
    other_end_date: date

    def as_dict(self) -> dict[str, str | int]:
        return {
            "sprint_number": self.sprint_index + 1,
            "project_name": self.project_name,
            "pi_name": self.pi_name,
            "start_date": self.start_date.isoformat(),
            "end_date": self.end_date.isoformat(),
            "other_project_id": self.other_project_id,
            "other_project_name": self.other_project_name,
            "other_pi_name": self.other_pi_name,
            "other_sprint_number": self.other_sprint_index + 1,
            "other_start_date": self.other_start_date.isoformat(),
            "other_end_date": self.other_end_date.isoformat(),
        }

    def message(self) -> str:
        return (
            f"Sprint {self.sprint_index + 1} of {self.pi_name} runs "
            f"{fmt_date(self.start_date)}–{fmt_date(self.end_date)}, but sprint {self.other_sprint_index + 1} of "
            f"'{self.other_project_name}' {self.other_pi_name} runs "
            f"{fmt_date(self.other_start_date)}–{fmt_date(self.other_end_date)}. Projects served by one team "
            "must keep the same sprint calendar."
        )


#: The days a team serves each project, inclusive; None: without limit.
Periods = dict[str, tuple[date | None, date | None]]


def _inside(window: PIWindow, periods: Periods | None) -> bool:
    if periods is None or window.project_id not in periods or window.start is None or window.end is None:
        return True
    start, end = periods[window.project_id]
    if start is not None and window.end < start:
        return False
    return not (end is not None and window.start > end)


def _served_together(window: PIWindow, other: PIWindow, periods: Periods | None) -> bool:
    """Whether the two PIs overlap on a day the team serves both projects (ADR 0020).

    Two projects that follow each other may keep different sprint rhythms: one
    PI running on past the first project's end is no reason to refuse the next
    project's dates. Only days inside the PIs' overlap *and* both periods count.
    """
    if window.start is None or window.end is None or other.start is None or other.end is None:
        return False
    return _share_a_served_day(
        (window.start, window.end), (other.start, other.end),
        (window.project_id, other.project_id), periods,
    )


def _share_a_served_day(
    first: tuple[date, date],
    second: tuple[date, date],
    project_ids: tuple[str, str],
    periods: Periods | None,
) -> bool:
    """Whether two date ranges share a day on which the team serves both projects."""
    start, end = max(first[0], second[0]), min(first[1], second[1])
    for project_id in project_ids:
        if periods is None or project_id not in periods:
            continue
        served_from, served_to = periods[project_id]
        if served_from is not None:
            start = max(start, served_from)
        if served_to is not None:
            end = min(end, served_to)
    return start <= end


async def team_periods(db: AsyncSession, project_id: str) -> list[Periods]:
    """Per team serving *project_id*, the period of every project that team serves.

    Alignment is per team (ADR 0028): two projects are compared on the days one
    same team serves both, so each team brings its own periods. A team serving
    only this project has nothing to align and is left out.
    """
    serving = select(TeamProject.team_id).where(TeamProject.project_id == project_id)
    rows = await db.execute(
        select(
            TeamProject.team_id, TeamProject.project_id,
            TeamProject.active_from, TeamProject.active_to,
        ).where(TeamProject.team_id.in_(serving))
    )
    by_team: dict[str, Periods] = {}
    for team_id, pid, start, end in rows.all():
        by_team.setdefault(team_id, {})[pid] = (start, end)
    return [periods for periods in by_team.values() if len(periods) > 1]


async def sibling_project_ids(db: AsyncSession, project_id: str) -> list[str]:
    """The other projects served by this project's teams. Empty when there is no team."""
    serving = select(TeamProject.team_id).where(TeamProject.project_id == project_id)
    rows = await db.execute(
        select(TeamProject.project_id).where(
            TeamProject.team_id.in_(serving),
            TeamProject.project_id != project_id,
        ).distinct()
    )
    return [row for row in rows.scalars().all()]


async def load_windows(db: AsyncSession, project_ids: list[str]) -> list[PIWindow]:
    """Every PI of the given projects, as a span plus its dated sprints.

    The span comes from the sprints rather than the PI's own dates: alignment is
    a statement about sprints, and a PI whose sprints are all undated should not
    overlap anything on the strength of a header date nobody has scheduled
    against. The PI's dates are the fallback when it has no dated sprint at all,
    which keeps a freshly dated PI from being invisible to the check.
    """
    if not project_ids:
        return []
    result = await db.execute(
        select(Sprint, PI, Project)
        .join(PI, PI.system_id == Sprint.pi_id)
        .join(Project, Project.system_id == PI.project_id)
        .where(PI.project_id.in_(project_ids))
    )
    by_pi: dict[str, dict[int, tuple[date, date]]] = {}
    meta: dict[str, tuple[PI, Project]] = {}
    for sprint, pi, project in result.all():
        meta[pi.system_id] = (pi, project)
        if sprint.start_date is None or sprint.end_date is None:
            continue
        index = sprint.sprint_index if sprint.sprint_index is not None else 0
        by_pi.setdefault(pi.system_id, {})[index] = (sprint.start_date, sprint.end_date)

    windows: list[PIWindow] = []
    for pi_id, (pi, project) in meta.items():
        sprints = by_pi.get(pi_id, {})
        start: date | None
        end: date | None
        if sprints:
            start = min(dates[0] for dates in sprints.values())
            end = max(dates[1] for dates in sprints.values())
        else:
            start, end = pi.start_date, pi.end_date
        windows.append(
            PIWindow(
                project_id=project.system_id,
                project_name=project.name,
                pi_id=pi_id,
                pi_name=pi.name,
                start=start,
                end=end,
                sprints=sprints,
            )
        )
    return windows


def conflicts_between(
    mine: list[PIWindow], theirs: list[PIWindow], periods: Periods | None = None
) -> list[AlignmentConflict]:
    """Every pair of overlapping sprints of two projects whose dates differ, ``mine`` first.

    Sprints are paired by date, never by index: increments of different lengths,
    with different boundaries or offset by a sprint, agree as long as the
    sprints themselves coincide. With *periods*, a pair counts only where the two
    sprints overlap on a day both projects are served (ADR 0020).
    """
    found: list[AlignmentConflict] = []
    for window in mine:
        for other in theirs:
            if other.project_id == window.project_id or not window.overlaps(other):
                continue
            if periods is not None and not _served_together(window, other, periods):
                continue
            projects = (window.project_id, other.project_id)
            for index, dates in sorted(window.sprints.items()):
                for other_index, other_dates in sorted(other.sprints.items()):
                    if other_dates == dates:
                        continue
                    if not _share_a_served_day(dates, other_dates, projects, periods):
                        continue
                    found.append(
                        AlignmentConflict(
                            sprint_index=index,
                            pi_name=window.pi_name,
                            project_name=window.project_name,
                            start_date=dates[0],
                            end_date=dates[1],
                            other_project_id=other.project_id,
                            other_project_name=other.project_name,
                            other_pi_name=other.pi_name,
                            other_sprint_index=other_index,
                            other_start_date=other_dates[0],
                            other_end_date=other_dates[1],
                        )
                    )
    return found


async def conflicts_for_project(
    db: AsyncSession,
    project_id: str,
    sibling_ids: list[str] | None = None,
    periods: Periods | None = None,
) -> list[AlignmentConflict]:
    """Where *project_id* disagrees with the other projects of its teams.

    Read from the stored assignments, team by team: each team compares this
    project with its own other projects, over its own periods. Returns an empty
    list — after a single query — when no team of the project serves another.

    Pass *sibling_ids* and *periods* to check one team's would-be state instead,
    as the assignment routes do: the join row may not exist yet, or its period
    is about to change. *periods* then names every project of that team; one it
    leaves out is taken as served without limit.
    """
    if sibling_ids is not None:
        views: list[Periods] = [
            {pid: (periods or {}).get(pid, (None, None)) for pid in [project_id, *sibling_ids]}
        ] if sibling_ids else []
    else:
        views = await team_periods(db, project_id)
    if not views:
        return []
    own = await load_windows(db, [project_id])
    found: list[AlignmentConflict] = []
    for known in views:
        mine = [w for w in own if _inside(w, known)]
        others = [pid for pid in known if pid != project_id]
        theirs = [w for w in await load_windows(db, others) if _inside(w, known)]
        for conflict in conflicts_between(mine, theirs, known):
            # Two teams sharing the same pair of projects report it once.
            if conflict not in found:
                found.append(conflict)
    return found


async def refuse_misalignment(db: AsyncSession, project_id: str) -> None:
    """Sprint dates must match across the projects one team serves (§6.8, WP-7G).

    Checked after the change is flushed, so the rule is stated once against the
    would-be state rather than reimplemented against a pending diff. A team
    serving a single project has no siblings and pays one cheap query for the
    check; enforcement only begins once a second project is assigned.
    """
    siblings = await sibling_project_ids(db, project_id)
    if not siblings:
        return
    await db.flush()
    conflicts = await conflicts_for_project(db, project_id)
    if not conflicts:
        return
    await db.rollback()
    raise HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail={
            "error": "SPRINT_DATES_MISALIGNED",
            "message": conflicts[0].message(),
            "conflicts": [conflict.as_dict() for conflict in conflicts],
        },
    )
