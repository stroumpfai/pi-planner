"""A sprint's Available per team, and the total that follows it (ADR 0028).

One team per project here; several teams feeding one sprint are in
``test_several_teams.py``.
"""
from typing import Any

import pytest
from httpx import AsyncClient

_TEAMS = "/api/v1/teams"


async def _project(client: AsyncClient, name: str = "Portal") -> str:
    resp = await client.post("/api/v1/projects/", json={"name": name})
    assert resp.status_code == 201, resp.text
    return str(resp.json()["system_id"])


async def _team(client: AsyncClient, name: str = "Platform") -> str:
    resp = await client.post(_TEAMS, json={"name": name})
    assert resp.status_code == 201, resp.text
    team_id = str(resp.json()["system_id"])
    member = await client.post(
        f"{_TEAMS}/{team_id}/members",
        json={"name": "Anna", "pattern": {"effective_from": "2026-01-01"}},
    )
    assert member.status_code == 201, member.text
    return team_id


async def _assign(client: AsyncClient, team_id: str, project_id: str, **fields: Any) -> dict[str, Any]:
    resp = await client.post(
        f"{_TEAMS}/{team_id}/projects", json={"project_id": project_id, **fields}
    )
    assert resp.status_code == 201, resp.text
    return dict(resp.json())


async def _sprints(client: AsyncClient, pi_id: str) -> list[dict[str, Any]]:
    resp = await client.get(f"/api/v1/pis/{pi_id}/sprints")
    assert resp.status_code == 200, resp.text
    return list(resp.json())


@pytest.fixture
async def pid(client: AsyncClient) -> str:
    return await _project(client)


@pytest.fixture
async def pi_id(client: AsyncClient, pid: str) -> str:
    """A PI whose first sprint is dated (a fortnight, ten working days) and holds 14."""
    pi = (await client.post(
        f"/api/v1/projects/{pid}/pis", json={"name": "PI 1", "start_date": "2026-04-06"}
    )).json()
    first = (await _sprints(client, pi["system_id"]))[0]
    resp = await client.patch(
        f"/api/v1/sprints/{first['system_id']}",
        json={"available": 14, "start_date": "2026-04-06", "end_date": "2026-04-17"},
    )
    assert resp.status_code == 200, resp.text
    return str(pi["system_id"])


@pytest.fixture
async def team_id(client: AsyncClient) -> str:
    return await _team(client)


async def test_a_project_without_a_team_types_its_total_and_lists_no_teams(client, pi_id):
    first = (await _sprints(client, pi_id))[0]
    assert first["available"] == 14
    assert first["team_available"] == []
    assert first["available_pushed_at"] is None


async def test_the_first_team_takes_over_what_the_sprints_hold(client, pid, pi_id, team_id):
    await _assign(client, team_id, pid)
    first, second = (await _sprints(client, pi_id))[:2]
    assert first["available"] == 14
    assert first["team_available"] == [{
        "team_id": team_id, "team_name": "Platform", "color": first["team_available"][0]["color"],
        "available": 14, "available_source": "manual", "pushed_at": None, "load": 0,
    }]
    # A sprint holding nothing lists the team with 0.
    assert second["available"] == 0
    assert [t["available"] for t in second["team_available"]] == [0]


async def test_typing_the_total_of_a_one_team_project_types_that_teams_value(client, pid, pi_id, team_id):
    await _assign(client, team_id, pid)
    first = (await _sprints(client, pi_id))[0]
    resp = await client.patch(f"/api/v1/sprints/{first['system_id']}", json={"available": 20})
    assert resp.status_code == 200, resp.text
    assert resp.json()["available"] == 20
    assert resp.json()["team_available"][0]["available"] == 20


