"""Who a project's capacity comes from, how much of each of them it gets, and when.

spec/teams.md §6.2–§6.3, ADR 0009 (scopes), ADR 0010 (shares in days and per
member), ADR 0012 (the remaining capacity) and ADR 0020 (dated allocations).

Everything here is pure: plain data in, figures out. ``assignment_scope`` loads
the rows and turns them into these dataclasses.

**An assignment runs for a period, and its allocation is dated.** The period is
``active_from`` – ``active_to``, both inclusive and both optional. Inside it the
allocation is a history of versions that follow the dated-version rules of
ADR 0019: a version holds from its start date until the day before the next one,
and the earliest also holds for every date before it. Outside the period the
team does not feed the project at all.

**A window is cut into segments wherever anything changes.** A sprint that
straddles the end of a period, or a new version, or the start of another
project's period, is computed as the sum of its pieces, each with the
allocations in force then. The other projects matter because the remaining
project takes what *they* leave on each day. Every consumer — the Capacity view,
the push, staleness, the preview — asks through :func:`project_window`, so they
cannot disagree about which allocation a day falls under.

An assignment counts either **the whole team** (``all_members``) or **only the
members listed**. Each counted member then gives the project a **share**: the
version's own, or one of their own. A share is a percentage or **days a week**,
and days are a fraction of the member's own contract, taken per pattern version
by the engine (:func:`app.services.team_capacity.shared_person_days`).
"""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Literal, Protocol

from app.services.team_capacity import (
    Member,
    MemberCapacity,
    Share,
    resolve_version,
    shared_person_days,
)

#: The date the earliest version of an assignment served "since ever" starts on.
#: The earliest version holds before its date anyway (ADR 0019), so for such an
#: assignment the date carries no meaning — but it must come before any date a
#: later version can be given, or adding "from 01.07" to an assignment made on
#: 30.08 would make the new version the earliest and turn the history around.
#: Shown as "since ever", never as a date.
SINCE_EVER = date(2000, 1, 1)


class Shared(Protocol):
    """What :func:`share_for` reads of an allocation: its own share."""

    @property
    def share_pct(self) -> int: ...

    @property
    def share_days(self) -> float | None: ...


@dataclass(frozen=True)
class Scope:
    """Who an allocation counts, and which of them have a share of their own.

    ``member_ids`` is every listed member of a scoped allocation — the ones it
    counts. On one counting everyone it is empty, and members appear only in
    ``overrides``.

    ``remaining_from`` is set only on the remaining project: the team's other
    allocations in force on the same day, whose shares the remainder is left by.
    """

    all_members: bool
    member_ids: frozenset[str]
    overrides: Mapping[str, Share] = field(default_factory=dict)
    remaining_from: tuple[tuple[Shared, Scope], ...] | None = None

    def counts_for(self, member_id: str) -> bool:
        return self.all_members or member_id in self.member_ids


EVERYONE = Scope(all_members=True, member_ids=frozenset())


@dataclass(frozen=True)
class Allocation:
    """One dated version of how much of the team a project gets."""

    system_id: str
    effective_from: date
    share_pct: int = 100
    share_days: float | None = None
    remaining: bool = False
    all_members: bool = True
    # Every listed member: the ones counted when ``all_members`` is off, and the
    # ones with a share of their own either way.
    member_ids: frozenset[str] = frozenset()
    overrides: Mapping[str, Share] = field(default_factory=dict)
    note: str | None = None

    @property
    def scope(self) -> Scope:
        """The stored scope; a remaining project's is built per day (:func:`in_force_on`)."""
        return Scope(
            all_members=self.all_members,
            member_ids=frozenset() if self.all_members else self.member_ids,
            overrides=self.overrides,
        )

    def values(self) -> tuple[object, ...]:
        """What the version says, without its date or note: the test for "same as previous"."""
        return (
            self.share_pct if self.share_days is None and not self.remaining else None,
            self.share_days if not self.remaining else None,
            self.remaining,
            self.all_members or self.remaining,
            frozenset() if self.all_members or self.remaining else self.member_ids,
            tuple(sorted(self.overrides.items())) if not self.remaining else (),
        )


def same_allocation(a: Allocation, b: Allocation) -> bool:
    return a.values() == b.values()


@dataclass(frozen=True)
class Assignment:
    """A team's assignment to one project: its period and its allocation history."""

    system_id: str
    project_id: str
    # Ascending by effective_from, never empty.
    allocations: tuple[Allocation, ...]
    active_from: date | None = None
    active_to: date | None = None

    def active_on(self, day: date) -> bool:
        if self.active_from is not None and day < self.active_from:
            return False
        return not (self.active_to is not None and day > self.active_to)

    def overlaps(self, start: date, end: date) -> bool:
        if self.active_from is not None and end < self.active_from:
            return False
        return not (self.active_to is not None and start > self.active_to)

    def allocation_on(self, day: date) -> Allocation:
        return resolve_version(self.allocations, day)


