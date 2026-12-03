"""Planning a change to a team's assignments, before anything is written (ADR 0020).

Every change the Projects tab and the MCP tools can make — a new allocation
version, an edit or re-date of one, a delete, a new period, ending one project
and continuing with the next — is first **planned** here: applied to the
timeline in memory, checked against the rules, and returned as the team's
assignments as they would be. The preview computes the capacity report over
that plan; the write stores that plan. One function for both is what makes a
change that previews cleanly one the write accepts, with the same figures.

Pure: dataclasses in, dataclasses out. Rule breaches raise ``VersionRuleError``,
which the routes turn into a 409.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, field, replace
from datetime import date

from app.schemas.team import (
    MAX_ALLOCATION_VERSIONS,
    AllocationChange,
    AllocationChangeAdd,
    AllocationChangeContinue,
    AllocationChangeDelete,
    AllocationChangeEdit,
    AllocationChangePeriod,
    MemberShare,
)
from app.services.allocation_timeline import (
    SINCE_EVER,
    Allocation,
    Assignment,
    clamp,
    remaining_clash,
)
from app.services.date_format import fmt_date
from app.services.dated_versions import (
    DATE_TAKEN,
    VersionRuleError,
    check_delete,
    on_date,
    ordered,
)
from app.services.team_capacity import Share

OUTSIDE_PERIOD = "ALLOCATION_OUTSIDE_PERIOD"
REMAINING_TAKEN = "REMAINING_TAKEN"
VERSION_LIMIT = "ALLOCATION_VERSION_LIMIT_REACHED"
ENDS_BEFORE_START = "PERIOD_ENDS_BEFORE_START"
ALLOCATION_DATE_TAKEN = "ALLOCATION_VERSION_DATE_TAKEN"

#: The id a planned version carries until the write gives it one.
NEW = ""


def overrides_of(member_shares: Sequence[MemberShare]) -> dict[str, Share]:
    return {
        s.member_id: Share(days=s.share_days) if s.share_days is not None else Share(pct=s.share_pct)
        for s in member_shares
    }


def allocation_of(
    effective_from: date,
    *,
    share_pct: int,
    share_days: float | None,
    all_members: bool,
    member_ids: Sequence[str],
    member_shares: Sequence[MemberShare],
    remaining: bool,
    note: str | None,
    system_id: str = NEW,
) -> Allocation:
    """A whole allocation from the fields a form sends.

    A member with a share of their own is listed — and so counted — even when a
    scoped version's ``member_ids`` leaves them out: giving someone a share in a
    project is saying they work on it. The remainder is the whole team's, so it
    carries no share, scope or member shares.
    """
    if remaining:
        return Allocation(system_id=system_id, effective_from=effective_from, remaining=True, note=note)
    overrides = overrides_of(member_shares)
    listed = set(overrides) if all_members else set(member_ids) | set(overrides)
    return Allocation(
        system_id=system_id,
        effective_from=effective_from,
        share_pct=share_pct,
        share_days=share_days,
        all_members=all_members,
        member_ids=frozenset(listed),
        overrides=overrides,
        note=note,
    )


@dataclass(frozen=True)
class Edit:
    """A partial change to one version's values; None leaves a field as it is."""

    share_pct: int | None = None
    share_days: float | None = None
    all_members: bool | None = None
    member_ids: Sequence[str] | None = None
    member_shares: Sequence[MemberShare] | None = None
    remaining: bool | None = None
    note: str | None = None
    note_given: bool = False

    @property
    def touches_values(self) -> bool:
        return any(
            value is not None
            for value in (
                self.share_pct, self.share_days, self.all_members, self.member_ids,
                self.member_shares, self.remaining,
            )
        ) or self.note_given