async def test_a_manual_team_types_its_own_value(client, pid, pi_id, team_id):
    await _assign(client, team_id, pid)
    first = (await _sprints(client, pi_id))[0]
    resp = await client.put(
        f"/api/v1/sprints/{first['system_id']}/team-available/{team_id}", json={"available": 9}
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["available"] == 9
    assert resp.json()["team_available"][0]["available"] == 9
    assert (await _sprints(client, pi_id))[0]["available"] == 9


async def test_a_team_value_is_refused_for_a_team_not_on_the_project(client, pid, pi_id, team_id):
    first = (await _sprints(client, pi_id))[0]
    resp = await client.put(
        f"/api/v1/sprints/{first['system_id']}/team-available/{team_id}", json={"available": 9}
    )
    assert resp.status_code == 404
    assert resp.json()["detail"]["error"] == "TEAM_NOT_ON_PROJECT"
    assert (
        await client.put(f"/api/v1/sprints/nope/team-available/{team_id}", json={"available": 9})
    ).status_code == 404


async def test_a_team_value_is_refused_for_a_derived_team_and_a_closed_pi(client, pid, pi_id, team_id):
    assignment = await _assign(client, team_id, pid, available_source="factor")
    first = (await _sprints(client, pi_id))[0]
    url = f"/api/v1/sprints/{first['system_id']}/team-available/{team_id}"
    resp = await client.put(url, json={"available": 9})
    assert resp.status_code == 409
    assert resp.json()["detail"]["error"] == "AVAILABLE_IS_DERIVED"

    back = await client.patch(
        f"{_TEAMS}/{team_id}/projects/{pid}", json={"available_source": "manual"},
        headers={"If-Match": assignment["etag"]},
    )
    assert back.status_code == 200
    for state in ("in_progress", "closed"):
        moved = await client.patch(f"/api/v1/pis/{pi_id}", json={"state": state})
        assert moved.status_code == 200, moved.text
    assert (await client.put(url, json={"available": 9})).status_code == 403


async def test_a_push_writes_the_teams_row_and_the_total(client, pid, pi_id, team_id):
    await _assign(client, team_id, pid, available_source="factor", units_per_pd=2)
    preview = await client.get(f"/api/v1/projects/{pid}/team-capacity/preview")
    assert preview.status_code == 200, preview.text
    row = preview.json()["sprints"][0]
    assert (row["current_available"], row["proposed_available"]) == (14, 20)

    applied = await client.post(
        f"/api/v1/projects/{pid}/team-capacity/apply", params={"team_id": team_id}
    )
    assert applied.status_code == 200, applied.text
    assert applied.json()["updated_sprints"] == 1
    first = (await _sprints(client, pi_id))[0]
    assert first["available"] == 20
    assert first["team_available"][0]["available"] == 20
    assert first["team_available"][0]["pushed_at"] is not None
    assert first["available_pushed_at"] == first["team_available"][0]["pushed_at"]

    status = (await client.get("/api/v1/team-capacity/status", params={"project_id": pid})).json()
    assert [(s["team_id"], s["stale_sprints"]) for s in status] == [(team_id, 0)]


async def test_a_push_names_a_team_that_serves_the_project(client, pid, pi_id, team_id):
    other = await _team(client, "Mobile")
    await _assign(client, team_id, pid, available_source="factor")
    resp = await client.get(
        f"/api/v1/projects/{pid}/team-capacity/preview", params={"team_id": other}
    )
    assert resp.status_code == 404
    assert resp.json()["detail"]["error"] == "TEAM_NOT_ON_PROJECT"


async def test_removing_the_last_team_leaves_the_totals_and_drops_the_rows(client, pid, pi_id, team_id):
    assignment = await _assign(client, team_id, pid)
    resp = await client.delete(
        f"{_TEAMS}/{team_id}/projects/{pid}", headers={"If-Match": assignment["etag"]}
    )
    assert resp.status_code == 204, resp.text
    first = (await _sprints(client, pi_id))[0]
    assert first["available"] == 14
    assert first["team_available"] == []
    # Back to a typed total.
    typed = await client.patch(f"/api/v1/sprints/{first['system_id']}", json={"available": 5})
    assert typed.json()["available"] == 5

    # A team assigned again takes the totals over afresh.
    await _assign(client, team_id, pid)
    assert (await _sprints(client, pi_id))[0]["team_available"][0]["available"] == 5


async def test_a_restore_brings_each_teams_value_back(client, pid, pi_id, team_id):
    assignment = await _assign(client, team_id, pid)
    snapshot = (await client.post(f"/api/v1/projects/{pid}/snapshots/", json={"name": "14"})).json()
    first = (await _sprints(client, pi_id))[0]
    await client.patch(f"/api/v1/sprints/{first['system_id']}", json={"available": 3})

    restored = await client.post(f"/api/v1/projects/{pid}/snapshots/{snapshot['system_id']}/restore")
    assert restored.status_code == 200, restored.text
    assert restored.json()["restore_notes"] == []
    first = (await _sprints(client, pi_id))[0]
    assert (first["available"], first["team_available"][0]["available"]) == (14, 14)

    # Once the team is gone its value is left out, and the restore says so.
    etag = (await client.get(f"{_TEAMS}/{team_id}/projects")).json()[0]["etag"]
    assert etag == assignment["etag"]
    await client.delete(f"{_TEAMS}/{team_id}/projects/{pid}", headers={"If-Match": etag})
    other = await _team(client, "Mobile")
    await _assign(client, other, pid)
    restored = await client.post(f"/api/v1/projects/{pid}/snapshots/{snapshot['system_id']}/restore")
    assert restored.json()["restore_notes"] == [
        "1 sprint value came from a team that no longer serves this project and "
        "was left out of the sprint's Available."
    ]
    first = (await _sprints(client, pi_id))[0]
    assert (first["available"], first["team_available"][0]["available"]) == (0, 0)


async def test_a_snapshot_from_an_unserved_project_gives_its_totals_to_the_default_team(
    client, pid, pi_id, team_id
):
    snapshot = (await client.post(f"/api/v1/projects/{pid}/snapshots/", json={"name": "typed"})).json()
    await _assign(client, team_id, pid)
    restored = await client.post(f"/api/v1/projects/{pid}/snapshots/{snapshot['system_id']}/restore")
    assert restored.status_code == 200, restored.text
    first = (await _sprints(client, pi_id))[0]
    assert (first["available"], first["team_available"][0]["available"]) == (14, 14)


async def test_a_new_sprint_lists_the_team_with_nothing(client, pid, pi_id, team_id):
    await _assign(client, team_id, pid)
    added = await client.post(f"/api/v1/pis/{pi_id}/sprints")
    assert added.status_code == 201, added.text
    assert added.json()["available"] == 0
    assert [t["available"] for t in added.json()["team_available"]] == [0]
