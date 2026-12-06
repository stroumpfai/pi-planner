"""Integration tests for server-side edit-lock enforcement on write endpoints.

The single-writer rule is enforced by the ``require_edit_lock`` dependency: a
content-mutating request is rejected with 409 only when a *different* user holds
an unexpired lock on the target project. When no lock is held (or the caller
holds it) the write proceeds, and readers are rejected with 403.
"""
from datetime import datetime, timedelta, timezone

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select

from app.database import get_session
from app.main import app
from app.models.activity_log import ActivityLog
from app.models.edit_lock import EditLock
from app.models.project import Project
from app.models.user import Role
from app.services import users as users_module
from app.services.auth import hash_password

pytestmark = pytest.mark.asyncio

_LOGIN_URL = "/api/v1/auth/login"  # noqa: S105
_OTHER_SECRET = "otherpass"  # noqa: S105


@pytest_asyncio.fixture
async def second_client(db):
    """A second authenticated editor representing a different user."""
    async def override_get_session():
        yield db

    app.dependency_overrides[get_session] = override_get_session
    await users_module.create(
        db,
        username="otheruser",
        password_hash=hash_password(_OTHER_SECRET),
        display_name=None,
        role=Role.editor,
    )
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="https://test") as ac:
        resp = await ac.post(_LOGIN_URL, json={"username": "otheruser", "password": _OTHER_SECRET})
        assert resp.status_code == 200
        yield ac


@pytest_asyncio.fixture
async def planned(client):
    """A project with one feature and one PBI, created by testuser (no lock held)."""
    pid = (await client.post("/api/v1/projects/", json={"name": "Enf Project"})).json()["system_id"]
    feature = (await client.post(
        f"/api/v1/projects/{pid}/features", json={"title": "Auth"}
    )).json()
    pbi = (await client.post(
        f"/api/v1/projects/{pid}/pbis",
        json={"title": "Login", "effort": 3, "parent_feature_system_id": feature["system_id"]},
    )).json()
    return {"project_id": pid, "feature": feature, "pbi": pbi}


async def _acquire(ac: AsyncClient, project_id: str) -> None:
    resp = await ac.post(f"/api/v1/projects/{project_id}/edit-lock/acquire")
    assert resp.status_code == 200


# ── Blocked when someone else holds the lock ────────────────────────────────────

async def test_create_blocked_when_other_holds_lock(client, planned, second_client):
    pid = planned["project_id"]
    await _acquire(second_client, pid)
    resp = await client.post(f"/api/v1/projects/{pid}/features", json={"title": "Blocked"})
    assert resp.status_code == 409
    assert resp.json()["detail"]["locked_by"] == "otheruser"


async def test_update_feature_blocked_when_other_holds_lock(client, planned, second_client):
    pid = planned["project_id"]
    await _acquire(second_client, pid)
    resp = await client.patch(
        f"/api/v1/features/{planned['feature']['system_id']}", json={"title": "Nope"}
    )
    assert resp.status_code == 409


async def test_nested_pbi_resolves_project_lock(client, planned, second_client):
    """Updating a PBI (pbi_id path) resolves to its project and honours the lock."""
    pid = planned["project_id"]
    await _acquire(second_client, pid)
    resp = await client.patch(
        f"/api/v1/pbis/{planned['pbi']['system_id']}", json={"title": "Nope"}
    )
    assert resp.status_code == 409


async def test_delete_blocked_when_other_holds_lock(client, planned, second_client):
    pid = planned["project_id"]
    await _acquire(second_client, pid)
    resp = await client.delete(f"/api/v1/pbis/{planned['pbi']['system_id']}")
    assert resp.status_code == 409


# ── Allowed for the lock holder / when unlocked ─────────────────────────────────

async def test_lock_holder_can_write(client, planned):
    pid = planned["project_id"]
    await _acquire(client, pid)
    resp = await client.patch(
        f"/api/v1/features/{planned['feature']['system_id']}", json={"title": "Renamed"}
    )
    assert resp.status_code == 200
    assert resp.json()["title"] == "Renamed"


async def test_write_allowed_when_no_lock(client, planned):
    resp = await client.patch(
        f"/api/v1/features/{planned['feature']['system_id']}", json={"title": "Free"}
    )
    assert resp.status_code == 200


async def test_expired_foreign_lock_allows_write(client, db, planned, second_client):
    pid = planned["project_id"]
    await _acquire(second_client, pid)
    # Force the lock to expire.
    lock = (
        await db.execute(select(EditLock).where(EditLock.project_id == pid))
    ).scalar_one()
    lock.expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
    await db.commit()

    resp = await client.patch(
        f"/api/v1/features/{planned['feature']['system_id']}", json={"title": "AfterExpiry"}
    )
    assert resp.status_code == 200


# ── Whole-project operations (security audit #3) ────────────────────────────────
# Renaming, deleting and restoring a snapshot act on the whole project, from the
# project list where nobody holds a lock. They follow the same rule as any write:
# refused only while someone else holds a live lock.

