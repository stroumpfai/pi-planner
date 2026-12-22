import secrets
from datetime import datetime, timedelta, timezone
from functools import cache
from pathlib import Path
from uuid import uuid4

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerifyMismatchError
from fastapi import HTTPException
from itsdangerous import BadSignature, URLSafeTimedSerializer
from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.models.activity_log import ActivityLog
from app.models.api_key import APIKey
from app.models.session import Session
from app.models.user import User
from app.services import users

_signer = URLSafeTimedSerializer(settings.secret_key)

SESSION_COOKIE = "pi_session"
SESSION_MAX_AGE_NORMAL = 3600          # 1 hour
SESSION_MAX_AGE_REMEMBER = 30 * 86400  # 30 days

_COMMON_PASSWORDS: frozenset[str] = frozenset(
    line.strip().lower()
    for line in (Path(__file__).parent.parent / "data" / "common-passwords.txt")
    .read_text(encoding="utf-8")
    .splitlines()
    if len(line.strip()) >= 12
)


_APP_TERMS: frozenset[str] = frozenset({"piplanner", "pi-planner", "pi_planner", "piplan"})


def assert_password_policy(password: str, username: str) -> None:
    if username.lower() in password.lower():
        raise HTTPException(
            status_code=422,
            detail={"error": "WEAK_PASSWORD", "message": "Password must not contain the username"},
        )
    if any(term in password.lower() for term in _APP_TERMS):
        raise HTTPException(
            status_code=422,
            detail={"error": "WEAK_PASSWORD", "message": "Password must not relate to the application name"},
        )
    if password.lower() in _COMMON_PASSWORDS:
        raise HTTPException(
            status_code=422,
            detail={
                "error": "COMMON_PASSWORD",
                "message": "This password is too commonly used, please choose a more unique one",
            },
        )


def generate_password() -> str:
    """A password for an account an admin creates or resets: as random as an API
    key's secret (192 bits), so the human-choice policy above does not apply."""
    return secrets.token_urlsafe(24)


_ph = PasswordHasher(time_cost=2, memory_cost=19456, parallelism=1, hash_len=32, salt_len=16)


def hash_password(password: str) -> str:
    return _ph.hash(password)


def verify_password(password: str, hashed: str) -> bool:
    try:
        _ph.verify(hashed, password)
        return True
    except (VerifyMismatchError, InvalidHashError):
        return False


def sign_session_id(session_id: str) -> str:
    return _signer.dumps(session_id)


def unsign_session_token(token: str) -> str | None:
    try:
        session_id: str = _signer.loads(token, max_age=SESSION_MAX_AGE_REMEMBER)
        return session_id
    except BadSignature:
        return None


async def authenticate(db: AsyncSession, username: str, password: str) -> User | None:
    user = await users.get(db, username)
    if user is None:
        # Pay for a hash check anyway, so a wrong username takes as long as a
        # wrong password and response timing can't tell which usernames exist.
        verify_password(password, _dummy_hash())
        return None
    if verify_password(password, user.password_hash):
        return user
    return None


@cache
def _dummy_hash() -> str:
    """A hash with the real parameters, of a password nobody can know. Built on
    first use rather than at import, which every test and script would pay for."""
    return _ph.hash(secrets.token_urlsafe(32))


async def create_session(db: AsyncSession, username: str, remember_me: bool) -> str:
    session_id = str(uuid4())
    duration = timedelta(days=30) if remember_me else timedelta(hours=1)
    expires = datetime.now(timezone.utc) + duration
    db.add(Session(session_id=session_id, username=username, expires_at=expires, remember_me=remember_me))
    await db.commit()
    return session_id


async def get_user_from_session_id(db: AsyncSession, session_id: str) -> User | None:
    result = await db.execute(
        select(Session).where(
            Session.session_id == session_id,
            Session.expires_at > datetime.now(timezone.utc),
        )
    )
    db_session = result.scalar_one_or_none()
    if not db_session:
        return None
    return await users.get(db, db_session.username)


async def delete_session(db: AsyncSession, session_id: str) -> None:
    result = await db.execute(select(Session).where(Session.session_id == session_id))
    db_session = result.scalar_one_or_none()
    if db_session:
        await db.delete(db_session)
        await db.commit()


