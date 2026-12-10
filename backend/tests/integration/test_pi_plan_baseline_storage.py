"""The saved PI plan's storage around deletes, restores and imports.

spec/pi-plan-baseline.md, Part 2 step 1. Nothing saves a plan yet (step 2), so the
baselines here are written straight to the table, pointing at real snapshots.
"""
from datetime import datetime, timezone

import pytest
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.models.pi_plan_baseline import PIPlanBaseline
from app.models.project import Project
from app.models.project_snapshot import ProjectSnapshot


@pytest.fixture
async def project(client):
    return (await client.post("/api/v1/projects/", json={"name": "Baseline Project"})).json()


async def _pi(client, pid: str, name: str) -> str:
    return (await client.post(f"/api/v1/projects/{pid}/pis", json={"name": name})).json()["system_id"]


async def _snapshot(client, pid: str, name: str) -> str:
    return (await client.post(
        f"/api/v1/projects/{pid}/snapshots/", json={"name": name}
    )).json()["system_id"]


async def _baseline(db, pi_id: str, snapshot_id: str) -> str:
    baseline = PIPlanBaseline(
        pi_id=pi_id,
        saved_by="testuser",
        trigger="pi_started",
        plan=[{"sprint_id": "s1", "effort": 12.0}],
        teams=[{"team_id": "t1", "team_name": "ISK", "sprints": [
            {"sprint_id": "s1", "share_pct": 80, "available_pd": 40.0, "forecast": None},
        ]}],
        snapshot_id=snapshot_id,
    )
    db.add(baseline)
    await db.commit()
    return baseline.system_id


async def _ids(db, model) -> set[str]:
    return set((await db.execute(select(model.system_id))).scalars().all())


@pytest.mark.asyncio
async def test_a_baseline_round_trips_its_json(client, project, db):
    pid = project["system_id"]
    pi_id = await _pi(client, pid, "PI 09")
    snap_id = await _snapshot(client, pid, "PI 09 plan")
    await _baseline(db, pi_id, snap_id)

    db.expunge_all()
    stored = (await db.execute(select(PIPlanBaseline))).scalar_one()
    assert stored.teams[0]["sprints"][0]["forecast"] is None  # null, never 0
    assert stored.plan == [{"sprint_id": "s1", "effort": 12.0}]
    assert stored.saved_at is not None


@pytest.mark.asyncio
async def test_one_baseline_per_pi(client, project, db):
    pid = project["system_id"]
    pi_id = await _pi(client, pid, "PI 09")
    snap_id = await _snapshot(client, pid, "PI 09 plan")
    await _baseline(db, pi_id, snap_id)

    with pytest.raises(IntegrityError):
        await _baseline(db, pi_id, snap_id)
    await db.rollback()


@pytest.mark.asyncio
async def test_the_database_refuses_to_delete_a_baselines_snapshot(client, project, db):
    """The backstop under step 3's 409: RESTRICT keeps the item-level plan."""
    pid = project["system_id"]
    pi_id = await _pi(client, pid, "PI 09")
    snap_id = await _snapshot(client, pid, "PI 09 plan")
    await _baseline(db, pi_id, snap_id)

    await db.delete(await db.get(ProjectSnapshot, snap_id))
    with pytest.raises(IntegrityError):
        await db.commit()
    await db.rollback()


@pytest.mark.asyncio
async def test_deleting_a_pi_deletes_its_baseline_and_that_snapshot_only(client, project, db):
    pid = project["system_id"]
    pi_id = await _pi(client, pid, "PI 09")
    other_pi = await _pi(client, pid, "PI 10")
    snap_id = await _snapshot(client, pid, "PI 09 plan")
    other_snap = await _snapshot(client, pid, "PI 10 plan")
    plain_snap = await _snapshot(client, pid, "Before the workshop")
    await _baseline(db, pi_id, snap_id)
    other_baseline = await _baseline(db, other_pi, other_snap)

    resp = await client.delete(f"/api/v1/pis/{pi_id}")
    assert resp.status_code == 204

    db.expunge_all()
    assert await _ids(db, PIPlanBaseline) == {other_baseline}
    assert await _ids(db, ProjectSnapshot) == {other_snap, plain_snap}


