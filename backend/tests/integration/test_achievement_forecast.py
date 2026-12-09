"""The Achievement forecast through the endpoint (spec/achievement-forecast.md §3).

The maths is unit-tested in `tests/unit/test_achievement_forecast.py`. These tests
watch what only the assembly decides: which items the query counts as committed,
which window the team asks for, which sprint is running today, and that a
narrowed date window shows the same figures as the full calendar.

One full-time member gives 10 PD a sprint; the project takes all of it at a
factor of 1.0, so Capacity is 10 in every sprint.
"""
from datetime import date

import pytest

from app.services.events import team_channel
from app.services.team_events import ACHIEVEMENT_CHANGED
from tests.integration.test_team_achievement import (
    _TEAMS,
    S1,
    S2,
    S3,
    Board,
    _achievement,
    _project,
    _row,
    _team,
)


@pytest.fixture
async def forecast(client, db) -> dict:
    """Alpha over S1–S3: 4 pts achieved in S1, 6 in S2, nothing in S3.

    Placed in S1: a committed story (5), an uncommitted story (3), and a bug
    flagged committed (2) that must still count as uncommitted.
    Placed in S3, ahead: an unflagged story (8), uncommitted.
    """
    team = await _team(client)
    alpha = await _project(
        client, team["system_id"], "Alpha", "pts",
        share_pct=100, available_source="factor", units_per_pd=1.0,
    )
    board = Board(db, alpha["system_id"])
    _, lane, _ = await board.pi("Q2", [S1, S2, S3])
    done = await board.state("story", "Done", "done")
    await board.state("bug", "Closed", "done")
    await board.item("Committed story", effort=5, placed=(lane, 0), committed=True)
    await board.item("Uncommitted story", effort=3, placed=(lane, 0))
    await board.item("Bug", effort=2, item_type="bug", placed=(lane, 0), committed=True)
    await board.item("Ahead", effort=8, placed=(lane, 2))
    await board.item("Done in S1", effort=4, state=done, completed_on=date(2026, 4, 10))
    await board.item("Done in S2", effort=6, state=done, completed_on=date(2026, 4, 28))
    await db.commit()
    return {"team": team, "alpha": alpha}


async def _patch_team(client, team_id: str, body: dict):
    etag = (await client.get(f"{_TEAMS}/{team_id}")).headers["ETag"]
    return await client.patch(f"{_TEAMS}/{team_id}", json=body, headers={"If-Match": etag})


# ── committed ────────────────────────────────────────────────────────────────


async def test_only_flagged_stories_are_committed_and_bugs_never(client, forecast):
    alpha = _row(await _achievement(client, forecast["team"]["system_id"]), "Alpha")
    assert alpha["effort"] == [10.0, 0.0, 8.0]
    assert alpha["committed"] == [5.0, 0.0, 0.0]
    assert alpha["uncommitted"] == [5.0, 0.0, 8.0]


# ── forecast ─────────────────────────────────────────────────────────────────


async def test_the_forecast_over_closed_sprints(client, forecast):
    body = await _achievement(client, forecast["team"]["system_id"])
    alpha = _row(body, "Alpha")

    assert body["forecast_sprints"] == 5
    assert alpha["pd_given"] == [pytest.approx(10.0)] * 3
    # S3 is closed but achieved nothing: not a measurement, so S2's average carries.
    assert alpha["measured"] == [True, True, False]
    assert alpha["avg_capacity"] == [pytest.approx(10.0)] * 3
    assert alpha["avg_velocity"] == [pytest.approx(4.0), pytest.approx(5.0), pytest.approx(5.0)]
    assert alpha["planning_factor"] == [
        pytest.approx(0.4), pytest.approx(0.5), pytest.approx(0.5),
    ]
    assert alpha["predicted_velocity"] == [None, pytest.approx(4.0), pytest.approx(5.0)]


async def test_the_running_sprint_is_not_measured(client, forecast, monkeypatch):
    monkeypatch.setattr(
        "app.services.achievement_report.utc_today", lambda: date(2026, 4, 28)
    )
    alpha = _row(await _achievement(client, forecast["team"]["system_id"]), "Alpha")
    assert alpha["achieved"][1] == 6.0  # shown as it stands …
    assert alpha["measured"] == [True, False, False]  # … but not averaged
    assert alpha["avg_velocity"] == [pytest.approx(4.0)] * 3


async def test_a_date_window_shows_the_full_calendars_figures(client, forecast):
    team_id = forecast["team"]["system_id"]
    full = _row(await _achievement(client, team_id), "Alpha")
    narrowed = _row(
        await _achievement(client, team_id, **{"from": S3[0].isoformat()}), "Alpha"
    )
    assert narrowed["achieved"] == [0.0]
    for key in ("measured", "avg_capacity", "avg_velocity", "planning_factor", "predicted_velocity"):
        assert narrowed[key] == [full[key][2]], key


async def test_the_team_rows_in_pd(client, forecast):
    team = (await _achievement(client, forecast["team"]["system_id"]))["team"]
    assert team["effort_pd"] == [pytest.approx(10.0), 0.0, pytest.approx(8.0)]
    assert team["achieved_pd"] == [pytest.approx(4.0), pytest.approx(6.0), 0.0]
    assert team["realised_of_effort"] == [pytest.approx(0.4), None, 0.0]
    assert team["realised"] == [pytest.approx(0.4), pytest.approx(0.6), 0.0]


# ── the team's window ────────────────────────────────────────────────────────


async def test_a_new_team_averages_five_sprints(client):
    team = await _team(client)
    assert team["forecast_sprints"] == 5


async def test_the_team_window_drives_the_averages(client, forecast):
    team_id = forecast["team"]["system_id"]
    resp = await _patch_team(client, team_id, {"forecast_sprints": 1})
    assert resp.status_code == 200, resp.text
    assert resp.json()["forecast_sprints"] == 1

    body = await _achievement(client, team_id)
    alpha = _row(body, "Alpha")
    assert body["forecast_sprints"] == 1
    assert alpha["avg_velocity"] == [pytest.approx(4.0), pytest.approx(6.0), pytest.approx(6.0)]
    assert alpha["predicted_velocity"] == [None, pytest.approx(4.0), pytest.approx(6.0)]


@pytest.mark.parametrize("value", [0, 13, -1])
async def test_a_window_outside_one_to_twelve_is_refused(client, value):
    team = await _team(client)
    resp = await _patch_team(client, team["system_id"], {"forecast_sprints": value})
    assert resp.status_code == 422


async def test_changing_the_window_tells_the_achievement_view(client, monkeypatch):
    team = await _team(client)
    events: list[tuple[str, str, dict]] = []

    async def fake_broadcast(channel, event_type, data):
        events.append((channel, event_type, data))

    from app.services.events import broadcaster
    monkeypatch.setattr(broadcaster, "broadcast", fake_broadcast)
    team_id = team["system_id"]
    changed = (team_channel(team_id), ACHIEVEMENT_CHANGED, {"team_id": team_id})

    assert (await _patch_team(client, team_id, {"forecast_sprints": 3})).status_code == 200
    assert events.count(changed) == 1

    events.clear()
    assert (await _patch_team(client, team_id, {"forecast_sprints": 3})).status_code == 200
    assert changed not in events  # no change, no refetch

    events.clear()
    assert (await _patch_team(client, team_id, {"name": "Renamed"})).status_code == 200
    assert changed not in events

