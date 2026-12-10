"""Render the sample images the Export PNG dialog shows: its layout thumbnails, and
the preview of a board layout for a PI with no swimlanes yet, which would otherwise
be a blank canvas (spec/png-export.md §2.3). They are rendered by the real exporter
from a small demo PI, so they look exactly like a real export. Re-run this whenever
the PNG renderer's look changes:

    cd backend && python ../scripts/export_samples.py

Writes frontend/src/assets/export-samples/<layout>.png. The demo PI lives in an
in-memory SQLite database; nothing touches your local or container data.
"""

import asyncio
import io
import os
from collections.abc import AsyncIterator
from datetime import date, timedelta
from pathlib import Path
from typing import Any

os.environ.setdefault("SECRET_KEY", "export-samples-not-a-real-secret")

from httpx import ASGITransport, AsyncClient  # noqa: E402
from PIL import Image  # noqa: E402
from sqlalchemy import update  # noqa: E402
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine  # noqa: E402

import app.models as _models  # noqa: E402, F401  (registers every table on Base.metadata)
import app.services.achievement_report as _achievement_report  # noqa: E402
import app.services.pi_forecast as _pi_forecast  # noqa: E402
from app.database import Base, get_session  # noqa: E402
from app.main import app as fastapi_app  # noqa: E402
from app.models.pbi import PBI  # noqa: E402
from app.models.user import Role  # noqa: E402
from app.services import users as users_module  # noqa: E402
from app.services.auth import hash_password  # noqa: E402

OUT_DIR = Path(__file__).resolve().parent.parent / "frontend" / "src" / "assets" / "export-samples"
# Wide enough to stay legible in the dialog's preview pane and its enlarged view,
# small enough to keep the bundle light.
MAX_WIDTH = 1400

PI_START = date(2027, 1, 4)
SPRINT_DAYS = 14

# team -> [(feature, [(pbi title, effort, sprint index, item type)])]
DEMO_PLAN: dict[str, list[tuple[str, list[tuple[str, float, int, str]]]]] = {
    "Payments": [
        ("Card checkout", [
            ("Card form UI", 5, 0, "story"),
            ("3-D Secure flow", 8, 1, "story"),
            ("Refund API", 5, 2, "story"),
            ("Fix rounding on totals", 2, 1, "bug"),
        ]),
        ("Invoices", [
            ("Invoice PDF", 5, 3, "story"),
            ("Email delivery", 3, 3, "story"),
        ]),
    ],
    "Mobile App": [
        ("Onboarding", [
            ("Welcome screens", 3, 0, "story"),
            ("Push opt-in", 2, 0, "story"),
            ("Crash on Android 12", 3, 1, "bug"),
        ]),
        ("Offline mode", [
            ("Local cache", 8, 1, "story"),
            ("Sync on reconnect", 8, 2, "story"),
            ("Conflict banner", 3, 3, "story"),
            ("Stale badge count", 1, 2, "bug"),
        ]),
    ],
    "Platform": [
        ("Observability", [
            ("Tracing", 5, 0, "story"),
            ("Alert routing", 3, 1, "story"),
        ]),
        ("Database upgrade", [
            ("Upgrade staging", 5, 2, "story"),
            ("Upgrade production", 8, 3, "story"),
            ("Slow query on reports", 2, 3, "bug"),
            ("Cleanup old tables", 3, 4, "story"),
        ]),
    ],
}

SPRINT_AVAILABLE = [24, 28, 30, 30, 18]

LAYOUT_OPTIONS: dict[str, dict[str, str]] = {
    "roadmap": {"show_pi_effort": "true", "show_sprint_effort": "true",
                "show_swimlane_effort": "true", "show_events": "true"},
    "list": {"show_sprint_effort": "true", "show_events": "true",
             "split_by_swimline": "true", "show_id": "true"},
    "heatmap": {"show_pi_effort": "true"},
    "composition": {"show_pi_effort": "true"},
}