def merged(current: Allocation, edit: Edit) -> Allocation:
    """*current* with *edit* applied, by the rules the Edit dialog has always had.

    The scope and the member shares are replaced as a whole, but each half only
    when given: member shares alone keep who is counted, and a scope alone keeps
    everyone's own share. Setting either unit of the share replaces the other.
    Taking the remainder drops any scope; giving a share or a scope ends it.
    """
    note = edit.note if edit.note_given else current.note
    if edit.remaining:
        return Allocation(
            system_id=current.system_id, effective_from=current.effective_from,
            share_pct=current.share_pct, remaining=True, note=note,
        )
    scope_given = edit.all_members is not None or edit.member_ids is not None
    # member_ids alone means "only these"; all_members alone means everyone.
    all_members = bool(edit.all_members) if scope_given else current.all_members
    listed_before = (
        frozenset() if current.all_members else current.member_ids - set(current.overrides)
    )
    member_ids = set(edit.member_ids or []) if scope_given else set(listed_before)
    overrides = (
        overrides_of(edit.member_shares) if edit.member_shares is not None else dict(current.overrides)
    )
    share_pct, share_days = current.share_pct, current.share_days
    if edit.share_pct is not None:
        share_pct, share_days = edit.share_pct, None
    if edit.share_days is not None:
        share_days = edit.share_days
    ends_remaining = (
        edit.remaining is False
        or edit.share_pct is not None
        or edit.share_days is not None
        or scope_given
        or edit.member_shares is not None
    )
    listed = set(overrides) if all_members else member_ids | set(overrides)
    return Allocation(
        system_id=current.system_id,
        effective_from=current.effective_from,
        share_pct=share_pct,
        share_days=share_days,
        remaining=current.remaining and not ends_remaining,
        all_members=all_members,
        member_ids=frozenset(listed),
        overrides=overrides,
        note=note,
    )


@dataclass(frozen=True)
class NewAssignment:
    """An assignment the plan creates: end-and-continue's next project."""

    project_id: str
    available_source: str
    units_per_pd: float


@dataclass
class Plan:
    """The team's assignments once the change is made, and what the change does on the way."""

    after: list[Assignment]
    # The version an add onto a taken date overwrites.
    replaces_version_id: str | None = None
    # Versions a period change leaves entirely outside the period.
    deletes_version_ids: list[str] = field(default_factory=list)
    created: NewAssignment | None = None


def _check_inside(assignment: Assignment, on: date) -> None:
    if on < SINCE_EVER:
        raise VersionRuleError(
            OUTSIDE_PERIOD, f"An allocation cannot start before {fmt_date(SINCE_EVER)}."
        )
    if assignment.active_from is not None and on < assignment.active_from:
        raise VersionRuleError(
            OUTSIDE_PERIOD,
            f"The team serves this project from {fmt_date(assignment.active_from)}: an "
            "allocation cannot start before that. Change the period first.",
        )
    if assignment.active_to is not None and on > assignment.active_to:
        raise VersionRuleError(
            OUTSIDE_PERIOD,
            f"The team serves this project until {fmt_date(assignment.active_to)}: an "
            "allocation cannot start after that. Change the period first.",
        )


def with_period(
    assignment: Assignment, active_from: date | None, active_to: date | None
) -> tuple[Assignment, list[str]]:
    """The assignment over a new period, and the versions that fall outside it.

    A version starting after the new end would never apply, so it goes — the
    dialog warns first (ADR 0020). So does one superseded before the new start
    by a later one; the version in force on the new start is moved onto it, so
    the history begins where the period does. The earliest version is never
    lost: something has to define the beginning (ADR 0019).
    """
    if active_from is not None and active_to is not None and active_to < active_from:
        raise VersionRuleError(ENDS_BEFORE_START, "The period cannot end before it starts.")
    chain = list(ordered(assignment.allocations))
    kept = [
        v for index, v in enumerate(chain)
        if index == 0 or active_to is None or v.effective_from <= active_to
    ]
    start = active_from or SINCE_EVER
    in_force = 0
    for index, v in enumerate(kept):
        if v.effective_from <= start:
            in_force = index
    kept = kept[in_force:]
    kept[0] = replace(kept[0], effective_from=start)
    dropped = [v.system_id for v in chain if v.system_id not in {k.system_id for k in kept}]
    return (
        replace(assignment, active_from=active_from, active_to=active_to, allocations=tuple(kept)),
        dropped,
    )


def _check_clash(after: Sequence[Assignment], names: dict[str, str], changing: str) -> None:
    """Refuse a plan where two projects take the remainder on one date, naming the holder."""
    clash = remaining_clash(after)
    if clash is None:
        return
    holder = clash.second if clash.first.project_id == changing else clash.first
    when = "" if clash.on is None else f" on {fmt_date(clash.on)}"
    name = names.get(holder.project_id)
    who = f"'{name}'" if name else "Another project"
    raise VersionRuleError(
        REMAINING_TAKEN,
        f"{who} already takes the remaining capacity"
        f"{when}. Only one project of a team can at a time — give it a share of its own there "
        "first.",
        {"project_id": holder.project_id},
    )


