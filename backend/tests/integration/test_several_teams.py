"""Several teams on one project (ADR 0027, ADR 0028, plan-multi-team.md).

Who owns what, what each team gives a sprint, and whose figures an item counts
in — with two teams where one was the rule.
"""
from datetime import date
from typing import Any

import pytest
from httpx import AsyncClient

from app.schemas import MAX_TEAMS_PER_PROJECT
from app.services.events import broadcaster, team_channel
from tests.integration.test_team_achievement import S1, S2, S3, Board

_TEAMS = "/api/v1/teams"
TODAY = date(2026, 4, 28)  # inside S2: S1 is closed


@pytest.fixture(autouse=True)
def _today(monkeypatch):
    for module in ("pi_forecast", "achievement_report", "sprint_available"):
        monkeypatch.setattr(f"app.services.{module}.utc_today", lambda: TODAY)


async def _project(client: AsyncClient, name: str = "Portal") -> str:
    resp = await client.post("/api/v1/projects/", json={"name": name})
    assert resp.status_code == 201, resp.text
    return str(resp.json()["system_id"])


async def _team(client: AsyncClient, name: str) -> str:
    resp = await client.post(_TEAMS, json={"name": name})
    assert resp.status_code == 201, resp.text
    team_id = str(resp.json()["system_id"])
    member = await client.post(
        f"{_TEAMS}/{team_id}/members",
        json={"name": f"{name} member", "pattern": {"effective_from": "2026-01-01"}},
    )
    assert member.status_code == 201, member.text
    return team_id


async def _assign(client: AsyncClient, team_id: str, project_id: str, **fields: Any) -> dict[str, Any]:
    resp = await client.post(
        f"{_TEAMS}/{team_id}/projects", json={"project_id": project_id, **fields}
    )
    assert resp.status_code == 201, resp.text
    return dict(resp.json())


async def _etag(client: AsyncClient, team_id: str, project_id: str) -> str:
    rows = (await client.get(f"{_TEAMS}/{team_id}/projects")).json()
    return str(next(r["etag"] for r in rows if r["project_id"] == project_id))


async def _update(client: AsyncClient, team_id: str, project_id: str, **fields: Any):
    return await client.patch(
        f"{_TEAMS}/{team_id}/projects/{project_id}", json=fields,
        headers={"If-Match": await _etag(client, team_id, project_id)},
    )


async def _sprints(client: AsyncClient, pi_id: str) -> list[dict[str, Any]]:
    return list((await client.get(f"/api/v1/pis/{pi_id}/sprints")).json())


async def _dated_pi(client: AsyncClient, pid: str, name: str = "PI 1") -> str:
    """A PI whose first three sprints are S1–S3."""
    pi = (await client.post(
        f"/api/v1/projects/{pid}/pis", json={"name": name, "start_date": "2026-04-06"}
    )).json()
    for sprint, (start, end) in zip(await _sprints(client, pi["system_id"]), (S1, S2, S3)):
        resp = await client.patch(
            f"/api/v1/sprints/{sprint['system_id']}",
            json={"start_date": start.isoformat(), "end_date": end.isoformat()},
        )
        assert resp.status_code == 200, resp.text
    return str(pi["system_id"])


def _row(n: int, item_type: str, title: str, **kw: Any) -> dict[str, Any]:
    if item_type == "feature":
        kw.setdefault("parent_id", 900)
    return {"row_number": n, "item_type": item_type, "title": title, **kw}


async def _import(client: AsyncClient, pid: str, rows: list[dict[str, Any]]) -> dict[str, Any]:
    resp = await client.post(
        f"/api/v1/projects/{pid}/import/csv", json={"rows": rows, "has_area_path_column": True}
    )
    assert resp.status_code == 200, resp.text
    return dict(resp.json())


async def _items(client: AsyncClient, pid: str) -> dict[int, dict[str, Any]]:
    features = (await client.get(f"/api/v1/projects/{pid}/features")).json()
    pbis = (await client.get(f"/api/v1/projects/{pid}/pbis")).json()
    return {item["id"]: item for item in [*features, *pbis] if item["id"] is not None}


@pytest.fixture
async def pid(client: AsyncClient) -> str:
    return await _project(client)


