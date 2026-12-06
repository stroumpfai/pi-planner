from collections.abc import AsyncGenerator
from pathlib import Path
from typing import Any

from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase

from app.config import settings


def _resolve_db_url(url: str) -> str:
    if url.startswith("sqlite") and "~" in url:
        expanded = url.replace("~", str(Path.home()))
        db_path = Path(expanded.split("///")[-1])
        db_path.parent.mkdir(parents=True, exist_ok=True)
        return expanded
    return url


def enforce_foreign_keys(async_engine: AsyncEngine) -> AsyncEngine:
    """Have SQLite enforce every foreign key, on each connection the engine opens.

    SQLite ignores ``ForeignKey`` and its ``ondelete`` unless each connection turns
    the check on, so without this a row may point at nothing and no CASCADE or
    SET NULL ever fires (ADR 0022). The test engines call this too, so the suite
    runs under the rules production does. Alembic's engine (migrations/env.py)
    deliberately does not: a batch migration drops and re-creates tables, and with
    enforcement on, dropping a parent table would cascade into its children.
    """

    @event.listens_for(async_engine.sync_engine, "connect")
    def _foreign_keys_on(dbapi_connection: Any, _record: Any) -> None:
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

    return async_engine


engine = enforce_foreign_keys(create_async_engine(
    _resolve_db_url(settings.database_url),
    echo=settings.debug,
    connect_args={"check_same_thread": False},
))

AsyncSessionLocal = async_sessionmaker(
    bind=engine,
    class_=AsyncSession,
    expire_on_commit=False,
)


class Base(DeclarativeBase):
    pass


async def get_session() -> AsyncGenerator[AsyncSession, None]:
    async with AsyncSessionLocal() as session:
        yield session