def plan_change(
    assignments: Sequence[Assignment],
    target_project_id: str,
    change: AllocationChange,
    names: dict[str, str],
) -> Plan:
    """The team's assignments with *change* applied to *target_project_id*'s.

    *names* maps project ids to names, for the messages. Raises
    ``VersionRuleError`` for anything the write would refuse and ``LookupError``
    for a version id the assignment does not have.
    """
    target = next(a for a in assignments if a.project_id == target_project_id)
    extra: Assignment | None = None
    chain = list(ordered(target.allocations))
    plan = Plan(after=[])

    if isinstance(change, AllocationChangeAdd):
        _check_inside(target, change.effective_from)
        replaced = on_date(chain, change.effective_from)
        if replaced is None and len(chain) >= MAX_ALLOCATION_VERSIONS:
            raise VersionRuleError(
                VERSION_LIMIT,
                f"An assignment holds at most {MAX_ALLOCATION_VERSIONS} allocation versions.",
            )
        new = allocation_of(
            change.effective_from,
            share_pct=change.share_pct, share_days=change.share_days,
            all_members=change.all_members, member_ids=change.member_ids,
            member_shares=change.member_shares, remaining=change.remaining, note=change.note,
            system_id=replaced.system_id if replaced is not None else NEW,
        )
        plan.replaces_version_id = replaced.system_id if replaced is not None else None
        kept = [v for v in chain if v is not replaced]
        updated = replace(target, allocations=tuple(ordered([*kept, new])))

    elif isinstance(change, AllocationChangeEdit):
        version = _find(chain, change.version_id)
        on = change.effective_from or version.effective_from
        if on != version.effective_from:
            if on_date(chain, on) is not None:
                raise VersionRuleError(
                    ALLOCATION_DATE_TAKEN, f"Another version already starts on {fmt_date(on)}."
                )
            _check_inside(target, on)
        edit = Edit(
            share_pct=change.share_pct, share_days=change.share_days,
            all_members=change.all_members, member_ids=change.member_ids,
            member_shares=change.member_shares, remaining=change.remaining,
            note=change.note, note_given="note" in change.model_fields_set,
        )
        edited = replace(merged(version, edit), effective_from=on)
        updated = replace(
            target,
            allocations=tuple(ordered([edited if v is version else v for v in chain])),
        )

    elif isinstance(change, AllocationChangeDelete):
        version = _find(chain, change.version_id)
        check_delete(chain, version, what="allocation version")
        updated = replace(target, allocations=tuple(v for v in chain if v is not version))

    elif isinstance(change, AllocationChangePeriod):
        updated, plan.deletes_version_ids = with_period(
            target, change.active_from, change.active_to
        )

    else:
        assert isinstance(change, AllocationChangeContinue)
        if target.active_from is not None and change.ends_on < target.active_from:
            raise VersionRuleError(
                ENDS_BEFORE_START,
                f"This project is served from {fmt_date(target.active_from)}: it cannot end "
                "before that.",
            )
        updated, plan.deletes_version_ids = with_period(target, target.active_from, change.ends_on)
        extra = (
            Assignment(
                system_id=NEW,
                project_id=change.project_id,
                active_from=change.starts_on,
                allocations=(
                    allocation_of(
                        change.starts_on,
                        share_pct=change.share_pct, share_days=change.share_days,
                        all_members=change.all_members, member_ids=change.member_ids,
                        member_shares=change.member_shares, remaining=change.remaining,
                        note=change.note,
                    ),
                ),
            )
        )
        plan.created = NewAssignment(
            project_id=change.project_id,
            available_source=change.available_source,
            units_per_pd=change.units_per_pd,
        )

    plan.after = [updated if a.project_id == target_project_id else a for a in assignments]
    if extra is not None:
        plan.after.append(extra)
    _check_clash(plan.after, names, extra.project_id if extra is not None else target_project_id)
    return plan


def plan_assign(
    assignments: Sequence[Assignment], new: Assignment, names: dict[str, str]
) -> list[Assignment]:
    """The team's assignments with a newly assigned project, checked."""
    after = [*assignments, new]
    _check_clash(after, names, new.project_id)
    return after


def version_on(assignment: Assignment, day: date) -> Allocation:
    """The version the Edit dialog edits for *day*: the one in force, clamped into the period."""
    return assignment.allocation_on(clamp(assignment, day))


def _find(chain: Sequence[Allocation], version_id: str) -> Allocation:
    found = next((v for v in chain if v.system_id == version_id), None)
    if found is None:
        raise LookupError(version_id)
    return found


__all__ = [
    "ALLOCATION_DATE_TAKEN",
    "DATE_TAKEN",
    "NEW",
    "Edit",
    "Plan",
    "VersionRuleError",
    "allocation_of",
    "merged",
    "plan_assign",
    "plan_change",
    "version_on",
    "with_period",
]
