"""A project's sprints per PI, and a PI's sprint count at creation (plan-sprint-cadence.md, D1).

The project setting is a default read once, when a PI is created. A PI can ask for
its own count. After that, the sprint rows are the truth: changing the setting
never touches an existing PI.
"""
import json

import pytest


async def _project(client, **body) -> dict:
    resp = await client.post("/api/v1/projects/", json={"name": "Cadence", **body})
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _new_pi(client, project_id: str, **body) -> dict:
    resp = await client.post(f"/api/v1/projects/{project_id}/pis", json={"name": "Q1", **body})
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _indices(client, pi_id: str) -> list[int]:
    return sorted(s["sprint_index"] for s in (await client.get(f"/api/v1/pis/{pi_id}/sprints")).json())


@pytest.mark.asyncio
async def test_a_project_defaults_to_five_sprints_per_pi(client):
    project = await _project(client)
    assert project["sprints_per_increment"] == 5
    pi = await _new_pi(client, project["system_id"])
    assert pi["sprint_count"] == 5
    assert await _indices(client, pi["system_id"]) == [0, 1, 2, 3, 4]


@pytest.mark.asyncio
async def test_a_new_pi_takes_the_projects_setting(client):
    project = await _project(client, sprints_per_increment=6)
    pi = await _new_pi(client, project["system_id"])
    assert pi["sprint_count"] == 6
    assert await _indices(client, pi["system_id"]) == [0, 1, 2, 3, 4, 5]


@pytest.mark.asyncio
@pytest.mark.parametrize("count", [1, 13, 26])
async def test_a_pi_can_ask_for_its_own_count(client, count):
    project = await _project(client)
    pi = await _new_pi(client, project["system_id"], sprint_count=count)
    assert pi["sprint_count"] == count
    assert await _indices(client, pi["system_id"]) == list(range(count))


@pytest.mark.asyncio
@pytest.mark.parametrize("count", [0, 27])
async def test_a_count_outside_1_to_26_is_refused(client, count):
    project = await _project(client)
    resp = await client.post(
        f"/api/v1/projects/{project['system_id']}/pis", json={"name": "Q1", "sprint_count": count},
    )
    assert resp.status_code == 422
    resp = await client.patch(f"/api/v1/projects/{project['system_id']}", json={"sprints_per_increment": count})
    assert resp.status_code == 422
    resp = await client.post("/api/v1/projects/", json={"name": "Other", "sprints_per_increment": count})
    assert resp.status_code == 422


@pytest.mark.asyncio
async def test_changing_the_setting_leaves_existing_pis_alone(client):
    project = await _project(client)
    before = await _new_pi(client, project["system_id"])
    resp = await client.patch(f"/api/v1/projects/{project['system_id']}", json={"sprints_per_increment": 7})
    assert resp.status_code == 200
    assert resp.json()["sprints_per_increment"] == 7

    assert (await client.get(f"/api/v1/pis/{before['system_id']}")).json()["sprint_count"] == 5
    after = await _new_pi(client, project["system_id"], name="Q2")
    assert after["sprint_count"] == 7


@pytest.mark.asyncio
async def test_the_pi_list_reports_each_pis_count(client):
    project = await _project(client)
    await _new_pi(client, project["system_id"], sprint_count=3)
    await _new_pi(client, project["system_id"], name="Q2", sprint_count=8)
    pis = (await client.get(f"/api/v1/projects/{project['system_id']}/pis")).json()
    assert {p["name"]: p["sprint_count"] for p in pis} == {"Q1": 3, "Q2": 8}


@pytest.mark.asyncio
async def test_export_import_and_restore_carry_the_setting(client):
    project = await _project(client, sprints_per_increment=6)
    pid = project["system_id"]
    export = (await client.get(f"/api/v1/projects/{pid}/export")).json()
    assert export["project"]["sprints_per_increment"] == 6

    export["project"]["name"] = "Copy"
    imported = await client.post(
        "/api/v1/projects/import",
        files=[("file", ("p.json", json.dumps(export).encode(), "application/json"))],
    )
    assert imported.status_code == 201, imported.text
    assert imported.json()["sprints_per_increment"] == 6

    snap = (await client.post(f"/api/v1/projects/{pid}/snapshots/", json={"name": "S"})).json()
    await client.patch(f"/api/v1/projects/{pid}", json={"sprints_per_increment": 9})
    restored = await client.post(f"/api/v1/projects/{pid}/snapshots/{snap['system_id']}/restore")
    assert restored.status_code == 200, restored.text
    assert restored.json()["sprints_per_increment"] == 6


@pytest.mark.asyncio
async def test_a_file_from_before_the_setting_imports_with_five(client):
    project = await _project(client, sprints_per_increment=6)
    export = (await client.get(f"/api/v1/projects/{project['system_id']}/export")).json()
    del export["project"]["sprints_per_increment"]
    export["project"]["name"] = "Old file"
    imported = await client.post(
        "/api/v1/projects/import",
        files=[("file", ("p.json", json.dumps(export).encode(), "application/json"))],
    )
    assert imported.json()["sprints_per_increment"] == 5
