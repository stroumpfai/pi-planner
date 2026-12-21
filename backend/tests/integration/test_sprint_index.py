"""A sprint index is checked against the PI's own sprint rows, not a constant.

A PI has as many sprints as it has rows (plan-sprint-cadence.md, D1/D2): an index
one past the last is refused with 422 SPRINT_NOT_IN_PI, and a PI with a sixth row
accepts index 5.
"""
import pytest

from app.models.sprint import Sprint


@pytest.fixture
async def project(client):
    return (await client.post("/api/v1/projects/", json={"name": "Index Project"})).json()


@pytest.fixture
async def pi(client, project):
    return (await client.post(
        f"/api/v1/projects/{project['system_id']}/pis", json={"name": "PI 1"},
    )).json()


@pytest.fixture
async def swimline(client, pi):
    return (await client.post(
        f"/api/v1/pis/{pi['system_id']}/swimlines", json={"name": "Lane"},
    )).json()


@pytest.fixture
async def feature(client, project, swimline):
    f = (await client.post(
        f"/api/v1/projects/{project['system_id']}/features", json={"title": "F"},
    )).json()
    await client.patch(f"/api/v1/features/{f['system_id']}", json={"swimlane_id": swimline["system_id"]})
    return f


@pytest.fixture
async def story(client, project, feature):
    return (await client.post(
        f"/api/v1/projects/{project['system_id']}/pbis",
        json={"title": "S", "parent_feature_system_id": feature["system_id"]},
    )).json()


async def _add_sixth_sprint(db, pi) -> None:
    db.add(Sprint(pi_id=pi["system_id"], sprint_index=5, available=0))
    await db.commit()


def _assert_not_in_pi(resp, index: int, count: int) -> None:
    assert resp.status_code == 422, resp.text
    detail = resp.json()["detail"]
    assert detail["error"] == "SPRINT_NOT_IN_PI"
    assert detail["details"] == {"sprint_index": index, "sprint_count": count}
    assert f"it has {count} sprints" in detail["message"]


@pytest.mark.asyncio
async def test_create_group_in_the_last_sprint_is_accepted(client, swimline, feature, story):
    resp = await client.post(
        f"/api/v1/swimlines/{swimline['system_id']}/groups",
        json={"name": "G", "feature_system_id": feature["system_id"], "pbi_ids": [story["system_id"]], "sprint_index": 4},
    )
    assert resp.status_code == 201
    assert resp.json()["sprint_index"] == 4


@pytest.mark.asyncio
async def test_create_group_one_past_the_last_sprint_is_refused(client, swimline, feature, story):
    resp = await client.post(
        f"/api/v1/swimlines/{swimline['system_id']}/groups",
        json={"name": "G", "feature_system_id": feature["system_id"], "pbi_ids": [story["system_id"]], "sprint_index": 5},
    )
    _assert_not_in_pi(resp, 5, 5)


@pytest.mark.asyncio
async def test_create_group_reads_the_count_from_the_rows(client, db, pi, swimline, feature, story):
    await _add_sixth_sprint(db, pi)
    resp = await client.post(
        f"/api/v1/swimlines/{swimline['system_id']}/groups",
        json={"name": "G", "feature_system_id": feature["system_id"], "pbi_ids": [story["system_id"]], "sprint_index": 5},
    )
    assert resp.status_code == 201
    assert resp.json()["sprint_index"] == 5


@pytest.mark.asyncio
async def test_create_group_unscheduled_needs_no_check(client, swimline, feature, story):
    resp = await client.post(
        f"/api/v1/swimlines/{swimline['system_id']}/groups",
        json={"name": "G", "feature_system_id": feature["system_id"], "pbi_ids": [story["system_id"]], "sprint_index": None},
    )
    assert resp.status_code == 201
    assert resp.json()["sprint_index"] is None


@pytest.mark.asyncio
async def test_negative_index_is_still_a_schema_error(client, swimline, feature, story):
    resp = await client.post(
        f"/api/v1/swimlines/{swimline['system_id']}/groups",
        json={"name": "G", "feature_system_id": feature["system_id"], "pbi_ids": [story["system_id"]], "sprint_index": -1},
    )
    assert resp.status_code == 422
    assert resp.json()["detail"][0]["loc"][-1] == "sprint_index"


@pytest.mark.asyncio
async def test_update_group_past_the_last_sprint_is_refused_and_changes_nothing(client, swimline, feature, story):
    group = (await client.post(
        f"/api/v1/swimlines/{swimline['system_id']}/groups",
        json={"name": "G", "feature_system_id": feature["system_id"], "pbi_ids": [story["system_id"]], "sprint_index": 2},
    )).json()
    resp = await client.patch(f"/api/v1/groups/{group['system_id']}", json={"sprint_index": 5})
    _assert_not_in_pi(resp, 5, 5)
    after = (await client.get(f"/api/v1/groups/{group['system_id']}")).json()
    assert after["sprint_index"] == 2


@pytest.mark.asyncio
async def test_update_group_into_a_sixth_sprint_and_back_to_unscheduled(client, db, pi, swimline, feature, story):
    await _add_sixth_sprint(db, pi)
    group = (await client.post(
        f"/api/v1/swimlines/{swimline['system_id']}/groups",
        json={"name": "G", "feature_system_id": feature["system_id"], "pbi_ids": [story["system_id"]]},
    )).json()
    resp = await client.patch(f"/api/v1/groups/{group['system_id']}", json={"sprint_index": 5})
    assert resp.status_code == 200
    assert resp.json()["sprint_index"] == 5
    resp = await client.patch(f"/api/v1/groups/{group['system_id']}", json={"sprint_index": None})
    assert resp.status_code == 200
    assert resp.json()["sprint_index"] is None


@pytest.mark.asyncio
async def test_place_story_past_the_last_sprint_is_refused_and_leaves_it_unplaced(client, story):
    resp = await client.post(f"/api/v1/pbis/{story['system_id']}/place", json={"sprint_index": 5})
    _assert_not_in_pi(resp, 5, 5)
    after = (await client.get(f"/api/v1/pbis/{story['system_id']}")).json()
    assert after["group_id"] is None


@pytest.mark.asyncio
async def test_place_story_in_a_sixth_sprint(client, db, pi, story):
    await _add_sixth_sprint(db, pi)
    resp = await client.post(f"/api/v1/pbis/{story['system_id']}/place", json={"sprint_index": 5})
    assert resp.status_code == 200
    assert resp.json()["group"]["sprint_index"] == 5