@pytest.fixture
async def platform(client: AsyncClient) -> str:
    return await _team(client, "Platform")


@pytest.fixture
async def mobile(client: AsyncClient) -> str:
    return await _team(client, "Mobile")


# ── assignment ───────────────────────────────────────────────────────────────


async def test_two_teams_serve_one_project_and_the_first_is_the_default(client, pid, platform, mobile):
    first = await _assign(client, platform, pid)
    second = await _assign(client, mobile, pid)
    assert (first["is_default"], second["is_default"]) == (True, False)
    teams = (await client.get(f"/api/v1/projects/{pid}/teams")).json()
    assert [(t["name"], t["is_default"]) for t in teams] == [("Platform", True), ("Mobile", False)]


async def test_a_project_takes_a_limited_number_of_teams(client, pid):
    for index in range(MAX_TEAMS_PER_PROJECT):
        team = (await client.post(_TEAMS, json={"name": f"Team {index}"})).json()
        await _assign(client, team["system_id"], pid)
    extra = (await client.post(_TEAMS, json={"name": "One too many"})).json()
    resp = await client.post(f"{_TEAMS}/{extra['system_id']}/projects", json={"project_id": pid})
    assert resp.status_code == 409
    assert resp.json()["detail"]["error"] == "TOO_MANY_TEAMS"


async def test_the_default_moves_to_the_team_that_takes_it(client, pid, platform, mobile):
    await _assign(client, platform, pid)
    await _assign(client, mobile, pid)
    resp = await _update(client, mobile, pid, is_default=True)
    assert resp.status_code == 200, resp.text
    teams = (await client.get(f"/api/v1/projects/{pid}/teams")).json()
    assert [(t["name"], t["is_default"]) for t in teams] == [("Platform", False), ("Mobile", True)]

    # It moves; it does not go away while another team serves the project.
    resp = await _update(client, mobile, pid, is_default=False)
    assert resp.status_code == 409
    assert resp.json()["detail"]["error"] == "DEFAULT_TEAM_REQUIRED"
    preview = await client.post(
        f"{_TEAMS}/{mobile}/projects/{pid}/ownership/preview", json={"is_default": False}
    )
    assert preview.status_code == 409
    teams = (await client.get(f"/api/v1/projects/{pid}/teams")).json()
    assert [(t["name"], t["is_default"]) for t in teams] == [("Platform", False), ("Mobile", True)]


async def test_the_oldest_team_left_becomes_the_default_when_the_default_leaves(
    client, pid, platform, mobile
):
    await _assign(client, platform, pid)
    await _assign(client, mobile, pid)
    data = await _team(client, "Data")
    await _assign(client, data, pid)
    assert (await _update(client, data, pid, is_default=True)).status_code == 200

    preview = await client.post(
        f"{_TEAMS}/{data}/projects/{pid}/ownership/preview", json={"unassign": True}
    )
    assert (preview.json()["default_team_before"], preview.json()["default_team_after"]) == (
        "Data", "Platform",
    )
    resp = await client.delete(
        f"{_TEAMS}/{data}/projects/{pid}", headers={"If-Match": await _etag(client, data, pid)}
    )
    assert resp.status_code == 204, resp.text
    teams = (await client.get(f"/api/v1/projects/{pid}/teams")).json()
    assert [(t["name"], t["is_default"]) for t in teams] == [("Platform", True), ("Mobile", False)]

    # A team that was not the default leaves it where it is.
    resp = await client.delete(
        f"{_TEAMS}/{mobile}/projects/{pid}", headers={"If-Match": await _etag(client, mobile, pid)}
    )
    assert resp.status_code == 204, resp.text
    teams = (await client.get(f"/api/v1/projects/{pid}/teams")).json()
    assert [(t["name"], t["is_default"]) for t in teams] == [("Platform", True)]


async def test_a_second_team_can_be_assigned_as_the_default(client, pid, platform, mobile):
    await _assign(client, platform, pid)
    second = await _assign(client, mobile, pid, is_default=True)
    assert second["is_default"] is True
    rows = (await client.get(f"{_TEAMS}/{platform}/projects")).json()
    assert rows[0]["is_default"] is False