# The forecast is rendered as if today were in Sprint 3, with Sprints 1 and 2 done, so the
# sample has measured velocity, a forecast line and a saved plan. Rendered last: it marks
# items done and starts the PI, which the board layouts above must not show.
FORECAST_TODAY = PI_START + timedelta(days=SPRINT_DAYS * 2 + 3)
FORECAST_OPTIONS = {"show_provenance": "true"}
# Items done in their sprint but not committed at planning: the uncommitted part.
UNCOMMITTED = {"Push opt-in", "Fix rounding on totals", "Crash on Android 12"}


def _ok(resp_json: dict[str, Any], what: str) -> dict[str, Any]:
    if "system_id" not in resp_json:
        raise RuntimeError(f"{what} failed: {resp_json}")
    return resp_json


async def _build_demo_pi(client: AsyncClient) -> str:
    project = _ok((await client.post("/api/v1/projects/", json={"name": "Demo"})).json(), "project")
    pid = project["system_id"]
    pi = _ok((await client.post(f"/api/v1/projects/{pid}/pis", json={
        "name": "PI 2027.1", "state": "draft",
        "start_date": PI_START.isoformat(),
        "end_date": (PI_START + timedelta(days=SPRINT_DAYS * 5 - 3)).isoformat(),
    })).json(), "PI")
    pi_id = pi["system_id"]

    sprints = sorted(
        (await client.get(f"/api/v1/pis/{pi_id}/sprints")).json(),
        key=lambda s: s["sprint_index"] if s["sprint_index"] is not None else 99,
    )
    for i, sprint in enumerate(s for s in sprints if s["sprint_index"] is not None):
        start = PI_START + timedelta(days=SPRINT_DAYS * i)
        await client.patch(f"/api/v1/sprints/{sprint['system_id']}", json={
            "available": SPRINT_AVAILABLE[i % len(SPRINT_AVAILABLE)],
            "start_date": start.isoformat(),
            "end_date": (start + timedelta(days=SPRINT_DAYS - 3)).isoformat(),
        })

    next_id = 100
    for team, features in DEMO_PLAN.items():
        lane = _ok((await client.post(f"/api/v1/pis/{pi_id}/swimlines", json={"name": team})).json(), "swimlane")
        for feature_title, pbis in features:
            next_id += 1
            feature = _ok((await client.post(f"/api/v1/projects/{pid}/features", json={
                "title": feature_title, "id": next_id,
            })).json(), "feature")
            await client.patch(f"/api/v1/features/{feature['system_id']}", json={
                "location": "pi", "pi_id": pi_id, "swimlane_id": lane["system_id"],
            })
            for title, effort, sprint_index, item_type in pbis:
                next_id += 1
                pbi = _ok((await client.post(f"/api/v1/projects/{pid}/pbis", json={
                    "title": title, "id": next_id, "effort": effort, "item_type": item_type,
                    "parent_feature_system_id": feature["system_id"],
                })).json(), "PBI")
                await client.post(f"/api/v1/pbis/{pbi['system_id']}/place",
                                  json={"sprint_index": sprint_index})

    # Two events close enough to stack in the timeline band, as they would on the board.
    for name, offset, color in [("Beta release", SPRINT_DAYS * 2 + 4, "green"),
                                ("Customer demo", SPRINT_DAYS * 2 + 7, "blue"),
                                ("Go / No-Go", SPRINT_DAYS * 4 + 2, "orange")]:
        await client.post(f"/api/v1/pis/{pi_id}/events", json={
            "name": name, "event_date": (PI_START + timedelta(days=offset)).isoformat(),
            "color": color,
        })

    # A team serving the project, with a holiday that costs it three days in Sprint 4.
    team = _ok((await client.post("/api/v1/teams", json={"name": "Demo team"})).json(), "team")
    await client.post(f"/api/v1/teams/{team['system_id']}/projects", json={"project_id": pid})
    for member in ("Alex", "Sam", "Kim"):
        await client.post(f"/api/v1/teams/{team['system_id']}/members", json={
            "name": member, "pattern": {"effective_from": PI_START.isoformat()},
        })
    calendar = _ok((await client.post("/api/v1/holiday-calendars", json={"name": "Demo"})).json(), "calendar")
    await client.post(f"/api/v1/holiday-calendars/{calendar['system_id']}/entries", json={
        "label": "Carnival",
        "start_date": (PI_START + timedelta(days=SPRINT_DAYS * 3 + 2)).isoformat(),
        "end_date": (PI_START + timedelta(days=SPRINT_DAYS * 3 + 4)).isoformat(),
    })
    await client.put(f"/api/v1/teams/{team['system_id']}/holiday-calendars/{calendar['system_id']}")
    return str(pi_id)


