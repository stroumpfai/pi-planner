"""The achievement maths: completion dates in, points per sprint out.

Implements spec/team-achievement.md §4.5 and the arithmetic of §5.3. Like
`team_capacity.py`, everything here is a pure function over plain data — no
session, no ORM rows — so the rules every figure on the Achievement screen rests
on are unit-testable without a database. The route loads rows and builds these
dataclasses; this module decides where each point lands.

Four rules, each easy to get subtly wrong:

**Attribution is by date, inclusive at both ends.** An item completed on a
sprint's first or last day belongs to that sprint. The sprint it was *planned*
into is irrelevant here; that is Committed, and it is found by placement.

**Overlapping sprints: the earliest-starting match wins, and a point counts
once.** Ties on the start date go to the sprint met first in calendar order.

**Attribution is decided over the team's full calendar, never the window.**
The view shows a window of columns, but where a point *lands* must not depend on
which columns are shown: narrowing the window would otherwise move points
between columns, or into "outside the calendar". A point attributed to a sprint
outside the window is simply not shown; it is not outside the calendar.

**Null, never zero, wherever a figure is unknown.** An undated column, a project
with no done State, a velocity over no PD. Unknown and empty are different (§5.5).

The forecast (spec/achievement-forecast.md) adds the effort split, the measured
sprints and the rolling averages over the team's window. They run over the full
calendar too, and never look ahead: a column's figures depend only on it and the
columns before it.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass
from datetime import date

# ── inputs ───────────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class CalendarSprint:
    """One sprint of the team's calendar. Undated sprints are allowed and match nothing."""

    sprint_id: str
    start_date: date | None
    end_date: date | None

    @property
    def dated(self) -> bool:
        return self.start_date is not None and self.end_date is not None

    def contains(self, day: date) -> bool:
        if self.start_date is None or self.end_date is None:
            return False
        return self.start_date <= day <= self.end_date


@dataclass(frozen=True)
class CompletedItem:
    """A story or bug in a done-category State, as the view lists it."""

    system_id: str
    user_id: int | None
    title: str
    item_type: str
    effort: float | None
    completed_on: date | None
    # A story flagged ``committed``; a bug never is (forecast §3.2). Splits
    # Achieved into its committed and uncommitted parts (spec/pi-plan-baseline.md).
    committed: bool = False

    @property
    def points(self) -> float:
        # A completed item with no estimate is still an item, worth nothing
        # (§10, matching `sprint_efforts_for_pi`, which filters effort IS NULL).
        return self.effort if self.effort is not None else 0.0


@dataclass(frozen=True)
class ProjectSprint:
    """A sprint of a served project, with the effort placed in it."""

    sprint_id: str
    start_date: date | None
    end_date: date | None
    placed_effort: float
    # The part of ``placed_effort`` the team committed to: stories flagged
    # ``committed``. Never more than ``placed_effort`` (forecast §3.2).
    committed_effort: float = 0.0


@dataclass(frozen=True)
class ProjectTotalsInput:
    """What the team row needs from one project."""

    in_pd_total: bool
    units_per_pd: float
    achieved: Sequence[float | None]
    # Effort placed per column, in the project's unit. None when the caller has
    # no effort to give: the team's Effort [PD] then reads None in every column.
    effort: Sequence[float | None] | None = None


# ── outputs ──────────────────────────────────────────────────────────────────


@dataclass
class ProjectAchievement:
    """Achieved per column, and the §5.5 footers."""

    achieved: list[float | None]
    outside_calendar_points: float
    done_undated_count: int


@dataclass
class AchievedSplit:
    """Achieved per column, and its committed and uncommitted parts."""

    achieved: list[float | None]
    committed: list[float | None]
    uncommitted: list[float | None]


@dataclass
class TeamTotals:
    achieved_pd: list[float | None]
    available_pd: list[float | None]
    # Achieved ÷ Available: how close reality is to the factors typed.
    realised: list[float | None]
    effort_pd: list[float | None]
    # Achieved ÷ Effort: how much of the plan got done (forecast §3.6).
    realised_of_effort: list[float | None]


@dataclass
class EffortSplit:
    """Effort placed per column, and its committed and uncommitted parts (forecast §3.2)."""

    effort: list[float | None]
    committed: list[float | None]
    uncommitted: list[float | None]


@dataclass
class Forecast:
    """The rolling averages and the prediction per column (forecast §3.4–3.5)."""

    avg_capacity: list[float | None]
    avg_velocity: list[float | None]
    planning_factor: list[float | None]
    predicted_velocity: list[float | None]


# ── attribution ──────────────────────────────────────────────────────────────


def attribute(completed_on: date, calendar: Sequence[CalendarSprint]) -> str | None:
    """The sprint a completion belongs to, or None when it falls in no dated sprint.

    ``S.start_date <= completed_on <= S.end_date``, inclusive at both ends. Where
    several dated sprints contain the date, the earliest-starting one wins; a tie
    on the start goes to the one met first in ``calendar`` order. Undated sprints
    never match.
    """
    best: CalendarSprint | None = None
    for sprint in calendar:
        if not sprint.contains(completed_on):
            continue
        assert sprint.start_date is not None
        if best is None or (best.start_date is not None and sprint.start_date < best.start_date):
            best = sprint
    return best.sprint_id if best is not None else None