@pytest.mark.asyncio
async def test_deleting_a_pi_without_a_baseline_still_works(client, project, db):
    pid = project["system_id"]
    pi_id = await _pi(client, pid, "PI 09")
    snap_id = await _snapshot(client, pid, "Plain")

    assert (await client.delete(f"/api/v1/pis/{pi_id}")).status_code == 204
    db.expunge_all()
    assert await _ids(db, ProjectSnapshot) == {snap_id}


@pytest.mark.asyncio
async def test_deleting_a_project_with_baselines_succeeds(client, project, db):
    pid = project["system_id"]
    pi_id = await _pi(client, pid, "PI 09")
    snap_id = await _snapshot(client, pid, "PI 09 plan")
    await _baseline(db, pi_id, snap_id)

    resp = await client.delete(f"/api/v1/projects/{pid}")
    assert resp.status_code == 204

    db.expunge_all()
    assert await _ids(db, PIPlanBaseline) == set()
    assert await _ids(db, ProjectSnapshot) == set()


@pytest.mark.asyncio
async def test_a_restore_keeps_the_baselines_of_the_pis_it_brings_back(client, project, db):
    pid = project["system_id"]
    kept_pi = await _pi(client, pid, "PI 09")
    restore_point = await _snapshot(client, pid, "Only PI 09")
    # A PI created after the restore point: the restore will not bring it back.
    lost_pi = await _pi(client, pid, "PI 10")
    kept_snap = await _snapshot(client, pid, "PI 09 plan")
    lost_snap = await _snapshot(client, pid, "PI 10 plan")
    kept_baseline = await _baseline(db, kept_pi, kept_snap)
    await _baseline(db, lost_pi, lost_snap)

    resp = await client.post(f"/api/v1/projects/{pid}/snapshots/{restore_point}/restore")
    assert resp.status_code == 200

    db.expunge_all()
    baselines = (await db.execute(select(PIPlanBaseline))).scalars().all()
    assert [(b.system_id, b.pi_id, b.snapshot_id) for b in baselines] == [
        (kept_baseline, kept_pi, kept_snap)
    ]
    assert baselines[0].plan == [{"sprint_id": "s1", "effort": 12.0}]
    # The dropped baseline's snapshot stays, as an ordinary snapshot.
    assert {restore_point, kept_snap, lost_snap} <= await _ids(db, ProjectSnapshot)


# ── Last CSV import ───────────────────────────────────────────────────────────

def _import_url(pid: str, dry_run: bool = False) -> str:
    return f"/api/v1/projects/{pid}/import/csv" + ("?dry_run=true" if dry_run else "")


async def _last_import(db, pid: str) -> datetime | None:
    db.expunge_all()
    return (await db.get(Project, pid)).last_csv_import_at


_FEATURE = {"row_number": 1, "item_type": "feature", "title": "Auth", "id": 100, "parent_id": 900}


@pytest.mark.asyncio
async def test_an_import_records_its_date(client, project, db):
    pid = project["system_id"]
    assert await _last_import(db, pid) is None

    before = datetime.now(timezone.utc).replace(tzinfo=None)
    resp = await client.post(_import_url(pid), json={"rows": [_FEATURE]})
    assert resp.status_code == 200

    stamp = await _last_import(db, pid)
    assert stamp is not None
    assert stamp.replace(tzinfo=None) >= before


@pytest.mark.asyncio
async def test_an_import_that_changes_nothing_still_records_its_date(client, project, db):
    pid = project["system_id"]
    await client.post(_import_url(pid), json={"rows": [_FEATURE]})
    first = await _last_import(db, pid)

    resp = await client.post(_import_url(pid), json={"rows": [_FEATURE]})
    assert resp.status_code == 200
    assert resp.json()["created_features"] == 0

    second = await _last_import(db, pid)
    assert second is not None and first is not None and second >= first


@pytest.mark.asyncio
async def test_a_dry_run_records_no_date(client, project, db):
    pid = project["system_id"]
    resp = await client.post(_import_url(pid, dry_run=True), json={"rows": [_FEATURE]})
    assert resp.status_code == 200
    assert await _last_import(db, pid) is None


@pytest.mark.asyncio
async def test_a_refused_import_records_no_date(client, project, db):
    pid = project["system_id"]
    bad = {**_FEATURE, "title": ""}
    resp = await client.post(_import_url(pid), json={"rows": [bad]})
    assert resp.status_code == 422
    assert await _last_import(db, pid) is None
