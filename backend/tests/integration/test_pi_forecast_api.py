"""The PI forecast over the API (spec/pi-plan-baseline.md, Part 2 step 3).

The figures are tested on the service in `test_pi_forecast.py`; these tests watch
the routes: who may read and save, when a plan is saved, what a save replaces,
the snapshot guard, and how the response lays the saved plan over the sprints.
"""
from datetime import date

import pytest
from sqlalchemy import select

from app.models.activity_log import ActivityLog
from app.models.pi_plan_baseline import PIPlanBaseline
from app.models.project_snapshot import ProjectSnapshot
from tests.integration.test_team_achievement import S1, S2, S3, Board, _project, _team

TODAY = date(2026, 4, 28)


@pytest.fixture(autouse=True)
def _today(monkeypatch):
    for module in ("pi_forecast", "achievement_report"):
        monkeypatch.setattr(f"app.services.{module}.utc_today", lambda: TODAY)


@pytest.fixture
def events(monkeypatch) -> list[tuple[str, str, dict]]:
    sent: list[tuple[str, str, dict]] = []

    async def fake_broadcast(channel, event_type, data):
        sent.append((channel, event_type, data))

    from app.services.events import broadcaster
    monkeypatch.setattr(broadcaster, "broadcast", fake_broadcast)
    return sent


@pytest.fixture
async def alpha(client, db) -> dict:
    """Alpha, served by Platform, with a draft PI over S1–S3 and 5 pts placed in S1."""
    team = await _team(client)
    project = await _project(
        client, team["system_id"], "Alpha", "pts",
        share_pct=100, available_source="factor", units_per_pd=1.0,
    )
    board = Board(db, project["system_id"])
    pi, lane, sprints = await board.pi("Q2", [S1, S2, S3])
    await board.item("Planned", effort=5, placed=(lane, 0))
    await db.commit()
    return {
        "team": team, "project": project, "pi_id": pi.system_id,
        "sprints": [s.system_id for s in sprints], "board": board, "lane": lane,
    }


def _forecast_url(pi_id: str) -> str:
    return f"/api/v1/pis/{pi_id}/forecast"


def _save_url(pi_id: str) -> str:
    return f"/api/v1/pis/{pi_id}/plan-baseline"


async def _set_state(client, pi_id: str, state: str):
    resp = await client.patch(f"/api/v1/pis/{pi_id}", json={"state": state})
    assert resp.status_code == 200, resp.text
    return resp


async def _baseline(db, pi_id: str) -> PIPlanBaseline | None:
    return (await db.execute(
        select(PIPlanBaseline)
        .where(PIPlanBaseline.pi_id == pi_id)
        .execution_options(populate_existing=True)
    )).scalar_one_or_none()


# ── the read ─────────────────────────────────────────────────────────────────


async def test_a_draft_reads_live_figures_and_no_baseline(client, alpha):
    resp = await client.get(_forecast_url(alpha["pi_id"]))
    assert resp.status_code == 200, resp.text
    body = resp.json()

    assert body["pi_state"] == "draft"
    assert body["effort_unit"] == "pts"
    assert body["last_csv_import_at"] is None
    assert [s["sprint_id"] for s in body["sprints"]] == alpha["sprints"]
    assert [s["status"] for s in body["sprints"]] == ["closed", "running", "future"]
    assert body["plan"] == [5.0, None, None]
    # S1 is closed but the project has no done State: a figure of null, not 0.
    assert body["achieved"] == [
        {"achieved": None, "committed": None, "uncommitted": None}, None, None,
    ]
    [team] = body["teams"]
    assert team["team_name"] == "Platform"
    assert [s["available_pd"] for s in team["live"]] == [pytest.approx(10.0)] * 3
    assert body["baseline"] is None


async def test_a_reader_reads_but_cannot_save(client, reader_client, alpha):
    await _set_state(client, alpha["pi_id"], "in_progress")
    assert (await reader_client.get(_forecast_url(alpha["pi_id"]))).status_code == 200
    assert (await reader_client.post(_save_url(alpha["pi_id"]))).status_code == 403


async def test_an_unknown_pi_is_404(client):
    assert (await client.get(_forecast_url("nope"))).status_code == 404
    assert (await client.post(_save_url("nope"))).status_code == 404


# ── the save at the start ────────────────────────────────────────────────────


async def test_starting_the_pi_saves_its_plan(client, db, alpha, events):
    await _set_state(client, alpha["pi_id"], "in_progress")

    baseline = await _baseline(db, alpha["pi_id"])
    assert baseline is not None
    assert baseline.trigger == "pi_started"
    snapshot = await db.get(ProjectSnapshot, baseline.snapshot_id)
    assert snapshot is not None and snapshot.name == "Q2 plan · 28.04.2026"
    # The snapshot was taken inside the start: it holds the PI as started.
    [saved_pi] = snapshot.snapshot_data["project"]["pis"]
    assert saved_pi["state"] == "in_progress"

    saved = (await client.get(_forecast_url(alpha["pi_id"]))).json()["baseline"]
    assert saved["trigger"] == "pi_started"
    assert saved["saved_by"] == "testuser"
    assert saved["plan"] == [5.0, None, None]
    [team] = saved["teams"]
    assert [s["available_pd"] for s in team["sprints"]] == [pytest.approx(10.0)] * 3

    plan_saved = [e for e in events if e[1] == "pi:plan_saved"]
    assert plan_saved == [
        (alpha["project"]["system_id"], "pi:plan_saved",
         {"system_id": alpha["pi_id"], "trigger": "pi_started"}),
    ]
    logged = (await db.execute(
        select(ActivityLog).where(ActivityLog.action == "pi.plan_saved")
    )).scalars().all()
    assert [entry.details["trigger"] for entry in logged] == ["pi_started"]


