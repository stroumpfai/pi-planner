"""
Tests for routes/users.py and POST /auth/change-password.

Covers:
  - Admin CRUD + password reset, both with a server-generated password shown once
  - Self-delete and self-demote guards
  - Role enforcement (editor/reader → 403 on user endpoints)
  - Session invalidation on delete and password reset
  - display_name update/clear via model_fields_set
  - last-admin guard (count_by_role service function)
"""
from datetime import datetime, timezone

import pytest
import pytest_asyncio  # noqa: F401 (fixture discovery)
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select

from app.main import app
from app.models.activity_log import ActivityLog

from app.models.user import Role
from app.services import users as users_module
from app.services.auth import hash_password
from app.services.users import count_by_role

_NEW_USER_SECRET = "newusertest12"  # noqa: S105


# ── GET /users ────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_admin_lists_users(client):
    resp = await client.get("/api/v1/users/")
    assert resp.status_code == 200
    usernames = [u["username"] for u in resp.json()]
    assert "testuser" in usernames


@pytest.mark.asyncio
async def test_editor_cannot_list_users(editor_client):
    resp = await editor_client.get("/api/v1/users/")
    assert resp.status_code == 403


@pytest.mark.asyncio
async def test_reader_cannot_list_users(reader_client):
    resp = await reader_client.get("/api/v1/users/")
    assert resp.status_code == 403


# ── POST /users ───────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_admin_creates_user(client):
    resp = await client.post(
        "/api/v1/users/",
        json={"username": "newbie", "display_name": "Newbie", "role": "reader"},
    )
    assert resp.status_code == 201
    data = resp.json()
    assert data["username"] == "newbie"
    assert data["role"] == "reader"


@pytest.mark.asyncio
async def test_admin_creates_editor(client):
    resp = await client.post(
        "/api/v1/users/",
        json={"username": "ed2", "role": "editor"},
    )
    assert resp.status_code == 201
    assert resp.json()["role"] == "editor"


@pytest.mark.asyncio
async def test_admin_creates_admin(client):
    resp = await client.post(
        "/api/v1/users/",
        json={"username": "admin2", "role": "admin"},
    )
    assert resp.status_code == 201
    assert resp.json()["role"] == "admin"


@pytest.mark.asyncio
async def test_duplicate_username_returns_409(client):
    await client.post(
        "/api/v1/users/",
        json={"username": "dup", "role": "reader"},
    )
    resp = await client.post(
        "/api/v1/users/",
        json={"username": "dup", "role": "reader"},
    )
    assert resp.status_code == 409


@pytest.mark.asyncio
async def test_editor_cannot_create_user(editor_client):
    resp = await editor_client.post(
        "/api/v1/users/",
        json={"username": "x", "role": "reader"},
    )
    assert resp.status_code == 403


@pytest.mark.asyncio
async def test_reader_cannot_create_user(reader_client):
    resp = await reader_client.post(
        "/api/v1/users/",
        json={"username": "x", "role": "reader"},
    )
    assert resp.status_code == 403


# ── PUT /users/{username} ─────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_admin_updates_user_role(client):
    await client.post(
        "/api/v1/users/",
        json={"username": "upd", "role": "reader"},
    )
    resp = await client.put("/api/v1/users/upd", json={"role": "editor"})
    assert resp.status_code == 200
    assert resp.json()["role"] == "editor"


@pytest.mark.asyncio
async def test_admin_cannot_change_own_role(client):
    resp = await client.put("/api/v1/users/testuser", json={"role": "reader"})
    assert resp.status_code == 403


@pytest.mark.asyncio
async def test_editor_cannot_update_user(editor_client):
    resp = await editor_client.put("/api/v1/users/editor_user", json={"role": "reader"})
    assert resp.status_code == 403


# ── DELETE /users/{username} ──────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_admin_deletes_user(client):
    await client.post(
        "/api/v1/users/",
        json={"username": "todelete", "role": "reader"},
    )
    resp = await client.delete("/api/v1/users/todelete")
    assert resp.status_code == 204


@pytest.mark.asyncio
async def test_admin_cannot_delete_self(client):
    resp = await client.delete("/api/v1/users/testuser")
    assert resp.status_code == 403


@pytest.mark.asyncio
async def test_delete_nonexistent_user_returns_404(client):
    resp = await client.delete("/api/v1/users/nobody")
    assert resp.status_code == 404


@pytest.mark.asyncio
async def test_editor_cannot_delete_user(editor_client):
    resp = await editor_client.delete("/api/v1/users/editor_user")
    assert resp.status_code == 403


# ── POST /users/{username}/reset-password ─────────────────────────────────────

_GENERATED_LEN = 32  # secrets.token_urlsafe(24): 24 random bytes, base64url


async def _login(username: str, password: str) -> int:
    """Status of a login from a fresh client, so the admin's session is untouched."""
    async with AsyncClient(transport=ASGITransport(app=app), base_url="https://test") as ac:
        resp = await ac.post("/api/v1/auth/login", json={"username": username, "password": password})
        return resp.status_code


@pytest.mark.asyncio
async def test_created_user_gets_a_generated_password_that_logs_in(client):
    resp = await client.post("/api/v1/users/", json={"username": "fresh", "role": "reader"})
    assert resp.status_code == 201
    password = resp.json()["password"]
    assert len(password) == _GENERATED_LEN

    assert await _login("fresh", password) == 200


@pytest.mark.asyncio
async def test_each_created_user_gets_a_different_password(client):
    one = (await client.post("/api/v1/users/", json={"username": "one", "role": "reader"})).json()
    two = (await client.post("/api/v1/users/", json={"username": "two", "role": "reader"})).json()
    assert one["password"] != two["password"]