async def test_end_and_continue_onto_a_served_project_adds_a_team(client, pid, platform, mobile):
    other = await _project(client, "Billing")
    await _assign(client, mobile, pid)
    await _assign(client, platform, other, active_from="2026-01-01")
    resp = await client.post(
        f"{_TEAMS}/{platform}/projects/{other}/end-and-continue",
        json={"ends_on": "2026-03-31", "project_id": pid, "starts_on": "2026-04-01"},
        headers={"If-Match": await _etag(client, platform, other)},
    )
    assert resp.status_code == 201, resp.text
    teams = (await client.get(f"/api/v1/projects/{pid}/teams")).json()
    assert [(t["name"], t["is_default"]) for t in teams] == [("Mobile", True), ("Platform", False)]


# ── ownership ────────────────────────────────────────────────────────────────


def _tree() -> list[dict[str, Any]]:
    return [
        _row(2, "feature", "Auth", user_id=101, area_path="Portal\\Platform"),
        _row(3, "story", "Login", user_id=201, parent_id=101, area_path="Portal\\Platform"),
        _row(4, "story", "App login", user_id=202, parent_id=101, area_path="Portal\\Mobile\\iOS"),
        _row(5, "story", "Audit", user_id=203, parent_id=101, area_path="Portal\\Data"),
    ]


async def test_one_area_path_belongs_to_one_team_of_a_project(client, pid, platform, mobile):
    await _assign(client, platform, pid, area_paths=["Portal\\Platform"])
    resp = await client.post(
        f"{_TEAMS}/{mobile}/projects",
        json={"project_id": pid, "area_paths": ["portal\\platform"]},
    )
    assert resp.status_code == 409
    detail = resp.json()["detail"]
    assert detail["error"] == "AREA_PATH_TAKEN"
    assert "Platform" in detail["message"] and detail["team_id"] == platform

    await _assign(client, mobile, pid, area_paths=["Portal\\Mobile"])
    assert (await _update(client, mobile, pid, area_paths=["Portal\\Platform"])).status_code == 409
    preview = await client.post(
        f"{_TEAMS}/{mobile}/projects/{pid}/ownership/preview",
        json={"area_paths": ["Portal\\Platform"]},
    )
    assert preview.status_code == 409

    # The same path on another project is another rule.
    other = await _project(client, "Billing")
    await _assign(client, mobile, other, area_paths=["Portal\\Platform"])


async def test_the_stories_of_one_feature_belong_to_different_teams(client, pid, platform, mobile):
    await _assign(client, platform, pid, area_paths=["Portal\\Platform"])
    await _assign(client, mobile, pid, area_paths=["Portal\\Mobile"])
    result = await _import(client, pid, _tree())

    items = await _items(client, pid)
    assert [items[i]["team_name"] for i in (101, 201, 202, 203)] == [
        "Platform", "Platform", "Mobile", None,
    ]
    assert result["ownership"]["teams"] == [
        {"team_id": mobile, "team_name": "Mobile", "items": 1},
        {"team_id": platform, "team_name": "Platform", "items": 2},
    ]
    assert result["ownership"]["unmatched_area_paths"] == [{"path": "Portal\\Data", "rows": 1}]


async def test_the_longer_rule_wins_across_teams_and_the_preview_names_the_move(
    client, pid, platform, mobile
):
    await _assign(client, platform, pid, area_paths=["Portal"])
    await _import(client, pid, _tree())
    await _assign(client, mobile, pid)

    preview = await client.post(
        f"{_TEAMS}/{mobile}/projects/{pid}/ownership/preview",
        json={"area_paths": ["Portal\\Mobile"]},
    )
    assert preview.json()["moves"] == [{
        "from_team_id": platform, "from_team_name": "Platform",
        "to_team_id": mobile, "to_team_name": "Mobile",
        "features": 0, "stories": 1,
    }]
    assert (await _update(client, mobile, pid, area_paths=["Portal\\Mobile"])).status_code == 200
    items = await _items(client, pid)
    assert [items[i]["team_name"] for i in (201, 202, 203)] == ["Platform", "Mobile", "Platform"]