def achievement_per_column(
    columns: Sequence[CalendarSprint],
    calendar: Sequence[CalendarSprint],
    items: Iterable[CompletedItem],
) -> ProjectAchievement:
    """Achieved points per column, over done items attributed on the full calendar.

    ``columns`` are what the view shows (possibly a window); ``calendar`` is the
    team's whole calendar, which alone decides attribution. An undated column
    reads None. An item attributed to a sprint that is not a
    column is dropped silently — it is in the calendar, just not on screen. An
    item whose date falls in no dated sprint of the calendar counts towards
    ``outside_calendar_points``. An item with no date counts as done-but-undated.
    """
    position = {column.sprint_id: index for index, column in enumerate(columns)}
    achieved: list[float | None] = [0.0 if column.dated else None for column in columns]
    outside = 0.0
    undated = 0

    for item in items:
        if item.completed_on is None:
            undated += 1
            continue
        sprint_id = attribute(item.completed_on, calendar)
        if sprint_id is None:
            outside += item.points
            continue
        index = position.get(sprint_id)
        if index is None:
            continue
        current = achieved[index]
        if current is None:
            # A calendar sprint that matched must be dated, so its column is too;
            # this only guards against a caller passing inconsistent inputs.
            continue
        achieved[index] = current + item.points

    return ProjectAchievement(
        achieved=achieved,
        outside_calendar_points=outside,
        done_undated_count=undated,
    )


def achieved_split_per_column(
    columns: Sequence[CalendarSprint],
    calendar: Sequence[CalendarSprint],
    items: Sequence[CompletedItem],
) -> AchievedSplit:
    """Achieved per column, split by the items' ``committed`` flag.

    Each part is attributed exactly as `achievement_per_column` attributes the
    whole (inclusive dates, earliest start wins, over the full ``calendar``), so
    committed + uncommitted is Achieved in every column. An undated column reads
    None in all three.
    """
    return AchievedSplit(
        achieved=achievement_per_column(columns, calendar, items).achieved,
        committed=achievement_per_column(
            columns, calendar, [i for i in items if i.committed]
        ).achieved,
        uncommitted=achievement_per_column(
            columns, calendar, [i for i in items if not i.committed]
        ).achieved,
    )


def unmeasured(columns: Sequence[CalendarSprint], done_undated_count: int) -> ProjectAchievement:
    """The rows of a project that has no done State at all: every figure unknown."""
    return ProjectAchievement(
        achieved=[None for _ in columns],
        outside_calendar_points=0.0,
        done_undated_count=done_undated_count,
    )


# ── committed ────────────────────────────────────────────────────────────────


def _sprints_for_column(
    column: CalendarSprint,
    by_id: dict[str, ProjectSprint],
    project_sprints: Sequence[ProjectSprint],
) -> list[ProjectSprint] | None:
    """The project sprints a column reads, or None when it reads nothing.

    The column's own sprint when it is one of the project's; otherwise every
    project sprint on exactly the column's dates. None for an undated column or
    no match.
    """
    if not column.dated:
        return None
    own = by_id.get(column.sprint_id)
    if own is not None:
        return [own]
    matching = [
        sprint
        for sprint in project_sprints
        if sprint.start_date == column.start_date and sprint.end_date == column.end_date
    ]
    return matching or None


def effort_split_per_column(
    columns: Sequence[CalendarSprint], project_sprints: Sequence[ProjectSprint]
) -> EffortSplit:
    """Effort placed per column, split into committed and uncommitted (forecast §3.2).

    Found by placement, which needs the project to own a sprint with an identical
    ``[start_date, end_date]`` (achievement §5.3). None for an undated column or no
    match, and 0.0, not None, for a matching sprint with nothing placed in it. Which
    items are committed is the caller's query (stories flagged ``committed``,
    never bugs); here ``uncommitted`` is simply what is left. The split does not
    depend on today's date: a future sprint's unflagged effort is uncommitted
    like any other.
    """
    by_id = {sprint.sprint_id: sprint for sprint in project_sprints}
    effort: list[float | None] = []
    committed: list[float | None] = []
    uncommitted: list[float | None] = []
    for column in columns:
        sprints = _sprints_for_column(column, by_id, project_sprints)
        if sprints is None:
            effort.append(None)
            committed.append(None)
            uncommitted.append(None)
            continue
        placed = sum(sprint.placed_effort for sprint in sprints)
        # Clamped, so inconsistent input can never show more committed than placed.
        flagged = min(sum(sprint.committed_effort for sprint in sprints), placed)
        effort.append(placed)
        committed.append(flagged)
        uncommitted.append(placed - flagged)
    return EffortSplit(effort=effort, committed=committed, uncommitted=uncommitted)


# ── forecast ─────────────────────────────────────────────────────────────────