async def _finish_two_sprints(client: AsyncClient, db: AsyncSession, pi_id: str) -> None:
    """Mark Sprints 1 and 2 done, as a CSV import would, then start the PI to save its plan."""
    pi = (await client.get(f"/api/v1/pis/{pi_id}")).json()
    pid = pi["project_id"]
    # Vocabulary is written under the edit lock.
    (await client.post(f"/api/v1/projects/{pid}/edit-lock/acquire")).raise_for_status()
    done = {
        item_type: _ok((await client.post(f"/api/v1/projects/{pid}/states/", json={
            "item_type": item_type, "value": "Done", "category": "done",
        })).json(), "state")["system_id"]
        for item_type in ("story", "bug")
    }
    pbis = (await client.get(f"/api/v1/projects/{pid}/pbis")).json()
    planned = {title: sprint for features in DEMO_PLAN.values() for _, items in features
               for title, _, sprint, _ in items}
    for pbi in pbis:
        sprint = planned.get(pbi["title"])
        if sprint is None or sprint > 1:
            continue
        resp = await client.patch(f"/api/v1/pbis/{pbi['system_id']}", json={"state_id": done[pbi["item_type"]]})
        resp.raise_for_status()
        resp = await client.patch(f"/api/v1/pbis/{pbi['system_id']}", json={
            "completed_on": (PI_START + timedelta(days=SPRINT_DAYS * sprint + 8)).isoformat(),
        })
        resp.raise_for_status()
        if pbi["title"] not in UNCOMMITTED:
            # Only the CSV import writes the flag: set it as one would.
            await db.execute(update(PBI).where(PBI.system_id == pbi["system_id"]).values(committed=True))
    await db.commit()
    resp = await client.patch(f"/api/v1/pis/{pi_id}", json={"state": "in_progress"})
    resp.raise_for_status()


def _write_png(content: bytes, path: Path) -> None:
    image: Image.Image = Image.open(io.BytesIO(content))
    if image.width > MAX_WIDTH:
        height = round(image.height * MAX_WIDTH / image.width)
        image = image.resize((MAX_WIDTH, height), Image.Resampling.LANCZOS)
    image.save(path, format="PNG", optimize=True)


async def main() -> None:
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    async with factory() as db:
        async def override_get_session() -> AsyncIterator[AsyncSession]:
            yield db

        fastapi_app.dependency_overrides[get_session] = override_get_session
        await users_module.create(db, username="demo", password_hash=hash_password("demo"),
                                  display_name="Demo", role=Role.admin)
        async with AsyncClient(transport=ASGITransport(app=fastapi_app), base_url="https://demo") as client:
            resp = await client.post("/api/v1/auth/login", json={"username": "demo", "password": "demo"})
            resp.raise_for_status()
            pi_id = await _build_demo_pi(client)

            OUT_DIR.mkdir(parents=True, exist_ok=True)
            for layout, params in LAYOUT_OPTIONS.items():
                resp = await client.get(f"/api/v1/pis/{pi_id}/export/png",
                                        params={"layout": layout, **params})
                resp.raise_for_status()
                path = OUT_DIR / f"{layout}.png"
                _write_png(resp.content, path)
                print(f"wrote {path} ({path.stat().st_size // 1024} KB)")

            for module in (_pi_forecast, _achievement_report):
                module.utc_today = lambda: FORECAST_TODAY  # type: ignore[attr-defined]
            await _finish_two_sprints(client, db, pi_id)
            resp = await client.get(f"/api/v1/pis/{pi_id}/export/png",
                                    params={"layout": "forecast", **FORECAST_OPTIONS})
            resp.raise_for_status()
            path = OUT_DIR / "forecast.png"
            _write_png(resp.content, path)
            print(f"wrote {path} ({path.stat().st_size // 1024} KB)")
        fastapi_app.dependency_overrides.clear()
    await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
