"""One PI end to end: the Achievement view and the PI forecast modal agree with hand maths.

The scenario first run over MCP against a live instance (10 Dec 2026), kept here so
it runs with every check. The figures are tested piece by piece in
`test_team_achievement.py`, `test_achievement_forecast.py` and `test_pi_forecast*.py`;
this test reads both endpoints over one board that mixes every rule at once,
and asserts every figure against a value worked out by hand before the run.

The team: two full-time members, a 3-sprint forecast window, 50 % of their time on
the project at 2 pts per PD. Member 1 is off for 2 days in S2. D and F are the
stories flagged committed (*), so S2 splits into committed and uncommitted.

Five fortnights; today is 10 Dec, so S1–S3 are closed, S4 runs, S5 is ahead:

    S1 26.10–06.11   S2 09.11–20.11   S3 23.11–04.12   S4 07.12–18.12   S5 21.12–01.01

| item | type  | pts | placed  | done on | lands in                        |
|------|-------|-----|---------|---------|---------------------------------|
| A    | story |  5  | S1      | 28.10   | S1                              |
| B    | story |  3  | S1      | 06.11   | S1 (its last day)               |
| C    | story |  2  | S1      | 12.11   | S2 (the date wins, not the plan)|
| D*   | story |  8  | S2      | 09.11   | S2 (its first day)              |
| E    | bug   |  3  | S2      | 13.11   | S2                              |
| F*   | story |  5  | S2      | –       |                                 |
| G    | story | 13  | S3      | 30.11   | S3                              |
| H    | story |  5  | S3      | –       |                                 |
| I    | story |  2  | S3      | 01.10   | outside the calendar            |
| J    | story |  8  | S4      | 08.12   | S4 (running: not measured)      |
| K    | story |  5  | S4      | –       |                                 |
| L    | story |  8  | S5      | –       |                                 |
| M    | story |  1  | backlog | 25.11   | S3 (placement is irrelevant)    |
"""
from datetime import date

import pytest
from sqlalchemy import select

from app.models.group import Group
from tests.integration.test_achievement_forecast import _patch_team
from tests.integration.test_team_achievement import _TEAMS, Board, _achievement, _project, _row, _team

TODAY = date(2026, 12, 10)

S1 = (date(2026, 10, 26), date(2026, 11, 6))
S2 = (date(2026, 11, 9), date(2026, 11, 20))
S3 = (date(2026, 11, 23), date(2026, 12, 4))
S4 = (date(2026, 12, 7), date(2026, 12, 18))
S5 = (date(2026, 12, 21), date(2027, 1, 1))

PROJECT = "Forecast scenario"


@pytest.fixture(autouse=True)
def _today(monkeypatch):
    for module in ("pi_forecast", "achievement_report"):
        monkeypatch.setattr(f"app.services.{module}.utc_today", lambda: TODAY)


def approx(values: list[float | None]) -> list:
    return [None if v is None else pytest.approx(v) for v in values]


async def _absent(client, team_id: str, member_id: str, start: str, end: str) -> None:
    resp = await client.post(
        f"{_TEAMS}/{team_id}/absences",
        json={"member_ids": [member_id], "kind": "range", "start_date": start, "end_date": end},
    )
    assert resp.status_code == 201, resp.text


@pytest.fixture
async def scenario(client, db) -> dict:
    team = await _team(client, "Forecast team", members=2)
    team_id = team["system_id"]
    assert (await _patch_team(client, team_id, {"forecast_sprints": 3})).status_code == 200
    members = (await client.get(f"{_TEAMS}/{team_id}/members")).json()
    await _absent(client, team_id, members[1]["system_id"], "2026-11-10", "2026-11-11")
    project = await _project(
        client, team_id, PROJECT, "pts",
        share_pct=50, available_source="factor", units_per_pd=2.0,
    )

    board = Board(db, project["system_id"])
    pi, lane, _ = await board.pi("PI T", [S1, S2, S3, S4, S5])
    await board.state("story", "New", "not_started")
    done = await board.state("story", "Done", "done")
    bug_done = await board.state("bug", "Done", "done")

    async def item(title, effort, sprint, done_on=None, item_type="story", committed=False):
        return await board.item(
            title, effort=effort, item_type=item_type, committed=committed,
            placed=(lane, sprint) if sprint is not None else None,
            state=(bug_done if item_type == "bug" else done) if done_on else None,
            completed_on=done_on,
        )

    await item("A", 5, 0, date(2026, 10, 28))
    await item("B", 3, 0, date(2026, 11, 6))
    await item("C", 2, 0, date(2026, 11, 12))
    await item("D", 8, 1, date(2026, 11, 9), committed=True)
    await item("E", 3, 1, date(2026, 11, 13), item_type="bug")
    await item("F", 5, 1, committed=True)
    await item("G", 13, 2, date(2026, 11, 30))
    await item("H", 5, 2)
    await item("I", 2, 2, date(2026, 10, 1))
    await item("J", 8, 3, date(2026, 12, 8))
    k = await item("K", 5, 3)
    await item("L", 8, 4)
    await item("M", 1, None, date(2026, 11, 25))
    await db.commit()
    return {"team_id": team_id, "members": members, "pi_id": pi.system_id, "k": k}


# The forecast over the full calendar, by hand. Capacity is 2 members × 10 days × 50 %,
# less Member 1's 2 days in S2; the window is 3 sprints; S4 and S5 are not measured,
# so they carry S3's Ø velocity.
PD = [10.0, 9.0, 10.0, 10.0, 10.0]
AVG_CAPACITY = [10.0, 9.5, 29 / 3, 29 / 3, 10.0]
AVG_VELOCITY = [8.0, 10.5, 35 / 3, 35 / 3, 35 / 3]
PLANNING_FACTOR = [0.8, 10.5 / 9.5, 35 / 29, 35 / 29, 35 / 30]
PREDICTED = [None, 7.2, 10 * 10.5 / 9.5, 10 * 35 / 29, 10 * 35 / 29]


