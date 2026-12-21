"""Loading assignments and their dated allocations, and writing their member lists.

spec/teams.md §6.2–§6.3, ADR 0009, ADR 0010, ADR 0020. The arithmetic lives in
``allocation_timeline``, which is pure; this module is its database side — the
rows in, the dataclasses out — plus the per-member load the over-allocation
warning reads.

The member rows are deleted by hand wherever a member or an assignment goes —
:func:`forget_members` and :func:`forget_assignments` are those two places —
though the foreign keys would cascade them too (ADR 0022).
"""

from __future__ import annotations

from collections.abc import Sequence
from datetime import date, datetime, timedelta

from fastapi import HTTPException, status
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.sprint import SprintTeamAvailable
from app.models.team import (
    TeamMember,
    TeamProject,
    TeamProjectAllocation,
    TeamProjectAllocationMember,
    TeamProjectAreaPath,
)
from app.schemas.team import MemberLoad, MemberShare, UpcomingOverload
from app.services.allocation_timeline import (
    Allocation,
    Assignment,
    Scope,
    change_dates,
    in_force_on,
    share_for,
)
from app.services.team_capacity import (
    Share,
    pattern_version_from_row,
    resolve_version,
)


def allocation_from_row(row: TeamProjectAllocation) -> Allocation:
    """One stored version as the timeline sees it. Needs ``members`` loaded."""
    overrides: dict[str, Share] = {}
    for member in row.members:
        if member.share_days is not None:
            overrides[member.member_id] = Share(days=member.share_days)
        elif member.share_pct is not None:
            overrides[member.member_id] = Share(pct=member.share_pct)
    return Allocation(
        system_id=row.system_id,
        effective_from=row.effective_from,
        share_pct=row.share_pct,
        share_days=row.share_days,
        remaining=row.share_remaining,
        all_members=row.all_members,
        member_ids=frozenset(m.member_id for m in row.members),
        overrides=overrides,
        note=row.note,
    )


def assignment_from_row(row: TeamProject) -> Assignment:
    """An assignment as the timeline sees it. Needs ``allocations.members`` loaded."""
    return Assignment(
        system_id=row.system_id,
        project_id=row.project_id,
        active_from=row.active_from,
        active_to=row.active_to,
        allocations=tuple(
            allocation_from_row(a) for a in sorted(row.allocations, key=lambda a: a.effective_from)
        ),
    )


def member_shares_response(scope: Scope, member_order: Sequence[str]) -> list[MemberShare]:
    """The overrides as the API returns them, in the team's display order."""
    return [
        MemberShare(
            member_id=member_id,
            share_pct=scope.overrides[member_id].pct,
            share_days=scope.overrides[member_id].days,
        )
        for member_id in member_order
        if member_id in scope.overrides
    ]


async def check_scope(
    db: AsyncSession,
    team_id: str,
    all_members: bool,
    member_ids: Sequence[str],
    member_shares: Sequence[MemberShare] = (),
) -> None:
    """Refuse a scope before anything is written.

    Every listed id must be a member of the team — a 422 naming the strangers
    otherwise, never a silent drop: a scope that quietly lost someone would
    understate a project with nothing to say why.
    """
    if all_members and member_ids:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={
                "error": "SCOPE_CONFLICT",
                "message": "Either count all members or list some — not both.",
            },
        )
    shared = [share.member_id for share in member_shares]
    if len(shared) != len(set(shared)):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={
                "error": "DUPLICATE_MEMBER_SHARE",
                "message": "A member can have only one share of their own per project.",
            },
        )
    wanted = set(member_ids) | set(shared)
    if wanted:
        known = set(
            (
                await db.execute(
                    select(TeamMember.system_id).where(
                        TeamMember.team_id == team_id,
                        TeamMember.system_id.in_(wanted),
                    )
                )
            ).scalars().all()
        )
        strangers = sorted(wanted - known)
        if strangers:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail={
                    "error": "UNKNOWN_MEMBER",
                    "message": "Only members of this team can count for its projects.",
                    "member_ids": strangers,
                },
            )


