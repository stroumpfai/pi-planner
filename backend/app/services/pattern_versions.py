"""Previewing a change to a member's working pattern (teams.md §3.3, ADR 0019).

Every change the Versions drawer offers — add, change date, delete — is shown
before it is made: which days it touches, and how each sprint's capacity for
that member moves. The preview applies the change to the versions in memory and
runs the capacity report twice, as stored and as it would be, so it shows the
numbers the Capacity view will show afterwards and not a second estimate of them.

The rules come from ``dated_versions``, and the preview applies the same checks
as the write: a preview of something the write would refuse is refused too.
"""

from dataclasses import replace

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.team import MemberPatternVersion, Team, TeamMember
from app.schemas import (
    HALF_DAY_FIELDS,
    PatternChange,
    PatternChangeAdd,
    PatternChangeDelete,
    PatternChangePreview,
    PatternPreviewSprint,
)
from app.services.dated_versions import (
    VersionRuleError,
    changed_span,
    check_delete,
    check_redate,
    on_date,
    ordered,
)
from app.services.team_capacity import PatternVersion, pattern_version_from_row
from app.services.team_capacity_report import build_report, load_assignments

# Person-days are floats summed over half-days; anything closer than this is the
# same figure, and listing it as a change would show "8.0 → 8.0".
_PD_TOLERANCE = 1e-9

PatternValues = tuple[tuple[bool, ...], float, float]


def pattern_values(row: object) -> PatternValues:
    """What a version says, without its date or note: the half-days, hours and focus.

    Two versions with equal values compute identically, which is the whole test
    for "same as previous" — the note is for the reader and changes no number.
    """
    return (
        tuple(bool(getattr(row, field)) for field in HALF_DAY_FIELDS),
        float(getattr(row, "hours_per_day")),
        float(getattr(row, "focus")),
    )


def same_pattern(a: object, b: object) -> bool:
    return pattern_values(a) == pattern_values(b)


def _engine_same(a: PatternVersion, b: PatternVersion) -> bool:
    return (a.worked, a.hours_per_day, a.focus) == (b.worked, b.hours_per_day, b.focus)


def _target(rows: list[MemberPatternVersion], version_id: str) -> MemberPatternVersion:
    found = next((v for v in rows if v.system_id == version_id), None)
    if found is None:
        raise LookupError(version_id)
    return found


def apply_change(
    rows: list[MemberPatternVersion], change: PatternChange
) -> tuple[list[PatternVersion], str | None]:
    """The member's versions as the engine sees them once *change* is made.

    Returns the new list and, for an add onto a taken date, the id of the version
    it replaces. Raises ``VersionRuleError`` for what the write would refuse and
    ``LookupError`` for a version id this member does not have.
    """
    if isinstance(change, PatternChangeAdd):
        replaced = on_date(rows, change.effective_from)
        kept = [pattern_version_from_row(v) for v in rows if v is not replaced]
        return [*kept, pattern_version_from_row(change)], (
            replaced.system_id if replaced is not None else None
        )

    target = _target(rows, change.version_id)
    if isinstance(change, PatternChangeDelete):
        check_delete(rows, target, what="working-pattern version")
        return [pattern_version_from_row(v) for v in rows if v is not target], None

    check_redate(rows, target, change.effective_from)
    return [
        replace(pattern_version_from_row(v), effective_from=change.effective_from)
        if v is target
        else pattern_version_from_row(v)
        for v in rows
    ], None


async def preview_change(
    db: AsyncSession, team: Team, member: TeamMember, change: PatternChange
) -> PatternChangePreview:
    rows = ordered(list(member.pattern_versions))
    before = [pattern_version_from_row(v) for v in rows]
    after, replaces = apply_change(rows, change)
    after = ordered(after)

    span = changed_span(before, after, _engine_same)
    base = PatternChangePreview(
        changes_anything=span is not None,
        affected_from=span.start if span else None,
        affected_to=span.end if span else None,
        replaces_version_id=replaces,
        counts_towards_capacity=member.counts_towards_capacity,
        has_calendar=bool(await load_assignments(db, team.system_id)),
    )
    if span is None or not base.has_calendar:
        return base

    # Only the sprints the span reaches can move, so the report is cut to them.
    now = await build_report(db, team, window_from=span.start, window_to=span.end)
    then = await build_report(
        db, team, window_from=span.start, window_to=span.end,
        version_overrides={member.system_id: tuple(after)},
    )
    index = next(i for i, row in enumerate(now.members) if row.member_id == member.system_id)
    for column, old, new in zip(now.sprints, now.members[index].cells, then.members[index].cells):
        if old is None or new is None or column.start_date is None or column.end_date is None:
            continue
        if abs(old.person_days - new.person_days) <= _PD_TOLERANCE:
            continue
        base.sprints.append(
            PatternPreviewSprint(
                sprint_id=column.sprint_id,
                pi_id=column.pi_id,
                pi_name=column.pi_name,
                pi_state=column.pi_state,
                label=column.label,
                start_date=column.start_date,
                end_date=column.end_date,
                before_pd=old.person_days,
                after_pd=new.person_days,
            )
        )
    return base


__all__ = [
    "VersionRuleError",
    "apply_change",
    "pattern_values",
    "preview_change",
    "same_pattern",
]