async def invalidate_all_sessions(
    db: AsyncSession, username: str, except_session_id: str | None = None
) -> None:
    stmt = delete(Session).where(Session.username == username)
    if except_session_id:
        stmt = stmt.where(Session.session_id != except_session_id)
    await db.execute(stmt)
    await db.commit()


async def create_api_key(
    db: AsyncSession,
    username: str,
    name: str,
    purpose: str | None,
    expires_in_days: int | None,
) -> tuple[str, str]:
    """Create a new API key for the given user.

    Returns (key_id, full_token). The full_token must be shown once to the user
    and is never stored — only the argon2 hash of the secret portion is kept.
    Key format: "kid_<8-char-urlsafe>.<24-char-urlsafe-secret>"
    """
    key_id = f"kid_{secrets.token_urlsafe(8)}"
    secret = secrets.token_urlsafe(24)
    full_token = f"{key_id}.{secret}"
    key_hash = _ph.hash(secret)
    now_naive = datetime.now(timezone.utc).replace(tzinfo=None)
    expires_at = (
        now_naive + timedelta(days=expires_in_days)
        if expires_in_days is not None
        else None
    )
    db.add(
        APIKey(
            id=key_id,
            username=username,
            key_hash=key_hash,
            name=name,
            purpose=purpose,
            created_at=now_naive,
            expires_at=expires_at,
            is_active=True,
        )
    )
    await db.commit()
    return key_id, full_token


async def verify_api_key(
    db: AsyncSession, full_token: str
) -> tuple[str, str] | None:
    """Verify an API key token.

    Returns (key_id, username) or None if invalid/expired.
    Updates last_used_at on success.
    """
    if "." not in full_token:
        return None
    key_id, secret = full_token.split(".", 1)
    api_key = await _active_api_key(db, key_id)
    if not api_key:
        return None
    try:
        _ph.verify(api_key.key_hash, secret)
    except Exception:
        return None
    return await _mark_used(db, api_key)


async def check_api_key_id(db: AsyncSession, key_id: str) -> tuple[str, str] | None:
    """Is the key behind an already-verified credential still usable?

    For OAuth grants the MCP server issued from this key: it no longer holds the
    secret, only the id, and must stop honouring the grant once the key is
    revoked or expires. Returns (key_id, username) like verify_api_key, and
    counts as a use so the key's last_used_at reflects OAuth traffic too.
    """
    api_key = await _active_api_key(db, key_id)
    if not api_key:
        return None
    return await _mark_used(db, api_key)


async def _active_api_key(db: AsyncSession, key_id: str) -> APIKey | None:
    api_key = await db.get(APIKey, key_id)
    if not api_key or not api_key.is_active:
        return None
    if api_key.expires_at and api_key.expires_at < _utcnow_naive():
        return None
    return api_key


async def _mark_used(db: AsyncSession, api_key: APIKey) -> tuple[str, str]:
    api_key.last_used_at = _utcnow_naive()
    await db.commit()
    return api_key.id, api_key.username


def _utcnow_naive() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


async def delete_user_api_keys(db: AsyncSession, username: str) -> None:
    """Delete every key *username* holds, for when the account goes.

    A key that outlived its user would sign in as whoever next creates an account
    with that username. The foreign keys say the same (keys cascade with the user,
    activity entries let go of the key: ADR 0022); this does it explicitly so the
    order of the deletes never depends on them. Activity entries keep
    ``actor_username``, so they still say who acted.
    """
    key_ids = select(APIKey.id).where(APIKey.username == username)
    await db.execute(
        update(ActivityLog).where(ActivityLog.api_key_id.in_(key_ids)).values(api_key_id=None)
    )
    await db.execute(delete(APIKey).where(APIKey.username == username))
    await db.commit()


async def revoke_api_key(db: AsyncSession, key_id: str) -> bool:
    """Soft-delete an API key by setting is_active=False.

    Returns False if the key was not found.
    """
    api_key = await db.get(APIKey, key_id)
    if not api_key:
        return False
    api_key.is_active = False
    await db.commit()
    return True
