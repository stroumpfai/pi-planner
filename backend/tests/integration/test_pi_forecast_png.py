"""The Forecast layout of the PNG export over the API (spec/png-export.md).

The figures are tested in `tests/unit/test_pi_forecast_png.py`; these tests watch the
endpoint: it renders the forecast for a PI the board layouts would show as empty, for a
project no team serves, and passes its options through.
"""
import io
from datetime import date

import pytest
from PIL import Image

from tests.integration.test_team_achievement import S1, S2, S3, Board, _project, _team

TODAY = date(2026, 4, 28)


@pytest.fixture(autouse=True)
def _today(monkeypatch):
    for module in ("pi_forecast", "achievement_report"):
        monkeypatch.setattr(f"app.services.{module}.utc_today", lambda: TODAY)


def _url(pi_id: str, **params: str) -> str:
    query = "&".join(f"{k}={v}" for k, v in {"layout": "forecast", **params}.items())
    return f"/api/v1/pis/{pi_id}/export/png?{query}"


def _size(content: bytes) -> tuple[int, int]:
    return Image.open(io.BytesIO(content)).size


async def _served_pi(client, db, *, lanes: bool = True) -> str:
    team = await _team(client)
    project = await _project(client, team["system_id"], "Alpha", "pts",
                             share_pct=100, available_source="factor", units_per_pd=1.0)
    board = Board(db, project["system_id"])
    pi, lane, _ = await board.pi("Q2", [S1, S2, S3])
    if lanes:
        await board.item("Planned", effort=5, placed=(lane, 0))
    else:
        await db.delete(lane)
    await db.commit()
    return pi.system_id


async def test_a_running_pi_with_a_saved_plan(client, db):
    pi_id = await _served_pi(client, db)
    resp = await client.patch(f"/api/v1/pis/{pi_id}", json={"state": "in_progress"})  # saves the plan
    assert resp.status_code == 200, resp.text

    resp = await client.get(_url(pi_id))
    assert resp.status_code == 200
    assert resp.headers["content-type"] == "image/png"
    assert resp.content.startswith(b"\x89PNG")


async def test_a_pi_without_swimlanes_still_has_a_forecast(client, db):
    pi_id = await _served_pi(client, db, lanes=False)
    resp = await client.get(_url(pi_id))
    assert resp.status_code == 200
    assert resp.content.startswith(b"\x89PNG")


async def test_a_project_no_team_serves(client):
    project = (await client.post("/api/v1/projects/", json={"name": "Lonely"})).json()
    pi = (await client.post(f"/api/v1/projects/{project['system_id']}/pis",
                            json={"name": "PI 1", "state": "draft"})).json()
    resp = await client.get(_url(pi["system_id"]))
    assert resp.status_code == 200
    assert resp.content.startswith(b"\x89PNG")


async def test_the_options_reach_the_image(client, db):
    pi_id = await _served_pi(client, db)
    plain = (await client.get(_url(pi_id))).content
    summary = (await client.get(_url(pi_id, show_forecast_summary="true"))).content
    no_tags = (await client.get(_url(pi_id, show_provenance="false"))).content
    dated = (await client.get(_url(pi_id, show_export_date="true"))).content

    assert _size(summary)[0] > _size(plain)[0]
    assert no_tags != plain
    assert _size(dated)[1] > _size(plain)[1]


async def test_a_reader_exports_it(reader_client, client, db):
    pi_id = await _served_pi(client, db)
    resp = await reader_client.get(_url(pi_id))
    assert resp.status_code == 200