def clamp(assignment: Assignment, day: date) -> date:
    """*day*, moved into the assignment's period when it falls outside it.

    What "the allocation as of a date" means for a project not served on that
    date: its first allocation before the period, its last one after.
    """
    if assignment.active_from is not None and day < assignment.active_from:
        return assignment.active_from
    if assignment.active_to is not None and day > assignment.active_to:
        return assignment.active_to
    return day


def allocations_between(
    assignment: Assignment, start: date, end: date
) -> list[tuple[date, Allocation]]:
    """The versions in force on a served day of ``[start, end]``, in order.

    Each comes with the first such day: the window's (or the period's) start for
    the version already in force there, its own start for the ones after. Empty
    when the assignment serves none of the window.
    """
    first = start if assignment.active_from is None else max(start, assignment.active_from)
    last = end if assignment.active_to is None else min(end, assignment.active_to)
    if first > last:
        return []
    found = [(first, assignment.allocation_on(first))]
    found += [(a.effective_from, a) for a in assignment.allocations if first < a.effective_from <= last]
    return found


# ── shares ───────────────────────────────────────────────────────────────────


def assignment_share(allocation: Shared) -> Share:
    """The allocation's own share: days a week when entered that way (§6.3.2)."""
    if allocation.share_days is not None:
        return Share(days=allocation.share_days)
    return Share(pct=allocation.share_pct)


def share_for(allocation: Shared, scope: Scope, member_id: str) -> Share | None:
    """What part of *member_id* the project gets, or None when it does not count them."""
    if not scope.counts_for(member_id):
        return None
    if scope.remaining_from is not None:
        others = (share_for(other, other_scope, member_id) for other, other_scope in scope.remaining_from)
        return Share(remaining_of=tuple(share for share in others if share is not None))
    return scope.overrides.get(member_id) or assignment_share(allocation)


def is_uniform_pct(allocation: Shared, scope: Scope) -> bool:
    """True when every counted member gives the same percentage.

    Then the project's PD is the counted members' PD × share, the arithmetic
    there was before shares could vary — kept as the path for that case so its
    numbers do not move by a float's last digit.
    """
    return allocation.share_days is None and not scope.overrides and scope.remaining_from is None


def project_person_days(
    allocation: Shared,
    scope: Scope,
    members: Sequence[Member],
    capacities: Mapping[str, MemberCapacity],
    normal_day_hours: float,
) -> float:
    """The PD a project gets over one window: Σ of each counted member's share.

    *capacities* holds that window's figures by member id. Members who count
    towards no capacity at all (§3.2) give nothing, whatever their share.
    """
    total = 0.0
    for member in members:
        if not member.counts_towards_capacity:
            continue
        share = share_for(allocation, scope, member.member_id)
        capacity = capacities.get(member.member_id)
        if share is None or capacity is None:
            continue
        total += shared_person_days(member, capacity, share, normal_day_hours)
    return total


# ── the timeline ─────────────────────────────────────────────────────────────


def in_force_on(
    assignments: Sequence[Assignment], day: date
) -> dict[str, tuple[Allocation, Scope]]:
    """Each assignment active on *day*, with the allocation and scope in force then.

    A remaining project's scope carries the team's other allocations in force on
    the same day, so the remainder is worked out from what everything else takes
    *then* — a project whose period has ended leaves its share behind.
    """
    active = {a.system_id: a.allocation_on(day) for a in assignments if a.active_on(day)}
    fixed = sorted(
        ((sid, alloc) for sid, alloc in active.items() if not alloc.remaining),
        key=lambda pair: pair[0],
    )
    result: dict[str, tuple[Allocation, Scope]] = {}
    for system_id, allocation in active.items():
        if allocation.remaining:
            scope = Scope(
                all_members=True,
                member_ids=frozenset(),
                remaining_from=tuple((other, other.scope) for _, other in fixed),
            )
        else:
            scope = allocation.scope
        result[system_id] = (allocation, scope)
    return result


def change_dates(assignments: Sequence[Assignment]) -> list[date]:
    """Every date on which some project's allocation, or whether it is served, changes.

    The earliest version of an assignment changes nothing on its own date — it
    also holds before it — so it is left out.
    """
    dates: set[date] = set()
    for assignment in assignments:
        if assignment.active_from is not None:
            dates.add(assignment.active_from)
        if assignment.active_to is not None and assignment.active_to < date.max:
            dates.add(assignment.active_to + timedelta(days=1))
        dates.update(a.effective_from for a in assignment.allocations[1:])
    return sorted(dates)