def _snapshot_restore(pid: str, snapshot_id: str) -> str:
    return f"/api/v1/projects/{pid}/snapshots/{snapshot_id}/restore"


async def test_project_update_blocked_when_other_holds_lock(client, planned, second_client):
    pid = planned["project_id"]
    await _acquire(second_client, pid)
    resp = await client.patch(f"/api/v1/projects/{pid}", json={"name": "Hijacked"})
    assert resp.status_code == 409
    assert resp.json()["detail"]["locked_by"] == "otheruser"


async def test_project_delete_blocked_when_other_holds_lock(client, db, planned, second_client):
    pid = planned["project_id"]
    await _acquire(second_client, pid)
    resp = await client.delete(f"/api/v1/projects/{pid}")
    assert resp.status_code == 409
    assert resp.json()["detail"]["locked_by"] == "otheruser"
    assert await db.get(Project, pid) is not None
    logged = (await db.execute(select(ActivityLog).where(ActivityLog.action == "project.delete"))).all()
    assert logged == []


async def test_snapshot_restore_blocked_when_other_holds_lock(client, planned, second_client):
    pid = planned["project_id"]
    snap = (await client.post(f"/api/v1/projects/{pid}/snapshots/", json={"name": "Before"})).json()
    await client.post(f"/api/v1/projects/{pid}/features", json={"title": "Made after"})
    await _acquire(second_client, pid)

    resp = await client.post(_snapshot_restore(pid, snap["system_id"]))
    assert resp.status_code == 409
    assert resp.json()["detail"]["locked_by"] == "otheruser"
    # Nothing was wiped, and the other editor still holds the lock.
    titles = {f["title"] for f in (await client.get(f"/api/v1/projects/{pid}/features")).json()}
    assert "Made after" in titles
    lock = (await client.get(f"/api/v1/projects/{pid}/edit-lock")).json()
    assert lock["is_locked"] is True and lock["locked_by_username"] == "otheruser"


async def test_whole_project_operations_allowed_when_unlocked(client, planned):
    pid = planned["project_id"]
    assert (await client.patch(f"/api/v1/projects/{pid}", json={"name": "Renamed"})).status_code == 200
    snap = (await client.post(f"/api/v1/projects/{pid}/snapshots/", json={"name": "S"})).json()
    assert (await client.post(_snapshot_restore(pid, snap["system_id"]))).status_code == 200
    assert (await client.delete(f"/api/v1/projects/{pid}")).status_code == 204


async def test_whole_project_operations_allowed_for_the_lock_holder(client, planned):
    pid = planned["project_id"]
    await _acquire(client, pid)
    assert (await client.patch(f"/api/v1/projects/{pid}", json={"name": "Mine"})).status_code == 200
    assert (await client.delete(f"/api/v1/projects/{pid}")).status_code == 204


async def test_project_delete_allowed_after_a_foreign_lock_expires(client, db, planned, second_client):
    pid = planned["project_id"]
    await _acquire(second_client, pid)
    lock = (await db.execute(select(EditLock).where(EditLock.project_id == pid))).scalar_one()
    lock.expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
    await db.commit()
    assert (await client.delete(f"/api/v1/projects/{pid}")).status_code == 204


async def test_project_delete_is_logged(client, db, planned):
    pid = planned["project_id"]
    assert (await client.delete(f"/api/v1/projects/{pid}")).status_code == 204
    entries = (
        await db.execute(select(ActivityLog).where(ActivityLog.action == "project.delete"))
    ).scalars().all()
    assert len(entries) == 1
    entry = entries[0]
    assert entry.actor_username == "testuser"
    assert entry.resource_type == "project"
    assert entry.resource_id == pid
    assert entry.project_id == pid
    assert entry.details == {"name": "Enf Project", "team_assignments_removed": 0}


async def test_reader_cannot_delete_project(client, reader_client, planned):
    resp = await reader_client.delete(f"/api/v1/projects/{planned['project_id']}")
    assert resp.status_code == 403


async def test_only_an_admin_can_delete_a_project(client, db, planned, second_client):
    """An editor is refused with 403, before the lock is looked at: even holding it."""
    pid = planned["project_id"]
    await _acquire(second_client, pid)
    resp = await second_client.delete(f"/api/v1/projects/{pid}")
    assert resp.status_code == 403
    assert await db.get(Project, pid) is not None


# ── RBAC: readers cannot write even without a lock ──────────────────────────────

async def test_reader_cannot_create_feature(client, reader_client, planned):
    pid = planned["project_id"]
    resp = await reader_client.post(f"/api/v1/projects/{pid}/features", json={"title": "No"})
    assert resp.status_code == 403


async def test_reader_cannot_update_pbi(client, reader_client, planned):
    resp = await reader_client.patch(
        f"/api/v1/pbis/{planned['pbi']['system_id']}", json={"title": "No"}
    )
    assert resp.status_code == 403
