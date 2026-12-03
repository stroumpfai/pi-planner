"""Previewing a change to a team's assignments (ADR 0020).

The change is planned in memory (``allocation_changes``) and the capacity report
is run twice over the days it touches: as stored, and as planned. Every project
whose figure moves in a sprint is listed, not only the one changed — a share
taken from one project lands on the remaining one, and ending a project changes
the team calendar. The figures are the Capacity view's own, so the preview
cannot drift from what the view will show once the change is saved.
"""

from collections.abc import Sequence
from datetime import date
from typing import NamedTuple

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.project import Project
from app.models.team import Team
from app.schemas.team import (
    AllocationChange,
    AllocationChangePreview,
    AllocationPreviewSprint,
    Coverage,
)
from app.schemas.team_capacity import CapacitySprint, TeamCapacityResponse
from app.services.allocation_changes import Plan, plan_change
from app.services.allocation_timeline import changed_span
from app.services.team_calendar import Served
from app.services.team_capacity_report import build_report

# Person-days are floats summed over half-days; anything closer than this is the
# same figure, and listing it as a change would show "8.0 → 8.0".
_PD_TOLERANCE = 1e-9

class Cell(NamedTuple):
    """One project in one dated column of a report."""

    person_days: float | None
    coverage: Coverage
    project_name: str
    column: CapacitySprint


def planned_served(served: Sequence[Served], plan: Plan, created: Project | None) -> list[Served]:
    """The team's projects as the plan leaves them, ready for the report."""
    by_project = {s.project.system_id: s for s in served}
    result: list[Served] = []
    for assignment in plan.after:
        known = by_project.get(assignment.project_id)
        if known is not None:
            result.append(
                Served(
                    assignment=assignment,
                    project=known.project,
                    available_source=known.available_source,
                    units_per_pd=known.units_per_pd,
                )
            )
        elif created is not None and plan.created is not None:
            result.append(
                Served(
                    assignment=assignment,
                    project=created,
                    available_source=plan.created.available_source,
                    units_per_pd=plan.created.units_per_pd,
                )
            )
    return result


def _cells(report: TeamCapacityResponse) -> dict[tuple[str, date, date], Cell]:
    cells: dict[tuple[str, date, date], Cell] = {}
    for project in report.projects:
        for index, column in enumerate(report.sprints):
            if column.start_date is None or column.end_date is None:
                continue
            cells[(project.project_id, column.start_date, column.end_date)] = Cell(
                project.person_days[index], project.coverage[index], project.name, column
            )
    return cells


async def preview_change(
    db: AsyncSession,
    team: Team,
    served: Sequence[Served],
    target_project_id: str,
    change: AllocationChange,
    created: Project | None = None,
) -> AllocationChangePreview:
    """What *change* would do to *target_project_id*'s assignment, written nowhere.

    Raises ``VersionRuleError`` and ``LookupError`` exactly as the write does.
    *created* is the project an end-and-continue would assign next.
    """
    names = {s.project.system_id: s.project.name for s in served}
    if created is not None:
        names[created.system_id] = created.name
    before = [s.assignment for s in served]
    plan = plan_change(before, target_project_id, change, names)
    after_served = planned_served(served, plan, created)

    span = changed_span(before, plan.after)
    preview = AllocationChangePreview(
        changes_anything=span is not None,
        affected_from=span.start if span else None,
        affected_to=span.end if span else None,
        replaces_version_id=plan.replaces_version_id,
        deletes_version_ids=plan.deletes_version_ids,
        has_calendar=bool(after_served),
    )
    if span is None:
        return preview

    now = _cells(await build_report(db, team, window_from=span.start, window_to=span.end, served=served))
    then = _cells(
        await build_report(db, team, window_from=span.start, window_to=span.end, served=after_served)
    )
    for key in sorted(set(now) | set(then), key=lambda k: (k[1], names.get(k[0], ""))):
        project_id, start, end = key
        old = now.get(key)
        new = then.get(key)
        old_pd, old_cov = (old.person_days, old.coverage) if old else (None, "none")
        new_pd, new_cov = (new.person_days, new.coverage) if new else (None, "none")
        if old_cov == new_cov and (
            (old_pd is None and new_pd is None)
            or (old_pd is not None and new_pd is not None and abs(old_pd - new_pd) <= _PD_TOLERANCE)
        ):
            continue
        ref = new or old
        assert ref is not None
        preview.sprints.append(
            AllocationPreviewSprint(
                project_id=project_id,
                project_name=ref.project_name,
                sprint_id=ref.column.sprint_id,
                pi_id=ref.column.pi_id,
                pi_name=ref.column.pi_name,
                pi_state=ref.column.pi_state,
                label=ref.column.label,
                start_date=start,
                end_date=end,
                before_pd=old_pd,
                after_pd=new_pd,
                before_coverage=old_cov,
                after_coverage=new_cov,
            )
        )
    return preview
