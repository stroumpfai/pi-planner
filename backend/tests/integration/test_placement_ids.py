"""Placement IDs must belong to the item's own project (security audit #4).

A feature or story is placed by the PI, swimlane or group IDs its request carries.
Each of these tests sends an ID from *another* project, or one that contradicts the
rest of the request, and checks the write is refused and nothing moved. An ID of
another project answers 404, as the carry route does, so its existence is not told.
"""

import pytest

pytestmark = pytest.mark.asyncio


async def _board(client, name: str) -> dict[str, str]:
    """A project with one PI, one swimlane and one feature on it."""
    pid = (await client.post("/api/v1/projects/", json={"name": name})).json()["system_id"]
    pi = (await client.post(f"/api/v1/projects/{pid}/pis", json={"name": f"{name} PI"})).json()["system_id"]
    lane = (await client.post(f"/api/v1/pis/{pi}/swimlines", json={"name": "Lane"})).json()["system_id"]
    fid = (await client.post(f"/api/v1/projects/{pid}/features", json={"title": f"{name} feature"})).json()["system_id"]
    assert (await client.patch(f"/api/v1/features/{fid}", json={"swimlane_id": lane})).status_code == 200
    return {"project": pid, "pi": pi, "lane": lane, "feature": fid}


async def _story(client, board: dict[str, str], title: str = "Story") -> str:
    resp = await client.post(
        f"/api/v1/projects/{board['project']}/pbis",
        json={"title": title, "parent_feature_system_id": board["feature"]},
    )
    return resp.json()["system_id"]


async def _group(client, board: dict[str, str], name: str = "G") -> str:
    """A group holding a story of its own: a group is never created empty."""
    resp = await client.post(
        f"/api/v1/swimlines/{board['lane']}/groups",
        json={"name": name, "feature_system_id": board["feature"],
              "pbi_ids": [await _story(client, board, f"{name} story")]},
    )
    assert resp.status_code == 201
    return resp.json()["system_id"]


@pytest.fixture
async def boards(client):
    return await _board(client, "Mine"), await _board(client, "Theirs")


# ── Feature PATCH ───────────────────────────────────────────────────────────────

async def test_feature_cannot_move_to_another_projects_swimlane(client, boards):
    mine, theirs = boards
    resp = await client.patch(f"/api/v1/features/{mine['feature']}", json={"swimlane_id": theirs["lane"]})
    assert resp.status_code == 404
    feature = (await client.get(f"/api/v1/features/{mine['feature']}")).json()
    assert (feature["swimlane_id"], feature["pi_id"]) == (mine["lane"], mine["pi"])


async def test_a_pi_id_sent_with_the_swimlane_must_be_its_pi(client, boards):
    mine, theirs = boards
    resp = await client.patch(
        f"/api/v1/features/{mine['feature']}", json={"swimlane_id": mine["lane"], "pi_id": theirs["pi"]}
    )
    assert resp.status_code == 422
    assert resp.json()["detail"]["error"] == "SWIMLANE_PI_MISMATCH"


async def test_the_pi_is_taken_from_the_swimlane(client, boards):
    mine, _ = boards
    pi2 = (await client.post(f"/api/v1/projects/{mine['project']}/pis", json={"name": "Next"})).json()["system_id"]
    lane2 = (await client.post(f"/api/v1/pis/{pi2}/swimlines", json={"name": "Lane"})).json()["system_id"]
    resp = await client.patch(
        f"/api/v1/features/{mine['feature']}", json={"location": "pi", "swimlane_id": lane2, "pi_id": pi2}
    )
    assert resp.status_code == 200
    assert (resp.json()["swimlane_id"], resp.json()["pi_id"]) == (lane2, pi2)


@pytest.mark.parametrize(
    "body",
    [
        {"location": "pi"},
        {"swimlane_id": None},
        {"pi_id": "PLACEHOLDER"},
        {"location": "pi", "pi_id": "PLACEHOLDER"},
    ],
)
async def test_placement_fields_alone_are_refused(client, boards, body):
    """Only a whole move is accepted: to a swimlane, or location='backlog'."""
    mine, theirs = boards
    body = {k: (theirs["pi"] if v == "PLACEHOLDER" else v) for k, v in body.items()}
    resp = await client.patch(f"/api/v1/features/{mine['feature']}", json=body)
    assert resp.status_code == 422
    assert resp.json()["detail"]["error"] == "PLACEMENT_INCOMPLETE"
    feature = (await client.get(f"/api/v1/features/{mine['feature']}")).json()
    assert (feature["location"], feature["swimlane_id"], feature["pi_id"]) == ("pi", mine["lane"], mine["pi"])