@pytest.mark.asyncio
async def test_create_refuses_a_password_in_the_body(client):
    resp = await client.post(
        "/api/v1/users/",
        json={"username": "chooser", "role": "reader", "password": "correct-horse-battery"},  # NOSONAR
    )
    assert resp.status_code == 422


@pytest.mark.asyncio
async def test_listed_users_carry_no_password(client):
    await client.post("/api/v1/users/", json={"username": "listed", "role": "reader"})
    for user in (await client.get("/api/v1/users/")).json():
        assert "password" not in user
        assert "password_hash" not in user


@pytest.mark.asyncio
async def test_admin_resets_password_to_a_generated_one(client):
    created = (await client.post("/api/v1/users/", json={"username": "resetme", "role": "reader"})).json()

    resp = await client.post("/api/v1/users/resetme/reset-password")
    assert resp.status_code == 200
    password = resp.json()["password"]
    assert len(password) == _GENERATED_LEN
    assert password != created["password"]

    assert await _login("resetme", password) == 200
    assert await _login("resetme", created["password"]) == 401


@pytest.mark.asyncio
async def test_generated_passwords_are_not_logged(client, db):
    created = (await client.post("/api/v1/users/", json={"username": "quiet", "role": "reader"})).json()
    reset = (await client.post("/api/v1/users/quiet/reset-password")).json()

    rows = (await db.execute(select(ActivityLog).where(ActivityLog.resource_id == "quiet"))).scalars().all()
    assert {r.action for r in rows} == {"user.create", "user.reset_password"}
    logged = " ".join(str(r.details) for r in rows)
    assert created["password"] not in logged
    assert reset["password"] not in logged


@pytest.mark.asyncio
async def test_admin_cannot_reset_own_password_via_admin_endpoint(client):
    resp = await client.post("/api/v1/users/testuser/reset-password")
    assert resp.status_code == 403


@pytest.mark.asyncio
async def test_editor_cannot_reset_password(editor_client):
    resp = await editor_client.post("/api/v1/users/editor_user/reset-password")
    assert resp.status_code == 403


@pytest.mark.asyncio
async def test_reset_nonexistent_user_returns_404(client):
    resp = await client.post("/api/v1/users/nobody/reset-password")
    assert resp.status_code == 404


# ── display_name update semantics ────────────────────────────────────────────

@pytest.mark.asyncio
async def test_admin_can_clear_display_name(client):
    await client.post(
        "/api/v1/users/",
        json={"username": "named", "role": "reader", "display_name": "Has A Name"},
    )
    resp = await client.put("/api/v1/users/named", json={"display_name": None})
    assert resp.status_code == 200
    assert resp.json()["display_name"] is None


@pytest.mark.asyncio
async def test_updating_role_only_preserves_display_name(client):
    await client.post(
        "/api/v1/users/",
        json={"username": "named2", "role": "reader", "display_name": "Keep Me"},
    )
    resp = await client.put("/api/v1/users/named2", json={"role": "editor"})
    assert resp.status_code == 200
    assert resp.json()["display_name"] == "Keep Me"


# ── count_by_role (service-level coverage for last-admin guard) ───────────────

@pytest.mark.asyncio
async def test_count_by_role(db):
    await users_module.create(db, "cr_admin", hash_password(_NEW_USER_SECRET), None, Role.admin)
    await users_module.create(db, "cr_editor", hash_password(_NEW_USER_SECRET), None, Role.editor)
    await users_module.create(db, "cr_reader1", hash_password(_NEW_USER_SECRET), None, Role.reader)
    await users_module.create(db, "cr_reader2", hash_password(_NEW_USER_SECRET), None, Role.reader)

    assert await count_by_role(db, Role.admin) == 1
    assert await count_by_role(db, Role.editor) == 1
    assert await count_by_role(db, Role.reader) == 2


# ── Account timestamps ────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_create_user_response_carries_utc_timestamps(client):
    resp = await client.post(
        "/api/v1/users/",
        json={"username": "stamped", "role": "reader"},
    )
    assert resp.status_code == 201
    body = resp.json()

    # The offset suffix is the whole point: without it the browser parses as local time.
    assert body["created_at"].endswith("+00:00")
    parsed = datetime.fromisoformat(body["created_at"])
    assert parsed.tzinfo is not None
    assert parsed <= datetime.now(timezone.utc)
    assert body["last_login_at"] is None
    assert body["password_changed_at"] is None


@pytest.mark.asyncio
async def test_list_users_includes_timestamps(client):
    resp = await client.get("/api/v1/users/")
    assert resp.status_code == 200
    for user in resp.json():
        assert user["created_at"] is not None
        assert "last_login_at" in user
        assert "password_changed_at" in user


@pytest.mark.asyncio
async def test_admin_reset_password_stamps_password_changed_at(client):
    await client.post(
        "/api/v1/users/",
        json={"username": "resetstamp", "role": "reader"},
    )
    listed = {u["username"]: u for u in (await client.get("/api/v1/users/")).json()}
    assert listed["resetstamp"]["password_changed_at"] is None

    resp = await client.post("/api/v1/users/resetstamp/reset-password")
    assert resp.status_code == 200

    listed = {u["username"]: u for u in (await client.get("/api/v1/users/")).json()}
    assert listed["resetstamp"]["password_changed_at"] is not None
    assert listed["resetstamp"]["password_changed_at"].endswith("+00:00")