def segments(
    assignments: Sequence[Assignment], start: date, end: date
) -> list[tuple[date, date]]:
    """``[start, end]`` cut at every change date inside it, as inclusive pieces."""
    cuts = [d for d in change_dates(assignments) if start < d <= end]
    pieces: list[tuple[date, date]] = []
    current = start
    for cut in cuts:
        pieces.append((current, cut - timedelta(days=1)))
        current = cut
    pieces.append((current, end))
    return pieces


#: Every member's capacity over an inclusive window, by member id.
CapacityOver = Callable[[date, date], Mapping[str, MemberCapacity]]

Coverage = Literal["full", "part", "none"]


@dataclass(frozen=True)
class ProjectWindow:
    """What a project gets of the team over one window."""

    person_days: float
    # The counted members' own PD, before any share: the "team PD" a push reviews.
    counted_person_days: float
    coverage: Coverage
    # How many allocation versions applied inside the window.
    allocations: int


def project_window(
    assignment: Assignment,
    assignments: Sequence[Assignment],
    members: Sequence[Member],
    normal_day_hours: float,
    start: date,
    end: date,
    capacity_over: CapacityOver,
) -> ProjectWindow:
    """The PD *assignment*'s project gets over ``[start, end]``, piece by piece.

    *assignments* is every assignment of the team, *assignment* included: a
    remaining project's figure depends on the others. A window the project is
    not served in at all reads ``coverage="none"`` and 0 — callers show "not
    assigned" rather than the zero.
    """
    total = 0.0
    counted = 0.0
    used: set[str] = set()
    covered = 0
    pieces = segments(assignments, start, end)
    for piece_start, piece_end in pieces:
        entry = in_force_on(assignments, piece_start).get(assignment.system_id)
        if entry is None:
            continue
        covered += 1
        allocation, scope = entry
        used.add(allocation.system_id)
        capacities = capacity_over(piece_start, piece_end)
        scoped_pd = 0.0
        for member in members:
            capacity = capacities.get(member.member_id)
            if member.counts_towards_capacity and capacity and scope.counts_for(member.member_id):
                scoped_pd += capacity.person_days
        counted += scoped_pd
        if is_uniform_pct(allocation, scope):
            total += scoped_pd * allocation.share_pct / 100
        else:
            total += project_person_days(allocation, scope, members, capacities, normal_day_hours)
    coverage: Coverage = "part"
    if covered == 0:
        coverage = "none"
    elif covered == len(pieces):
        coverage = "full"
    return ProjectWindow(
        person_days=total, counted_person_days=counted, coverage=coverage, allocations=len(used)
    )


@dataclass(frozen=True)
class Span:
    """The days a change affects, inclusive; None: without limit on that side."""

    start: date | None
    end: date | None


def _state(assignments: Sequence[Assignment], day: date) -> dict[str, tuple[object, ...]]:
    return {
        a.project_id: a.allocation_on(day).values() for a in assignments if a.active_on(day)
    }


def changed_span(before: Sequence[Assignment], after: Sequence[Assignment]) -> Span | None:
    """The days on which any project's allocation, or whether it is served, differs.

    The state can only change at a change date of either timeline, so each piece
    between them is compared once — as ``dated_versions.changed_span`` does for
    one version list. A piece that happens to agree in the middle is inside the
    span: what the user needs is where to look, not a list of holes.
    """
    bounds = sorted(set(change_dates(before)) | set(change_dates(after)))
    starts: list[date | None] = [None, *bounds]
    differing: list[int] = []
    for index, start in enumerate(starts):
        if start is None:
            probe = bounds[0] - timedelta(days=1) if bounds else date(2000, 1, 1)
        else:
            probe = start
        if _state(before, probe) != _state(after, probe):
            differing.append(index)
    if not differing:
        return None
    last = differing[-1]
    end = bounds[last] - timedelta(days=1) if last < len(bounds) else None
    return Span(start=starts[differing[0]], end=end)


@dataclass(frozen=True)
class RemainingClash:
    """Two projects that would both take the remaining capacity from *on*."""

    on: date | None
    first: Assignment
    second: Assignment


def remaining_clash(assignments: Sequence[Assignment]) -> RemainingClash | None:
    """The first date two projects would both take the remainder, if any (ADR 0012).

    A remainder left by another remainder would depend on the order they are
    worked out in, so a team has at most one remaining project on any date. It
    can be a different one on different dates: a handover passes it on.
    """
    probes: list[date | None] = [None, *change_dates(assignments)]
    for probe in probes:
        day = probe
        if day is None:
            dates = change_dates(assignments)
            day = dates[0] - timedelta(days=1) if dates else date(2000, 1, 1)
        taking = [
            a for a in assignments if a.active_on(day) and a.allocation_on(day).remaining
        ]
        if len(taking) > 1:
            first, second = sorted(taking, key=lambda a: a.system_id)[:2]
            return RemainingClash(on=probe, first=first, second=second)
    return None