async def test_back_to_draft_keeps_the_plan_and_a_new_start_replaces_it(client, db, alpha):
    await _set_state(client, alpha["pi_id"], "in_progress")
    first = await _baseline(db, alpha["pi_id"])
    assert first is not None
    first_snapshot = first.snapshot_id

    await _set_state(client, alpha["pi_id"], "draft")
    kept = await _baseline(db, alpha["pi_id"])
    assert kept is not None and kept.snapshot_id == first_snapshot

    await alpha["board"].item("Added in draft", effort=3, placed=(alpha["lane"], 1))
    await db.commit()
    await _set_state(client, alpha["pi_id"], "in_progress")

    again = await _baseline(db, alpha["pi_id"])
    assert again is not None
    assert again.plan[1]["effort"] == 3.0
    assert again.snapshot_id != first_snapshot
    assert await db.get(ProjectSnapshot, first_snapshot) is None


async def test_closing_or_renaming_saves_nothing(client, db, alpha):
    resp = await client.patch(f"/api/v1/pis/{alpha['pi_id']}", json={"name": "Renamed"})
    assert resp.status_code == 200
    assert await _baseline(db, alpha["pi_id"]) is None
    await _set_state(client, alpha["pi_id"], "closed")
    assert await _baseline(db, alpha["pi_id"]) is None


# ── Save plan again ──────────────────────────────────────────────────────────


async def test_save_plan_again_replaces_the_plan(client, db, alpha, events):
    await _set_state(client, alpha["pi_id"], "in_progress")
    await alpha["board"].item("Added mid-PI", effort=2, placed=(alpha["lane"], 2))
    await db.commit()
    events.clear()

    resp = await client.post(_save_url(alpha["pi_id"]))
    assert resp.status_code == 200, resp.text
    saved = resp.json()["baseline"]
    assert saved["trigger"] == "resaved"
    assert saved["plan"] == [5.0, None, 2.0]
    assert [e[1] for e in events] == ["pi:plan_saved"]
    assert len((await db.execute(select(PIPlanBaseline))).scalars().all()) == 1


@pytest.mark.parametrize(("state", "code"), [("draft", "PI_NOT_STARTED"), ("closed", "PI_CLOSED")])
async def test_save_plan_again_needs_a_running_pi(client, alpha, state, code):
    if state == "closed":
        await _set_state(client, alpha["pi_id"], "closed")
    resp = await client.post(_save_url(alpha["pi_id"]))
    assert resp.status_code == 409
    assert resp.json()["detail"]["error"] == code


async def test_save_plan_again_respects_the_edit_lock(client, editor_client, alpha):
    await _set_state(client, alpha["pi_id"], "in_progress")
    acquired = await editor_client.post(
        f"/api/v1/projects/{alpha['project']['system_id']}/edit-lock/acquire"
    )
    assert acquired.status_code == 200, acquired.text
    assert (await client.post(_save_url(alpha["pi_id"]))).status_code == 409


# ── the snapshots ────────────────────────────────────────────────────────────


async def test_the_plans_snapshot_is_labelled_and_cannot_be_deleted(client, db, alpha):
    project_id = alpha["project"]["system_id"]
    await _set_state(client, alpha["pi_id"], "in_progress")
    plain = await client.post(f"/api/v1/projects/{project_id}/snapshots/", json={"name": "Mine"})
    assert plain.status_code == 201

    listed = (await client.get(f"/api/v1/projects/{project_id}/snapshots/")).json()
    labels = {s["name"]: s["pi_plan_of"] for s in listed}
    assert labels == {"Mine": None, "Q2 plan · 28.04.2026": "Q2"}

    held = next(s for s in listed if s["pi_plan_of"] == "Q2")
    resp = await client.delete(f"/api/v1/projects/{project_id}/snapshots/{held['system_id']}")
    assert resp.status_code == 409
    assert resp.json()["detail"]["error"] == "SNAPSHOT_HOLDS_PI_PLAN"
    assert resp.json()["detail"]["details"] == {"pi_name": "Q2"}

    resp = await client.delete(
        f"/api/v1/projects/{project_id}/snapshots/{plain.json()['system_id']}"
    )
    assert resp.status_code == 204


# ── the saved plan over today's sprints ──────────────────────────────────────


async def test_a_saved_sprint_that_is_gone_is_dropped_and_a_new_one_reads_null(client, db, alpha):
    await _set_state(client, alpha["pi_id"], "in_progress")
    baseline = await _baseline(db, alpha["pi_id"])
    assert baseline is not None
    first, second, third = alpha["sprints"]
    baseline.plan = [
        {"sprint_id": "gone", "effort": 7.0},
        {"sprint_id": first, "effort": 5.0},
        {"sprint_id": third, "effort": 1.0},
    ]
    team = baseline.teams[0]
    baseline.teams = [{**team, "sprints": [s for s in team["sprints"] if s["sprint_id"] != second]}]
    await db.commit()

    saved = (await client.get(_forecast_url(alpha["pi_id"]))).json()["baseline"]
    assert saved["plan"] == [5.0, None, 1.0]
    sprints = saved["teams"][0]["sprints"]
    assert sprints[1] is None
    assert sprints[0] is not None and sprints[2] is not None