async def test_removing_one_team_clears_only_its_items(client, pid, platform, mobile):
    await _assign(client, platform, pid, area_paths=["Portal\\Platform"])
    await _assign(client, mobile, pid, area_paths=["Portal\\Mobile"])
    await _import(client, pid, _tree())

    resp = await client.delete(
        f"{_TEAMS}/{mobile}/projects/{pid}", headers={"If-Match": await _etag(client, mobile, pid)}
    )
    assert resp.status_code == 204, resp.text
    items = await _items(client, pid)
    assert [items[i]["team_name"] for i in (201, 202)] == ["Platform", None]
    # Its paths are free again.
    await _assign(client, mobile, pid, area_paths=["Portal\\Mobile"])
    assert (await _items(client, pid))[202]["team_name"] == "Mobile"


async def test_adding_an_area_path_keeps_the_ones_already_listed(client, pid, platform):
    await _assign(client, platform, pid, area_paths=["Portal\\Platform"])
    resp = await _update(client, platform, pid, area_paths=["Portal\\Platform", "Portal\\Data"])
    assert resp.status_code == 200, resp.text
    assert resp.json()["area_paths"] == ["Portal\\Data", "Portal\\Platform"]
    # The same path in another case replaces its old spelling.
    resp = await _update(client, platform, pid, area_paths=["portal\\platform"])
    assert resp.status_code == 200, resp.text
    assert resp.json()["area_paths"] == ["portal\\platform"]


async def test_removing_a_team_hands_its_items_to_the_rule_that_now_covers_them(
    client, pid, platform, mobile
):
    await _assign(client, platform, pid, area_paths=["Portal"])
    await _assign(client, mobile, pid, area_paths=["Portal\\Mobile"])
    await _import(client, pid, _tree())
    assert (await _items(client, pid))[202]["team_name"] == "Mobile"

    resp = await client.delete(
        f"{_TEAMS}/{mobile}/projects/{pid}", headers={"If-Match": await _etag(client, mobile, pid)}
    )
    assert resp.status_code == 204, resp.text
    assert (await _items(client, pid))[202]["team_name"] == "Platform"


# ── Available per team ───────────────────────────────────────────────────────