async def test_metadata_only_patch_still_works(client, boards):
    mine, _ = boards
    resp = await client.patch(f"/api/v1/features/{mine['feature']}", json={"title": "Renamed"})
    assert resp.status_code == 200
    assert resp.json()["pi_id"] == mine["pi"]


# ── Split ───────────────────────────────────────────────────────────────────────

async def test_split_cannot_target_another_project(client, boards):
    mine, theirs = boards
    story = await _story(client, mine)
    resp = await client.post(
        f"/api/v1/features/{mine['feature']}/split",
        json={"target_pi_id": theirs["pi"], "target_swimline_id": theirs["lane"], "pbi_ids": [story]},
    )
    assert resp.status_code == 404
    theirs_features = (await client.get(f"/api/v1/projects/{theirs['project']}/features")).json()
    assert [f["title"] for f in theirs_features] == ["Theirs feature"]
    mine_features = (await client.get(f"/api/v1/projects/{mine['project']}/features")).json()
    assert len(mine_features) == 1


# ── PBI PATCH ───────────────────────────────────────────────────────────────────

async def test_story_cannot_join_another_projects_group(client, boards):
    mine, theirs = boards
    story = await _story(client, mine)
    their_group = await _group(client, theirs)
    resp = await client.patch(f"/api/v1/pbis/{story}", json={"group_id": their_group})
    assert resp.status_code == 404
    assert (await client.get(f"/api/v1/pbis/{story}")).json()["group_id"] is None


async def test_story_cannot_join_a_group_of_another_feature(client, boards):
    mine, _ = boards
    other = (await client.post(f"/api/v1/projects/{mine['project']}/features", json={"title": "Other"})).json()
    await client.patch(f"/api/v1/features/{other['system_id']}", json={"swimlane_id": mine["lane"]})
    other_story = await _story(client, {**mine, "feature": other["system_id"]}, "Other story")
    other_group = (await client.post(
        f"/api/v1/swimlines/{mine['lane']}/groups",
        json={"name": "Theirs", "feature_system_id": other["system_id"], "pbi_ids": [other_story]},
    )).json()["system_id"]
    story = await _story(client, mine)
    resp = await client.patch(f"/api/v1/pbis/{story}", json={"group_id": other_group})
    assert resp.status_code == 422
    assert resp.json()["detail"]["error"] == "GROUP_NOT_IN_FEATURE"


async def test_story_joins_and_leaves_a_group_of_its_own_feature(client, boards):
    mine, _ = boards
    story = await _story(client, mine)
    group = await _group(client, mine)
    resp = await client.patch(f"/api/v1/pbis/{story}", json={"group_id": group})
    assert resp.status_code == 200 and resp.json()["group_id"] == group
    resp = await client.patch(f"/api/v1/pbis/{story}", json={"group_id": None})
    assert resp.status_code == 200 and resp.json()["group_id"] is None


async def test_story_group_must_exist(client, boards):
    mine, _ = boards
    story = await _story(client, mine)
    resp = await client.patch(f"/api/v1/pbis/{story}", json={"group_id": "no-such-group"})
    assert resp.status_code == 404


@pytest.mark.parametrize("field", ["pi_id", "swimlane_id"])
async def test_story_pi_and_swimlane_must_be_this_projects(client, boards, field):
    mine, theirs = boards
    story = await _story(client, mine)
    foreign = theirs["pi"] if field == "pi_id" else theirs["lane"]
    resp = await client.patch(f"/api/v1/pbis/{story}", json={field: foreign})
    assert resp.status_code == 404
    assert (await client.get(f"/api/v1/pbis/{story}")).json()[field] is None

    own = mine["pi"] if field == "pi_id" else mine["lane"]
    resp = await client.patch(f"/api/v1/pbis/{story}", json={field: own})
    assert resp.status_code == 200 and resp.json()[field] == own
    resp = await client.patch(f"/api/v1/pbis/{story}", json={field: None})
    assert resp.status_code == 200 and resp.json()[field] is None