def measured_per_column(
    columns: Sequence[CalendarSprint], velocity: Sequence[float | None], today: date
) -> list[bool]:
    """Whether each column's Velocity is a measurement (forecast §3.3).

    Measured means the sprint is over (``end_date`` before ``today``), its
    Velocity is known (the project has a done State), and it is above 0. The
    running sprint and future sprints are never measured; nor is a closed sprint
    whose Velocity is 0, which the Brief treats as missing.
    """
    return [
        column.end_date is not None
        and column.end_date < today
        and value is not None
        and value > 0
        for column, value in zip(columns, velocity, strict=True)
    ]


def _mean(values: Iterable[float]) -> float | None:
    collected = list(values)
    return sum(collected) / len(collected) if collected else None


def _measured_mean(velocity: Sequence[float | None], measured: Sequence[bool]) -> float | None:
    """The mean Velocity over the measured columns only; an unmeasured one is skipped, not 0."""
    return _mean(v for v, m in zip(velocity, measured, strict=True) if m and v is not None)


def rolling_forecast(
    capacity: Sequence[float | None],
    velocity: Sequence[float | None],
    measured: Sequence[bool],
    window: int,
) -> Forecast:
    """Ø capacity, Ø velocity, planning factor and predicted velocity per column.

    The sequences run in calendar order and must cover the team's **full**
    calendar, so that a visible window never changes a figure (forecast §3.4).
    The window for column *n* is *n* and the ``window - 1`` columns before it.

    - Ø capacity: mean of the known Capacity in the window, future columns
      included; None for a column whose own Capacity is unknown.
    - Ø velocity: for a measured column, the mean of the measured Velocity in the
      window; for any other column, the previous column's Ø velocity, carried.
    - Planning factor: Ø velocity ÷ Ø capacity.
    - Predicted velocity: Capacity × the previous column's planning factor.

    Nothing looks ahead: a column's figures depend only on it and earlier ones.
    """
    if window < 1:
        raise ValueError(f"window must be at least 1, got {window}")
    count = len(capacity)
    if len(velocity) != count or len(measured) != count:
        raise ValueError("capacity, velocity and measured must have the same length")

    avg_capacity: list[float | None] = []
    avg_velocity: list[float | None] = []
    planning_factor: list[float | None] = []
    predicted: list[float | None] = []
    for n in range(count):
        first = max(0, n - window + 1)
        own = capacity[n]
        # A column with no Capacity of its own (undated) reads "—" (forecast §3.1).
        avg_capacity.append(
            None if own is None else _mean(c for c in capacity[first : n + 1] if c is not None)
        )
        if measured[n]:
            avg_velocity.append(_measured_mean(velocity[first : n + 1], measured[first : n + 1]))
        else:
            avg_velocity.append(avg_velocity[n - 1] if n > 0 else None)
        planning_factor.append(ratio(avg_velocity[n], avg_capacity[n]))
        previous = planning_factor[n - 1] if n > 0 else None
        predicted.append(own * previous if own is not None and previous is not None else None)
    return Forecast(
        avg_capacity=avg_capacity,
        avg_velocity=avg_velocity,
        planning_factor=planning_factor,
        predicted_velocity=predicted,
    )


# ── ratios ───────────────────────────────────────────────────────────────────


def ratio(numerator: float | None, denominator: float | None) -> float | None:
    """``numerator ÷ denominator``, or None when either is unknown or the divisor is not positive."""
    if numerator is None or denominator is None or denominator <= 0:
        return None
    return numerator / denominator


def _pd_total(
    projects: Sequence[ProjectTotalsInput],
    available_pd: Sequence[float | None],
    points_of: Callable[[ProjectTotalsInput], Sequence[float | None] | None],
) -> list[float | None]:
    """Σ over projects with a factor of their points ÷ ``units_per_pd``, per column.

    A project counts only when ``in_pd_total`` (not ``manual``), its factor is
    positive, and its cell is known. A column no project contributes to, or an
    undated one (no Available), reads None, never 0.
    """
    counted = [p for p in projects if p.in_pd_total and p.units_per_pd > 0]
    totals: list[float | None] = []
    for index, available in enumerate(available_pd):
        total: float | None = None
        if available is not None:
            for project in counted:
                points = points_of(project)
                cell = points[index] if points is not None else None
                if cell is not None:
                    total = (total or 0.0) + cell / project.units_per_pd
        totals.append(total)
    return totals


def team_totals(
    projects: Sequence[ProjectTotalsInput], available_pd: Sequence[float | None]
) -> TeamTotals:
    """The team rows, in PD: achieved, effort, and both Realised (forecast §3.6).

    Each project's points convert through its own ``units_per_pd`` before they
    are summed, since points of different projects do not add up.
    """
    achieved_pd = _pd_total(projects, available_pd, lambda p: p.achieved)
    effort_pd = _pd_total(projects, available_pd, lambda p: p.effort)
    return TeamTotals(
        achieved_pd=achieved_pd,
        available_pd=list(available_pd),
        realised=[ratio(a, pd) for a, pd in zip(achieved_pd, available_pd, strict=True)],
        effort_pd=effort_pd,
        realised_of_effort=[ratio(a, e) for a, e in zip(achieved_pd, effort_pd, strict=True)],
    )