async def test_each_team_gives_a_sprint_its_own_value_and_the_total_is_their_sum(
    client, pid, platform, mobile
):
    pi_id = await _dated_pi(client, pid)
    first = (await _sprints(client, pi_id))[0]
    await client.patch(f"/api/v1/sprints/{first['system_id']}", json={"available": 14})
    await _assign(client, platform, pid)
    await _assign(client, mobile, pid)

    first = (await _sprints(client, pi_id))[0]
    assert first["available"] == 14
    assert [(t["team_name"], t["available"]) for t in first["team_available"]] == [
        ("Platform", 14), ("Mobile", 0),
    ]

    # The total is a sum now: it is never typed.
    typed = await client.patch(f"/api/v1/sprints/{first['system_id']}", json={"available": 30})
    assert typed.status_code == 409
    assert typed.json()["detail"]["error"] == "AVAILABLE_IS_PER_TEAM"
    assert sorted(typed.json()["detail"]["team_ids"]) == sorted([platform, mobile])

    resp = await client.put(
        f"/api/v1/sprints/{first['system_id']}/team-available/{mobile}", json={"available": 9}
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["available"] == 23
    assert [t["available"] for t in resp.json()["team_available"]] == [14, 9]


async def test_one_team_types_and_another_pushes_on_the_same_project(client, pid, platform, mobile):
    pi_id = await _dated_pi(client, pid)
    await _assign(client, platform, pid)
    await _assign(client, mobile, pid, available_source="factor", units_per_pd=2)
    first = (await _sprints(client, pi_id))[0]
    await client.put(
        f"/api/v1/sprints/{first['system_id']}/team-available/{platform}", json={"available": 7}
    )

    # With two teams a push says which one.
    preview_url = f"/api/v1/projects/{pid}/team-capacity/preview"
    unnamed = await client.get(preview_url)
    assert unnamed.status_code == 422
    assert unnamed.json()["detail"]["error"] == "TEAM_REQUIRED"
    manual = await client.get(preview_url, params={"team_id": platform})
    assert manual.status_code == 409
    assert manual.json()["detail"]["error"] == "AVAILABLE_SOURCE_IS_MANUAL"
    preview = await client.get(preview_url, params={"team_id": mobile})
    assert preview.status_code == 200, preview.text
    assert [(r["current_available"], r["proposed_available"]) for r in preview.json()["sprints"][:3]] == [
        (0, 20), (0, 20), (0, 20),
    ]

    # Mobile's own value cannot be typed; Platform's is untouched by the push.
    derived = await client.put(
        f"/api/v1/sprints/{first['system_id']}/team-available/{mobile}", json={"available": 1}
    )
    assert derived.status_code == 409
    status = (await client.get("/api/v1/team-capacity/status", params={"project_id": pid})).json()
    assert {s["team_name"]: s["stale_sprints"] for s in status} == {"Platform": 0, "Mobile": 3}

    pushed = await client.post(f"{_TEAMS}/{mobile}/push")
    assert pushed.status_code == 200, pushed.text
    assert pushed.json()["results"][0]["updated_sprints"] == 3
    first = (await _sprints(client, pi_id))[0]
    assert first["available"] == 27
    assert [(t["team_name"], t["available"], t["pushed_at"] is not None)
            for t in first["team_available"]] == [("Platform", 7, False), ("Mobile", 20, True)]
    status = (await client.get("/api/v1/team-capacity/status", params={"project_id": pid})).json()
    assert {s["team_name"]: s["stale_sprints"] for s in status} == {"Platform": 0, "Mobile": 0}


async def test_removing_one_of_two_teams_takes_its_value_out_of_the_total(
    client, pid, platform, mobile
):
    pi_id = await _dated_pi(client, pid)
    await _assign(client, platform, pid)
    await _assign(client, mobile, pid)
    first = (await _sprints(client, pi_id))[0]
    for team_id, value in ((platform, 14), (mobile, 9)):
        await client.put(
            f"/api/v1/sprints/{first['system_id']}/team-available/{team_id}", json={"available": value}
        )

    resp = await client.delete(
        f"{_TEAMS}/{mobile}/projects/{pid}", headers={"If-Match": await _etag(client, mobile, pid)}
    )
    assert resp.status_code == 204, resp.text
    first = (await _sprints(client, pi_id))[0]
    assert first["available"] == 14
    assert [t["team_name"] for t in first["team_available"]] == ["Platform"]


async def test_removing_a_team_leaves_a_closed_pis_totals_as_they_were(
    client, pid, platform, mobile
):
    pi_id = await _dated_pi(client, pid)
    await _assign(client, platform, pid)
    await _assign(client, mobile, pid)
    first = (await _sprints(client, pi_id))[0]
    for team_id, value in ((platform, 14), (mobile, 9)):
        await client.put(
            f"/api/v1/sprints/{first['system_id']}/team-available/{team_id}", json={"available": value}
        )
    for state in ("in_progress", "closed"):
        resp = await client.patch(f"/api/v1/pis/{pi_id}", json={"state": state})
        assert resp.status_code == 200, resp.text

    resp = await client.delete(
        f"{_TEAMS}/{mobile}/projects/{pid}", headers={"If-Match": await _etag(client, mobile, pid)}
    )
    assert resp.status_code == 204, resp.text
    first = (await _sprints(client, pi_id))[0]
    assert first["available"] == 23
    assert [t["team_name"] for t in first["team_available"]] == ["Platform"]


async def test_a_team_gives_nothing_to_the_sprints_outside_its_period(client, pid, platform, mobile):
    pi_id = await _dated_pi(client, pid)
    await _assign(client, platform, pid, available_source="factor")
    await client.post(f"{_TEAMS}/{platform}/push")
    assert [s["available"] for s in (await _sprints(client, pi_id))[:3]] == [10, 10, 10]

    # Platform hands over after S1; Mobile takes S2 on.
    resp = await client.put(
        f"{_TEAMS}/{platform}/projects/{pid}/period", json={"active_to": S1[1].isoformat()},
        headers={"If-Match": await _etag(client, platform, pid)},
    )
    assert resp.status_code == 200, resp.text
    await _assign(
        client, mobile, pid, active_from=S2[0].isoformat(), available_source="factor",
    )
    await client.post(f"{_TEAMS}/{mobile}/push")

    sprints = (await _sprints(client, pi_id))[:3]
    assert [s["available"] for s in sprints] == [10, 10, 10]
    assert [[t["available"] for t in s["team_available"]] for s in sprints] == [
        [10, 0], [0, 10], [0, 10],
    ]


async def test_a_period_change_leaves_typed_values_and_ended_sprints_alone(
    client, pid, platform, mobile
):
    pi_id = await _dated_pi(client, pid)
    await _assign(client, platform, pid)  # manual
    await _assign(client, mobile, pid, available_source="factor")
    await client.post(f"{_TEAMS}/{mobile}/push")
    for sprint in (await _sprints(client, pi_id))[:3]:
        await client.put(
            f"/api/v1/sprints/{sprint['system_id']}/team-available/{platform}", json={"available": 7}
        )

    # Both now start with S3: S1 is over, S2 is running.
    for team_id in (platform, mobile):
        resp = await client.put(
            f"{_TEAMS}/{team_id}/projects/{pid}/period", json={"active_from": S3[0].isoformat()},
            headers={"If-Match": await _etag(client, team_id, pid)},
        )
        assert resp.status_code == 200, resp.text

    sprints = (await _sprints(client, pi_id))[:3]
    by_team = [{t["team_name"]: t["available"] for t in s["team_available"]} for s in sprints]
    assert [each["Platform"] for each in by_team] == [7, 7, 7]
    assert [each["Mobile"] for each in by_team] == [10, 0, 10]


async def test_a_push_takes_back_what_a_team_left_outside_its_period(client, pid, platform, db):
    from app.models.team import TeamProject

    pi_id = await _dated_pi(client, pid)
    await _assign(client, platform, pid, available_source="factor")
    await client.post(f"{_TEAMS}/{platform}/push")
    # The period is cut behind the routes' back, so the values stay where they were.
    row = (await db.execute(TeamProject.__table__.select())).first()
    await db.execute(
        TeamProject.__table__.update()
        .where(TeamProject.system_id == row.system_id).values(active_to=S1[1])
    )
    await db.commit()

    preview = await client.get(f"/api/v1/projects/{pid}/team-capacity/preview")
    rows = preview.json()["sprints"]
    assert [(r["coverage"], r["current_available"], r["proposed_available"]) for r in rows[:3]] == [
        ("full", 10, 10), ("none", 10, 0), ("none", 10, 0),
    ]
    await client.post(f"{_TEAMS}/{platform}/push")
    assert [s["available"] for s in (await _sprints(client, pi_id))[:3]] == [10, 0, 0]
    # Once it holds nothing there, the sprint is not listed any more.
    rows = (await client.get(f"/api/v1/projects/{pid}/team-capacity/preview")).json()["sprints"]
    assert [r["label"] for r in rows if r["start_date"]] == ["PI 1.1"]


# ── figures by owner ─────────────────────────────────────────────────────────


async def _without_default(db, pid: str) -> None:
    """The project as it is when its first team declined the default."""
    from sqlalchemy import update

    from app.models.team import TeamProject

    await db.execute(
        update(TeamProject).where(TeamProject.project_id == pid).values(is_default=False)
    )
    await db.commit()


@pytest.fixture
async def shared(client, db, pid, platform, mobile) -> dict[str, Any]:
    """Portal, served by Platform (default) and Mobile, both by a factor of 1.

    One PI over S1–S3. Stories, with their owner and where they are placed:
      P1  5 pts  Platform's by hand   S1, done 10 Apr
      M1  3 pts  Mobile's by hand     S1, done 14 Apr
      U1  2 pts  nobody's             S1, done 15 Apr   → the default team's
      M2  8 pts  Mobile's             S2
      U2  1 pt   nobody's             S2
    """
    for team_id in (platform, mobile):
        await _assign(client, team_id, pid, available_source="factor")
    board = Board(db, pid)
    pi, lane, sprints = await board.pi("Q2", [S1, S2, S3])
    done = await board.state("story", "Done", "done")
    stories = {
        "P1": await board.item("P1", effort=5, state=done, completed_on=date(2026, 4, 10), placed=(lane, 0)),
        "M1": await board.item("M1", effort=3, state=done, completed_on=date(2026, 4, 14), placed=(lane, 0)),
        "U1": await board.item("U1", effort=2, state=done, completed_on=date(2026, 4, 15), placed=(lane, 0)),
        "M2": await board.item("M2", effort=8, placed=(lane, 1)),
        "U2": await board.item("U2", effort=1, placed=(lane, 1)),
    }
    stories["P1"].team_id = platform
    stories["M1"].team_id = mobile
    stories["M2"].team_id = mobile
    await db.commit()
    return {"pi_id": pi.system_id, "sprints": [s.system_id for s in sprints], "feature": board.feature}


async def test_the_sprint_header_splits_the_load_by_team(client, shared):
    first, second = (await _sprints(client, shared["pi_id"]))[:2]
    assert first["effort"] == 10
    assert [(t["team_name"], t["load"]) for t in first["team_available"]] == [
        ("Platform", 7), ("Mobile", 3),
    ]
    assert [(t["team_name"], t["load"]) for t in second["team_available"]] == [
        ("Platform", 1), ("Mobile", 8),
    ]
    assert first["unowned_load"] == 0


async def test_without_a_default_team_unowned_load_counts_for_nobody(client, db, shared, pid, platform):
    await _without_default(db, pid)
    first, second = (await _sprints(client, shared["pi_id"]))[:2]
    assert [(t["team_name"], t["load"]) for t in first["team_available"]] == [
        ("Platform", 5), ("Mobile", 3),
    ]
    assert (first["unowned_load"], second["unowned_load"]) == (2, 1)


async def test_a_storys_feature_is_its_owner_when_it_names_none(client, db, shared, pid, platform, mobile):
    shared["feature"].team_id = mobile
    await db.commit()
    first = (await _sprints(client, shared["pi_id"]))[0]
    # U1 follows its feature to Mobile; P1 keeps the team it names itself.
    assert [(t["team_name"], t["load"]) for t in first["team_available"]] == [
        ("Platform", 5), ("Mobile", 5),
    ]


async def test_each_teams_achievement_counts_its_own_items(client, shared, pid, platform, mobile):
    grids = {
        name: (await client.get(f"{_TEAMS}/{team_id}/achievement")).json()["projects"][0]
        for name, team_id in (("Platform", platform), ("Mobile", mobile))
    }
    assert grids["Platform"]["achieved"][:2] == [7, 0]
    assert grids["Platform"]["effort"][:2] == [7, 1]
    assert grids["Mobile"]["achieved"][:2] == [3, 0]
    assert grids["Mobile"]["effort"][:2] == [3, 8]


async def test_the_pi_forecast_splits_plan_and_achieved_by_team(client, db, shared, pid, platform):
    forecast = (await client.get(f"/api/v1/pis/{shared['pi_id']}/forecast")).json()
    assert forecast["plan"] == [10, 9, None]
    assert forecast["achieved"][0]["achieved"] == 10
    teams = {t["team_name"]: t for t in forecast["teams"]}
    assert list(teams) == ["Mobile", "Platform"]
    assert teams["Platform"]["plan"] == [7, 1, None]
    assert teams["Mobile"]["plan"] == [3, 8, None]
    assert [a and a["achieved"] for a in teams["Platform"]["achieved"]] == [7, None, None]
    assert [a and a["achieved"] for a in teams["Mobile"]["achieved"]] == [3, None, None]
    assert forecast["unowned_plan"] == [None, None, None]
    # Each team forecasts from its own capacity: one member, 10 PD a sprint.
    assert [f["available_pd"] for f in teams["Mobile"]["live"]] == [10, 10, 10]

    await _without_default(db, pid)
    forecast = (await client.get(f"/api/v1/pis/{shared['pi_id']}/forecast")).json()
    teams = {t["team_name"]: t for t in forecast["teams"]}
    assert teams["Platform"]["plan"] == [5, None, None]
    assert forecast["unowned_plan"] == [2, 1, None]
    assert forecast["plan"] == [10, 9, None]


async def test_a_saved_plan_keeps_each_teams_part(client, shared):
    # Starting the PI saves its plan.
    started = await client.patch(f"/api/v1/pis/{shared['pi_id']}", json={"state": "in_progress"})
    assert started.status_code == 200, started.text
    baseline = (await client.get(f"/api/v1/pis/{shared['pi_id']}/forecast")).json()["baseline"]
    assert baseline["plan"] == [10, 9, None]
    assert {t["team_name"]: t["plan"] for t in baseline["teams"]} == {
        "Mobile": [3, 8, None], "Platform": [7, 1, None],
    }


async def test_a_project_write_tells_every_serving_team(client, shared, pid, platform, mobile, monkeypatch):
    sent: list[tuple[str, str]] = []

    async def fake_broadcast(channel, event_type, data):
        sent.append((channel, event_type))

    monkeypatch.setattr(broadcaster, "broadcast", fake_broadcast)
    feature = (await client.post(f"/api/v1/projects/{pid}/features", json={"title": "New"})).json()
    resp = await client.post(
        f"/api/v1/projects/{pid}/pbis",
        json={"title": "Story", "parent_feature_system_id": feature["system_id"]},
    )
    assert resp.status_code == 201
    told = {channel for channel, event in sent if event == "team:achievement:changed"}
    assert told == {team_channel(platform), team_channel(mobile)}


# ── alignment and holidays ───────────────────────────────────────────────────


async def test_alignment_is_checked_against_each_teams_other_projects(client, pid, platform, mobile):
    await _dated_pi(client, pid)
    await _assign(client, platform, pid)
    # Mobile's own project runs on other dates in the same weeks.
    other = await _project(client, "Billing")
    pi = (await client.post(
        f"/api/v1/projects/{other}/pis", json={"name": "B1", "start_date": "2026-04-08"}
    )).json()
    first = (await _sprints(client, pi["system_id"]))[0]
    await client.patch(
        f"/api/v1/sprints/{first['system_id']}",
        json={"start_date": "2026-04-08", "end_date": "2026-04-21"},
    )
    await _assign(client, mobile, other)

    resp = await client.post(f"{_TEAMS}/{mobile}/projects", json={"project_id": pid})
    assert resp.status_code == 409
    assert resp.json()["detail"]["error"] == "SPRINT_DATES_MISALIGNED"

    # Served one after the other, the two calendars need not agree.
    await _assign(client, mobile, pid, active_from="2026-06-01")
    # Platform serves only Portal: Billing's dates are none of its business, but a
    # change to Portal's sprints is still checked against Mobile's other project.
    portal_first = (await _sprints(client, await _first_pi(client, pid)))[0]
    moved = await client.patch(
        f"/api/v1/sprints/{portal_first['system_id']}", json={"end_date": "2026-04-16"}
    )
    assert moved.status_code == 200, moved.text


async def _first_pi(client: AsyncClient, pid: str) -> str:
    return str((await client.get(f"/api/v1/projects/{pid}/pis")).json()[0]["system_id"])


async def test_a_sprint_lists_each_holiday_once_naming_its_teams(client, pid, platform, mobile):
    pi_id = await _dated_pi(client, pid)
    await _assign(client, platform, pid)
    await _assign(client, mobile, pid, active_from=S2[0].isoformat())
    calendars = "/api/v1/holiday-calendars"
    shared_cal = (await client.post(calendars, json={"name": "Switzerland"})).json()
    own = (await client.post(calendars, json={"name": "Canton"})).json()
    for calendar, label, day in (
        (shared_cal, "Easter Monday", "2026-04-06"),
        (shared_cal, "Labour Day", "2026-05-01"),
        (own, "Sechseläuten", "2026-04-20"),
    ):
        resp = await client.post(
            f"{calendars}/{calendar['system_id']}/entries", json={"label": label, "start_date": day}
        )
        assert resp.status_code == 201, resp.text
    for team_id, calendar in ((platform, shared_cal), (mobile, shared_cal), (mobile, own)):
        resp = await client.put(f"{_TEAMS}/{team_id}/holiday-calendars/{calendar['system_id']}")
        assert resp.status_code == 204, resp.text

    data = (await client.get(f"/api/v1/pis/{pi_id}/holidays")).json()
    assert data["team_ids"] == [platform, mobile]
    first, second = data["sprints"][:2]
    # Mobile does not serve the project in S1.
    assert [(h["label"], h["team_names"]) for h in first["holidays"]] == [
        ("Easter Monday", ["Platform"]),
    ]
    assert [(h["label"], h["team_names"]) for h in second["holidays"]] == [
        ("Sechseläuten", ["Mobile"]),
        ("Labour Day", ["Platform", "Mobile"]),
    ]