def set_members(
    allocation: TeamProjectAllocation,
    all_members: bool,
    member_ids: Sequence[str],
    member_shares: Sequence[MemberShare] = (),
) -> None:
    """Replace a version's scope and member shares. Validate with :func:`check_scope` first.

    A member with a share of their own is listed — and so counted — even when a
    scoped version's ``member_ids`` leaves them out: giving someone a share in a
    project is saying they work on it. Needs ``members`` loaded; the caller commits.
    """
    overrides = {share.member_id: share for share in member_shares}
    listed = set(overrides) if all_members else set(member_ids) | set(overrides)
    allocation.all_members = all_members
    allocation.members = [
        TeamProjectAllocationMember(
            member_id=member_id,
            share_pct=overrides[member_id].share_pct if member_id in overrides else None,
            share_days=overrides[member_id].share_days if member_id in overrides else None,
        )
        for member_id in sorted(listed)
    ]


async def forget_members(db: AsyncSession, member_ids: Sequence[str]) -> None:
    """Drop deleted members from every allocation.

    A version left with nobody listed stays scoped, and counts zero. That is the
    point of ``all_members`` being a flag (ADR 0009).
    """
    if member_ids:
        await db.execute(
            delete(TeamProjectAllocationMember).where(
                TeamProjectAllocationMember.member_id.in_(member_ids)
            )
        )


async def forget_assignments(db: AsyncSession, assignment_ids: Sequence[str]) -> None:
    """Delete the allocation history, area paths and Available rows of assignments about
    to be deleted. The sprints' totals are left as they stand."""
    if not assignment_ids:
        return
    await db.execute(
        delete(TeamProjectAreaPath).where(TeamProjectAreaPath.team_project_id.in_(assignment_ids))
    )
    await db.execute(
        delete(SprintTeamAvailable).where(SprintTeamAvailable.team_project_id.in_(assignment_ids))
    )
    allocation_ids = select(TeamProjectAllocation.system_id).where(
        TeamProjectAllocation.team_project_id.in_(assignment_ids)
    )
    await db.execute(
        delete(TeamProjectAllocationMember).where(
            TeamProjectAllocationMember.allocation_id.in_(allocation_ids)
        )
    )
    await db.execute(
        delete(TeamProjectAllocation).where(
            TeamProjectAllocation.team_project_id.in_(assignment_ids)
        )
    )


def contracted_days_on(member: TeamMember, day: date) -> float:
    """The days a week *member*'s contract owes on *day*.

    Before the first version starts the first one holds, as in the engine: the
    earliest version extends backwards (§3.3). Needs ``pattern_versions`` loaded.
    """
    versions = sorted(member.pattern_versions, key=lambda v: v.effective_from)
    if not versions:
        return 0.0
    return pattern_version_from_row(resolve_version(versions, day)).contracted_days


def member_loads(
    members: Sequence[TeamMember],
    assignments: Sequence[Assignment],
    on: date,
) -> list[MemberLoad]:
    """Each member's load on *on* over the projects that count them, in member order.

    This is what "over-allocated" means once a share can be per member and in
    days (§6.3.3): Anna on X for 2 days and on Y at 60% is 2 + 3 = 5 of her 5
    days, 100%. Only the allocations in force on *on* are read, and only for
    projects served that day (ADR 0020). A remaining project takes what the
    others leave, so it brings a load up to 100% and never past it;
    ``remaining_days`` is that leftover, reported whether or not a project takes
    it. Days convert against the contract in force on *on*. Only members whose
    capacity is spent anywhere are listed — not those tracked for absences only
    (§3.2), and not those whose membership has already ended. ``pattern_versions``
    must be loaded.
    """
    entries = list(in_force_on(assignments, on).values())
    loads: list[MemberLoad] = []
    for member in members:
        if not member.counts_towards_capacity:
            continue
        if member.active_to is not None and member.active_to < on:
            continue
        contracted = contracted_days_on(member, on)
        days = _booked_days(member.system_id, contracted, entries)
        fixed = _booked_days(
            member.system_id, contracted, [e for e in entries if not e[0].remaining]
        )
        loads.append(
            MemberLoad(
                member_id=member.system_id,
                name=member.name,
                share_pct=round(_load_pct(days, contracted), 1),
                days_per_week=round(days, 2),
                contracted_days=contracted,
                remaining_days=round(max(0.0, contracted - fixed), 2),
            )
        )
    return loads


