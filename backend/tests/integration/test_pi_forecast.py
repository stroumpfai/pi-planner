"""The PI forecast and the saved PI plan, as the service builds them (spec/pi-plan-baseline.md).

Step 2 has no route yet: these tests call `build_pi_forecast` and `save_pi_plan`
on a board written straight to the session, with the team set up over the API.
One full-time member gives 10 PD a sprint.
"""
from datetime import date

import pytest
from sqlalchemy import select

from app.models.pi_plan_baseline import PIPlanBaseline
from app.models.project_snapshot import ProjectSnapshot
from app.models.user import User
from app.services.pi_forecast import build_pi_forecast, save_pi_plan
from tests.integration.test_team_achievement import S1, S2, S3, Board, _project, _team

# Today, for every test: S1 is over, S2 is running, S3 is ahead.
TODAY = date(2026, 4, 28)


@pytest.fixture(autouse=True)
def _today(monkeypatch):
    for module in ("pi_forecast", "achievement_report"):
        monkeypatch.setattr(f"app.services.{module}.utc_today", lambda: TODAY)


async def _user(db) -> User:
    return (await db.execute(select(User).where(User.username == "testuser"))).scalar_one()


async def _alpha_board(client, db, *, share_pct: int = 100):
    team = await _team(client)
    alpha = await _project(
        client, team["system_id"], "Alpha", "pts",
        share_pct=share_pct, available_source="factor", units_per_pd=1.0,
    )
    board = Board(db, alpha["system_id"])
    pi, lane, sprints = await board.pi("Q2", [S1, S2, S3])
    return team, alpha, board, pi, lane, sprints


# ── the live figures ─────────────────────────────────────────────────────────


async def test_the_three_blocks_of_a_running_pi(client, db):
    team, _, board, pi, lane, sprints = await _alpha_board(client, db)
    done = await board.state("story", "Done", "done")
    closed = await board.state("bug", "Closed", "done")
    await board.item("Planned S1", effort=5, placed=(lane, 0), committed=True)
    await board.item("Planned S3", effort=8, placed=(lane, 2))
    await board.item("Committed, done", effort=3, state=done, completed_on=date(2026, 4, 6),
                     committed=True)
    await board.item("Unflagged, done", effort=1, state=done, completed_on=date(2026, 4, 17))
    await board.item("Flagged bug, done", effort=2, item_type="bug", state=closed,
                     completed_on=date(2026, 4, 10), committed=True)
    await board.item("Done in S2", effort=6, state=done, completed_on=date(2026, 4, 21))
    await board.item("Done, undated", effort=9, state=done)
    await db.commit()

    forecast = await build_pi_forecast(db, pi)

    assert [s.sprint_id for s in forecast.sprints] == [s.system_id for s in sprints]
    assert [s.label for s in forecast.sprints] == ["Sprint 1", "Sprint 2", "Sprint 3"]
    assert [s.status for s in forecast.sprints] == ["closed", "running", "future"]
    # Nothing placed in S2: no plan, not a plan of 0.
    assert [s.plan for s in forecast.sprints] == [5.0, None, 8.0]

    s1 = forecast.sprints[0].achieved
    assert s1 is not None
    # The bug is flagged, but a bug is never committed.
    assert (s1.achieved, s1.committed, s1.uncommitted) == (6.0, 3.0, 3.0)
    # S2 has achieved 6 so far, but it is not over: no figure yet.
    assert forecast.sprints[1].achieved is None
    assert forecast.sprints[2].achieved is None

    [figures] = forecast.teams
    assert (figures.team_id, figures.team_name) == (team["system_id"], "Platform")
    s1_team, s2_team, s3_team = figures.sprints
    assert s1_team is not None and s2_team is not None and s3_team is not None
    assert (s1_team.share_pct, s1_team.remaining) == (100, False)
    assert [f.available_pd for f in (s1_team, s2_team, s3_team)] == [pytest.approx(10.0)] * 3
    # Only the closed S1 is measured: 6 pts over 10 PD carries into S2 and S3.
    assert s1_team.forecast is None
    assert s2_team.forecast == pytest.approx(6.0)
    assert s3_team.forecast == pytest.approx(6.0)
    assert forecast.effort_unit == "pts"


async def test_a_project_without_a_done_state_has_no_achieved_figures(client, db):
    _, _, board, pi, _, _ = await _alpha_board(client, db)
    await board.item("Something", effort=3, completed_on=date(2026, 4, 8))
    await db.commit()

    s1 = (await build_pi_forecast(db, pi)).sprints[0].achieved
    assert s1 is not None
    assert (s1.achieved, s1.committed, s1.uncommitted) == (None, None, None)


async def test_a_pi_of_a_project_no_team_serves(client, db):
    resp = await client.post("/api/v1/projects/", json={"name": "Lonely"})
    board = Board(db, resp.json()["system_id"])
    pi, lane, _ = await board.pi("Q2", [S1, S2])
    done = await board.state("story", "Done", "done")
    await board.item("Planned", effort=4, placed=(lane, 1))
    await board.item("Done", effort=2, state=done, completed_on=date(2026, 4, 9))
    await db.commit()

    forecast = await build_pi_forecast(db, pi)

    assert forecast.teams == []
    # The board's own figures do not need a team.
    assert [s.plan for s in forecast.sprints] == [None, 4.0]
    s1 = forecast.sprints[0].achieved
    assert s1 is not None and s1.achieved == 2.0


