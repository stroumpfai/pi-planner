"""The saved PI plan's lifecycle around deletes and restores (spec/pi-plan-baseline.md).

A baseline points at its PI (CASCADE) and at the project snapshot taken with it
(RESTRICT). The database is the backstop (ADR 0022); these helpers are what the
routes call, so that each delete says what it takes:

- deleting a PI removes its baseline and that baseline's snapshot, which held the
  item-level plan of a PI that no longer exists;
- deleting a project removes its baselines first, or the RESTRICT would refuse the
  project's snapshots their cascade;
- restoring a snapshot deletes and recreates the project's PIs under their own
  ``system_id``s, so the baselines are lifted before and put back after.
"""

from __future__ import annotations

from collections.abc import Collection
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.pi import PI
from app.models.pi_plan_baseline import PIPlanBaseline
from app.models.project_snapshot import ProjectSnapshot


async def delete_pi_baselines(
    db: AsyncSession, pi_ids: Collection[str], *, with_snapshots: bool
) -> int:
    """Delete the baselines of ``pi_ids``, and their snapshots when asked. Flushes.

    Returns how many baselines went.
    """
    if not pi_ids:
        return 0
    rows = (await db.execute(
        select(PIPlanBaseline.system_id, PIPlanBaseline.snapshot_id)
        .where(PIPlanBaseline.pi_id.in_(pi_ids))
    )).all()
    if not rows:
        return 0
    await db.execute(
        delete(PIPlanBaseline).where(PIPlanBaseline.system_id.in_([r.system_id for r in rows]))
    )
    await db.flush()
    if with_snapshots:
        await db.execute(
            delete(ProjectSnapshot).where(ProjectSnapshot.system_id.in_([r.snapshot_id for r in rows]))
        )
        await db.flush()
    return len(rows)


async def delete_project_baselines(db: AsyncSession, project_id: str) -> int:
    """Delete every baseline of the project's PIs; their snapshots go with the project."""
    pi_ids = (await db.execute(
        select(PI.system_id).where(PI.project_id == project_id)
    )).scalars().all()
    return await delete_pi_baselines(db, pi_ids, with_snapshots=False)


@dataclass(frozen=True)
class LiftedBaseline:
    """A baseline's columns, held while a restore rebuilds its PI."""

    system_id: str
    pi_id: str
    saved_at: datetime
    saved_by: str | None
    trigger: str
    plan: list[dict[str, Any]]
    teams: list[dict[str, Any]]
    snapshot_id: str


async def lift_project_baselines(db: AsyncSession, project_id: str) -> list[LiftedBaseline]:
    """Read and delete the project's baselines before a restore wipes its PIs."""
    rows = (await db.execute(
        select(PIPlanBaseline)
        .join(PI, PI.system_id == PIPlanBaseline.pi_id)
        .where(PI.project_id == project_id)
    )).scalars().all()
    lifted = [
        LiftedBaseline(
            system_id=b.system_id, pi_id=b.pi_id, saved_at=b.saved_at, saved_by=b.saved_by,
            trigger=b.trigger, plan=b.plan, teams=b.teams, snapshot_id=b.snapshot_id,
        )
        for b in rows
    ]
    await delete_pi_baselines(db, [b.pi_id for b in lifted], with_snapshots=False)
    return lifted


def restore_lifted_baselines(
    db: AsyncSession, lifted: list[LiftedBaseline], restored_pi_ids: Collection[str]
) -> int:
    """Put back the baselines whose PI the restore brought back. Returns how many.

    A baseline whose PI the restored snapshot does not hold is dropped. Its
    snapshot stays, as an ordinary snapshot: a restore does not delete snapshots.
    """
    kept = [b for b in lifted if b.pi_id in restored_pi_ids]
    for b in kept:
        db.add(PIPlanBaseline(
            system_id=b.system_id, pi_id=b.pi_id, saved_at=b.saved_at, saved_by=b.saved_by,
            trigger=b.trigger, plan=b.plan, teams=b.teams, snapshot_id=b.snapshot_id,
        ))
    return len(kept)