def upcoming_overloads(
    members: Sequence[TeamMember],
    assignments: Sequence[Assignment],
    today: date,
) -> list[UpcomingOverload]:
    """Members who will be over 100% on a later date though they are not today.

    "From 01.03.2027 Dario is at 120%": a load can only change on a date where
    an allocation, a period or a contract changes, so those are the only dates
    looked at. Each member is reported once, on the first such date.
    """
    dates = set(d for d in change_dates(assignments) if d > today)
    for member in members:
        dates.update(v.effective_from for v in member.pattern_versions if v.effective_from > today)
    over_now = {
        load.member_id for load in member_loads(members, assignments, today) if load.share_pct > 100
    }
    reported: set[str] = set()
    found: list[UpcomingOverload] = []
    for day in sorted(dates):
        for load in member_loads(members, assignments, day):
            if load.share_pct <= 100 or load.member_id in over_now | reported:
                continue
            reported.add(load.member_id)
            found.append(
                UpcomingOverload(
                    member_id=load.member_id,
                    name=load.name,
                    from_date=day,
                    share_pct=load.share_pct,
                )
            )
    return found


def _booked_days(
    member_id: str,
    contracted: float,
    entries: Sequence[tuple[Allocation, Scope]],
) -> float:
    """Σ over the allocations counting the member, each share expressed in days."""
    days = 0.0
    for allocation, scope in entries:
        share = share_for(allocation, scope, member_id)
        if share is not None:
            days += _share_days(share, contracted)
    return days


def _share_days(share: Share, contracted: float) -> float:
    """A share in days a week against *contracted*; a remainder never below nothing."""
    if share.remaining_of is not None:
        return max(0.0, contracted - sum(_share_days(o, contracted) for o in share.remaining_of))
    if share.days is not None:
        return share.days
    return contracted * (share.pct or 0) / 100


def _load_pct(days: float, contracted: float) -> float:
    if contracted > 0:
        return days / contracted * 100
    # Nothing contracted: any booking at all is more than they have.
    return 0.0 if days == 0 else 100.0 + days * 100


def _write_values(row: TeamProjectAllocation, allocation: Allocation) -> None:
    """Copy a planned version's date, values and member list onto its row."""
    row.effective_from = allocation.effective_from
    row.share_pct = allocation.share_pct
    row.share_days = allocation.share_days
    row.share_remaining = allocation.remaining
    row.all_members = allocation.all_members or allocation.remaining
    row.note = allocation.note
    shares = [
        MemberShare(member_id=member_id, share_pct=share.pct, share_days=share.days)
        for member_id, share in sorted(allocation.overrides.items())
    ]
    listed = sorted(allocation.member_ids - set(allocation.overrides))
    set_members(row, row.all_members, listed, shares)


async def store_assignment(
    db: AsyncSession, row: TeamProject, planned: Assignment, now: datetime
) -> bool:
    """Make *row* and its allocation rows say what *planned* says. Returns whether anything moved.

    Versions the plan dropped are deleted and **flushed first**: a re-dated
    version may land on the date a dropped one held, and the unique index on
    (assignment, date) must not see both at once. Needs ``allocations.members``
    loaded. The caller commits.
    """
    changed = False
    if (row.active_from, row.active_to) != (planned.active_from, planned.active_to):
        row.active_from, row.active_to = planned.active_from, planned.active_to
        changed = True
    current = {a.system_id: a for a in row.allocations}
    wanted = {a.system_id for a in planned.allocations if a.system_id}
    for system_id, stale in current.items():
        if system_id not in wanted:
            row.allocations.remove(stale)
            changed = True
    await db.flush()
    stored = {a.system_id: allocation_from_row(a) for a in row.allocations}
    # Re-dated rows go through a date nobody holds first, so two versions swapping
    # or shifting past each other never meet on one date mid-flush.
    moving = [
        a for a in planned.allocations
        if a.system_id and stored[a.system_id].effective_from != a.effective_from
    ]
    for offset, planned_version in enumerate(moving):
        current[planned_version.system_id].effective_from = date.min + timedelta(days=offset)
    if moving:
        await db.flush()
    for planned_version in planned.allocations:
        if not planned_version.system_id:
            version_row = TeamProjectAllocation(effective_from=planned_version.effective_from)
            version_row.members = []
            _write_values(version_row, planned_version)
            row.allocations.append(version_row)
            changed = True
            continue
        if stored[planned_version.system_id] == planned_version and planned_version not in moving:
            continue
        version_row = current[planned_version.system_id]
        _write_values(version_row, planned_version)
        version_row.modified_at = now
        changed = True
    if changed:
        row.modified_at = now
    return changed