async def test_the_pis_of_two_projects_one_team_serves(client, db):
    """The team calendar holds one sprint per date, taken from one of the projects.

    The other project's PI finds its columns by date (teams.md §6.8), so both PIs
    read the team's figures, each with its own share.
    """
    team = await _team(client)
    pis = {}
    for name, share in (("Alpha", 60), ("Beta", 40)):
        project = await _project(
            client, team["system_id"], name, "pts",
            share_pct=share, available_source="factor", units_per_pd=1.0,
        )
        pis[name], _, _ = await Board(db, project["system_id"]).pi("Q2", [S1, S2])
    await db.commit()

    for name, share, pd in (("Alpha", 60, 6.0), ("Beta", 40, 4.0)):
        [figures] = (await build_pi_forecast(db, pis[name])).teams
        for sprint in figures.sprints:
            assert sprint is not None, name
            assert sprint.share_pct == share
            assert sprint.available_pd == pytest.approx(pd)


# ── saving the plan ──────────────────────────────────────────────────────────


async def test_an_empty_board_saves_an_empty_plan(client, db):
    team, alpha, _, pi, _, sprints = await _alpha_board(client, db)
    await db.commit()

    baseline = await save_pi_plan(db, pi, await _user(db), "pi_started")
    await db.commit()

    assert baseline.trigger == "pi_started"
    assert baseline.saved_by == "testuser"
    assert baseline.plan == [{"sprint_id": s.system_id, "effort": None} for s in sprints]
    [saved_team] = baseline.teams
    assert saved_team["team_id"] == team["system_id"]
    assert saved_team["team_name"] == "Platform"
    assert [s["sprint_id"] for s in saved_team["sprints"]] == [s.system_id for s in sprints]
    assert saved_team["sprints"][0]["forecast"] is None  # nothing measured before S1

    snapshot = await db.get(ProjectSnapshot, baseline.snapshot_id)
    assert snapshot is not None
    assert snapshot.project_id == alpha["system_id"]
    assert snapshot.name == "Q2 plan · 28.04.2026"
    assert snapshot.created_by == "testuser"
    assert [p["system_id"] for p in snapshot.snapshot_data["project"]["pis"]] == [pi.system_id]


async def test_a_resave_replaces_the_baseline_and_its_snapshot(client, db):
    _, alpha, board, pi, lane, sprints = await _alpha_board(client, db)
    await db.commit()
    user = await _user(db)
    first = await save_pi_plan(db, pi, user, "pi_started")
    await db.commit()
    first_id, first_snapshot = first.system_id, first.snapshot_id

    await board.item("Added later", effort=5, placed=(lane, 0))
    await db.commit()
    second = await save_pi_plan(db, pi, user, "resaved")
    await db.commit()

    assert second.system_id == first_id  # one per PI, updated in place
    assert second.trigger == "resaved"
    assert second.plan[0] == {"sprint_id": sprints[0].system_id, "effort": 5.0}
    assert second.snapshot_id != first_snapshot
    assert await db.get(ProjectSnapshot, first_snapshot) is None
    baselines = (await db.execute(select(PIPlanBaseline))).scalars().all()
    assert len(baselines) == 1
    snapshots = (await db.execute(
        select(ProjectSnapshot).where(ProjectSnapshot.project_id == alpha["system_id"])
    )).scalars().all()
    assert [s.system_id for s in snapshots] == [second.snapshot_id]


async def test_a_save_leaves_out_the_sprints_the_team_does_not_serve(client, db):
    team = await _team(client)
    alpha = await _project(
        client, team["system_id"], "Alpha", "pts",
        share_pct=100, available_source="factor", units_per_pd=1.0,
    )
    # The second sprint has no dates: the team calendar cannot place it.
    pi, _, sprints = await Board(db, alpha["system_id"]).pi("Q2", [S1, None])
    await db.commit()

    baseline = await save_pi_plan(db, pi, await _user(db), "pi_started")

    [saved_team] = baseline.teams
    assert [s["sprint_id"] for s in saved_team["sprints"]] == [sprints[0].system_id]
    assert baseline.plan[1] == {"sprint_id": sprints[1].system_id, "effort": None}


async def test_the_basis_is_the_sprint_before_the_first_open_one(client, db):
    _, _, board, pi, _, _ = await _alpha_board(client, db)
    done = await board.state("story", "Done", "done")
    await board.item("Done in S1", effort=6, state=done, completed_on=date(2026, 4, 8))
    await db.commit()

    [team] = (await build_pi_forecast(db, pi)).teams
    assert team.forecast_sprints == 5
    # S2 is running: its forecast stands on S1's averages.
    assert team.basis is not None
    assert team.basis.avg_capacity == pytest.approx(10.0)
    assert team.basis.avg_velocity == pytest.approx(6.0)
    assert team.basis.planning_factor == pytest.approx(0.6)


async def test_no_basis_when_the_first_open_sprint_opens_the_calendar(client, db, monkeypatch):
    monkeypatch.setattr("app.services.pi_forecast.utc_today", lambda: date(2026, 4, 1))
    _, _, _, pi, _, _ = await _alpha_board(client, db)
    await db.commit()
    [team] = (await build_pi_forecast(db, pi)).teams
    assert team.basis is None