async def test_the_achievement_view(client, scenario):
    body = await _achievement(client, scenario["team_id"])
    row = _row(body, PROJECT)

    assert row["effort"] == [10.0, 16.0, 20.0, 13.0, 8.0]
    # S2: D and F are committed (13); the bug E is the uncommitted rest.
    assert row["committed"] == [0.0, 13.0, 0.0, 0.0, 0.0]
    assert row["uncommitted"] == [10.0, 3.0, 20.0, 13.0, 8.0]
    assert row["achieved"] == [8.0, 13.0, 14.0, 8.0, 0.0]
    assert row["pd_given"] == approx(PD)
    assert row["measured"] == [True, True, True, False, False]
    assert row["avg_capacity"] == approx(AVG_CAPACITY)
    assert row["avg_velocity"] == approx(AVG_VELOCITY)
    assert row["planning_factor"] == approx(PLANNING_FACTOR)
    assert row["predicted_velocity"] == approx(PREDICTED)
    assert row["outside_calendar_points"] == 2.0
    assert row["done_undated_count"] == 0

    team = body["team"]
    assert team["available_pd"] == approx([20.0, 18.0, 20.0, 20.0, 20.0])
    assert team["achieved_pd"] == approx([4.0, 6.5, 7.0, 4.0, 0.0])
    assert team["effort_pd"] == approx([5.0, 8.0, 10.0, 6.5, 4.0])
    assert team["realised"] == approx([0.2, 6.5 / 18, 0.35, 0.2, 0.0])
    assert team["realised_of_effort"] == approx([0.8, 0.8125, 0.7, 4 / 6.5, 0.0])


async def test_a_window_shows_the_same_figures(client, scenario):
    window = {"from": "2026-11-23"}
    row = _row(await _achievement(client, scenario["team_id"], **window), PROJECT)
    assert row["achieved"] == [14.0, 8.0, 0.0]
    assert row["avg_capacity"] == approx(AVG_CAPACITY[2:])
    assert row["avg_velocity"] == approx(AVG_VELOCITY[2:])
    assert row["predicted_velocity"] == approx(PREDICTED[2:])


async def test_the_pi_forecast_of_a_draft(client, scenario):
    body = (await client.get(f"/api/v1/pis/{scenario['pi_id']}/forecast")).json()

    assert [s["status"] for s in body["sprints"]] == [
        "closed", "closed", "closed", "running", "future",
    ]
    assert body["plan"] == [10.0, 16.0, 20.0, 13.0, 8.0]
    # Done only for closed sprints: J, done in the running S4, is not shown yet.
    assert body["achieved"] == [
        {"achieved": 8.0, "committed": 0.0, "uncommitted": 8.0},
        # D (8) is done and committed; C (2) and the bug E (3) are not committed.
        {"achieved": 13.0, "committed": 8.0, "uncommitted": 5.0},
        {"achieved": 14.0, "committed": 0.0, "uncommitted": 14.0},
        None,
        None,
    ]
    [team] = body["teams"]
    assert [s["share_pct"] for s in team["live"]] == [50] * 5
    assert [s["available_pd"] for s in team["live"]] == approx(PD)
    assert [s["forecast"] for s in team["live"]] == approx(PREDICTED)
    # S4 is the first open sprint: its forecast stands on S3's averages.
    assert team["basis"] == {
        "avg_capacity": pytest.approx(29 / 3),
        "avg_velocity": pytest.approx(35 / 3),
        "planning_factor": pytest.approx(35 / 29),
    }
    assert body["baseline"] is None


async def test_the_saved_plan_holds_while_the_board_and_capacity_move(client, db, scenario):
    pi_id = scenario["pi_id"]
    resp = await client.patch(f"/api/v1/pis/{pi_id}", json={"state": "in_progress"})
    assert resp.status_code == 200, resp.text

    # After the save: K moves from S4 to S5, and Member 0 is off 2 days in S5.
    group = (await db.execute(
        select(Group).where(Group.system_id == scenario["k"].group_id)
    )).scalar_one()
    group.sprint_index = 4
    await db.commit()
    await _absent(
        client, scenario["team_id"], scenario["members"][0]["system_id"],
        "2026-12-21", "2026-12-22",
    )

    body = (await client.get(f"/api/v1/pis/{pi_id}/forecast")).json()
    [live] = body["teams"]
    saved = body["baseline"]
    [saved_team] = saved["teams"]

    assert body["plan"] == [10.0, 16.0, 20.0, 8.0, 13.0]
    assert [s["available_pd"] for s in live["live"]] == approx([*PD[:4], 9.0])
    assert [s["forecast"] for s in live["live"]] == approx([*PREDICTED[:4], 9 * 35 / 29])

    assert saved["trigger"] == "pi_started"
    assert saved["plan"] == [10.0, 16.0, 20.0, 13.0, 8.0]
    assert [s["available_pd"] for s in saved_team["sprints"]] == approx(PD)
    assert [s["forecast"] for s in saved_team["sprints"]] == approx(PREDICTED)

    # Save plan again: the saved plan becomes the board as it is now.
    resp = await client.post(f"/api/v1/pis/{pi_id}/plan-baseline")
    assert resp.status_code == 200, resp.text
    resaved = resp.json()["baseline"]
    assert resaved["trigger"] == "resaved"
    assert resaved["plan"] == [10.0, 16.0, 20.0, 8.0, 13.0]
    assert [s["forecast"] for s in resaved["teams"][0]["sprints"]] == approx(
        [*PREDICTED[:4], 9 * 35 / 29]
    )
