"""Adding a sprint at the end of a PI, and removing its last one (plan-sprint-cadence.md, D3).

Adding works on a draft or running PI and is refused on a closed one. Removing is
previewed, refused outside a draft, and leaves the groups of the removed sprint in
their swimlanes, unscheduled.
"""
import pytest


@pytest.fixture
async def board(client):
    project = (await client.post("/api/v1/projects/", json={"name": "Cadence"})).json()
    pid = project["system_id"]
    pi = (await client.post(f"/api/v1/projects/{pid}/pis", json={"name": "Q1"})).json()
    lane = (await client.post(f"/api/v1/pis/{pi['system_id']}/swimlines", json={"name": "Lane"})).json()
    feature = (await client.post(f"/api/v1/projects/{pid}/features", json={"id": 42, "title": "Billing"})).json()
    await client.patch(f"/api/v1/features/{feature['system_id']}", json={"swimlane_id": lane["system_id"]})
    return {"project_id": pid, "pi_id": pi["system_id"], "lane_id": lane["system_id"], "feature": feature}


async def _group(client, board, name: str, sprint_index: int | None, efforts: tuple[float | None, ...] = (None,)) -> dict:
    """A group of one story per effort: a group is never empty."""
    stories = []
    for n, effort in enumerate(efforts):
        stories.append((await client.post(
            f"/api/v1/projects/{board['project_id']}/pbis",
            json={"title": f"{name} {n}", "effort": effort,
                  "parent_feature_system_id": board["feature"]["system_id"]},
        )).json()["system_id"])
    resp = await client.post(
        f"/api/v1/swimlines/{board['lane_id']}/groups",
        json={"name": name, "feature_system_id": board["feature"]["system_id"],
              "sprint_index": sprint_index, "pbi_ids": stories},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _indices(client, pi_id: str) -> list[int]:
    return [s["sprint_index"] for s in (await client.get(f"/api/v1/pis/{pi_id}/sprints")).json()]


async def _set_state(client, pi_id: str, state: str) -> None:
    resp = await client.patch(f"/api/v1/pis/{pi_id}", json={"state": state})
    assert resp.status_code == 200, resp.text


# ── Adding ────────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_adding_appends_an_empty_sprint(client, board):
    resp = await client.post(f"/api/v1/pis/{board['pi_id']}/sprints")
    assert resp.status_code == 201, resp.text
    sprint = resp.json()
    assert sprint["sprint_index"] == 5
    assert (sprint["available"], sprint["start_date"], sprint["end_date"], sprint["iteration_path"]) == (
        0, None, None, None,
    )
    assert await _indices(client, board["pi_id"]) == [0, 1, 2, 3, 4, 5]
    assert (await client.get(f"/api/v1/pis/{board['pi_id']}")).json()["sprint_count"] == 6


@pytest.mark.asyncio
async def test_the_added_sprint_takes_groups(client, board):
    await client.post(f"/api/v1/pis/{board['pi_id']}/sprints")
    group = await _group(client, board, "Late", 5)
    assert group["sprint_index"] == 5


@pytest.mark.asyncio
async def test_adding_to_a_running_pi_is_allowed(client, board):
    await _set_state(client, board["pi_id"], "in_progress")
    resp = await client.post(f"/api/v1/pis/{board['pi_id']}/sprints")
    assert resp.status_code == 201, resp.text


@pytest.mark.asyncio
async def test_adding_to_a_closed_pi_is_refused(client, board):
    await _set_state(client, board["pi_id"], "closed")
    resp = await client.post(f"/api/v1/pis/{board['pi_id']}/sprints")
    assert resp.status_code == 403
    assert await _indices(client, board["pi_id"]) == [0, 1, 2, 3, 4]


@pytest.mark.asyncio
async def test_adding_past_26_is_refused(client, board):
    pi = (await client.post(
        f"/api/v1/projects/{board['project_id']}/pis", json={"name": "Long", "sprint_count": 26},
    )).json()
    resp = await client.post(f"/api/v1/pis/{pi['system_id']}/sprints")
    assert resp.status_code == 422
    assert resp.json()["detail"]["error"] == "SPRINT_LIMIT"


@pytest.mark.asyncio
async def test_a_reader_cannot_add(reader_client, board):
    resp = await reader_client.post(f"/api/v1/pis/{board['pi_id']}/sprints")
    assert resp.status_code == 403


# ── The removal preview ───────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_the_preview_names_the_groups_in_the_last_sprint_and_their_effort(client, board):
    await _group(client, board, "Late", 4, efforts=(3, 5))
    await _group(client, board, "Early", 1, efforts=(8,))
    await _group(client, board, "Also late", 4)

    resp = await client.get(f"/api/v1/pis/{board['pi_id']}/sprints/last/removal-preview")
    assert resp.status_code == 200, resp.text
    preview = resp.json()
    assert preview["sprint_number"] == 5
    assert preview["removable"] is True and preview["reason"] is None
    assert [(g["name"], g["feature_id"], g["feature_title"], g["effort"]) for g in preview["groups"]] == [
        ("Also late", 42, "Billing", 0.0),
        ("Late", 42, "Billing", 8.0),
    ]


@pytest.mark.asyncio
async def test_the_preview_says_why_a_running_pi_cannot_lose_a_sprint(client, board):
    await _set_state(client, board["pi_id"], "in_progress")
    preview = (await client.get(f"/api/v1/pis/{board['pi_id']}/sprints/last/removal-preview")).json()
    assert preview["removable"] is False
    assert "Move it back to Draft" in preview["reason"]


@pytest.mark.asyncio
async def test_a_reader_can_read_the_preview(reader_client, board):
    resp = await reader_client.get(f"/api/v1/pis/{board['pi_id']}/sprints/last/removal-preview")
    assert resp.status_code == 200


# ── Removing ──────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_removing_unschedules_the_last_sprints_groups_and_keeps_the_rest(client, board):
    late = await _group(client, board, "Late", 4, efforts=(3,))
    early = await _group(client, board, "Early", 1)

    resp = await client.delete(f"/api/v1/pis/{board['pi_id']}/sprints/last")
    assert resp.status_code == 200, resp.text
    assert resp.json() == {
        "removed_sprint_number": 5,
        "sprint_count": 4,
        "unscheduled_groups": [{"system_id": late["system_id"], "name": "Late", "sprint_number": 5}],
    }
    assert await _indices(client, board["pi_id"]) == [0, 1, 2, 3]

    after = (await client.get(f"/api/v1/groups/{late['system_id']}")).json()
    assert after["sprint_index"] is None
    assert after["swimline_id"] == board["lane_id"]
    stories = (await client.get(f"/api/v1/projects/{board['project_id']}/pbis")).json()
    assert [s["group_id"] for s in stories if s["title"] == "Late 0"] == [late["system_id"]]
    assert (await client.get(f"/api/v1/groups/{early['system_id']}")).json()["sprint_index"] == 1


@pytest.mark.asyncio
async def test_removing_then_adding_gives_back_an_empty_sprint(client, board):
    await _group(client, board, "Late", 4)
    await client.delete(f"/api/v1/pis/{board['pi_id']}/sprints/last")
    await client.post(f"/api/v1/pis/{board['pi_id']}/sprints")
    preview = (await client.get(f"/api/v1/pis/{board['pi_id']}/sprints/last/removal-preview")).json()
    assert preview["groups"] == []


@pytest.mark.asyncio
async def test_removing_from_a_running_pi_is_refused(client, board):
    late = await _group(client, board, "Late", 4)
    await _set_state(client, board["pi_id"], "in_progress")

    resp = await client.delete(f"/api/v1/pis/{board['pi_id']}/sprints/last")
    assert resp.status_code == 409
    assert resp.json()["detail"]["error"] == "PI_NOT_DRAFT"
    assert await _indices(client, board["pi_id"]) == [0, 1, 2, 3, 4]
    assert (await client.get(f"/api/v1/groups/{late['system_id']}")).json()["sprint_index"] == 4


@pytest.mark.asyncio
async def test_removing_from_a_closed_pi_is_refused(client, board):
    await _set_state(client, board["pi_id"], "closed")
    resp = await client.delete(f"/api/v1/pis/{board['pi_id']}/sprints/last")
    assert resp.status_code == 409
    assert resp.json()["detail"]["error"] == "PI_NOT_DRAFT"


@pytest.mark.asyncio
async def test_the_only_sprint_cannot_be_removed(client, board):
    pi = (await client.post(
        f"/api/v1/projects/{board['project_id']}/pis", json={"name": "Short", "sprint_count": 1},
    )).json()
    resp = await client.delete(f"/api/v1/pis/{pi['system_id']}/sprints/last")
    assert resp.status_code == 409
    assert resp.json()["detail"]["error"] == "ONLY_SPRINT"
    assert await _indices(client, pi["system_id"]) == [0]


@pytest.mark.asyncio
async def test_a_reader_cannot_remove(reader_client, board):
    resp = await reader_client.delete(f"/api/v1/pis/{board['pi_id']}/sprints/last")
    assert resp.status_code == 403


@pytest.mark.asyncio
async def test_a_saved_plan_survives_a_removed_sprint(client, board):
    # In Progress saves the plan; back to Draft keeps it. The forecast then shows
    # the removed sprint gone rather than failing (D3: the saved plan needs no change).
    await _group(client, board, "Late", 4, efforts=(3,))
    await _set_state(client, board["pi_id"], "in_progress")
    await _set_state(client, board["pi_id"], "draft")

    resp = await client.delete(f"/api/v1/pis/{board['pi_id']}/sprints/last")
    assert resp.status_code == 200, resp.text
    await client.post(f"/api/v1/pis/{board['pi_id']}/sprints")
    await client.post(f"/api/v1/pis/{board['pi_id']}/sprints")
    forecast = await client.get(f"/api/v1/pis/{board['pi_id']}/forecast")
    assert forecast.status_code == 200, forecast.text
    baseline = forecast.json()["baseline"]
    assert (baseline["sprints_added"], baseline["sprints_removed"]) == (2, 1)
    # Today's six sprints: the four kept have saved figures, the two added read null.
    assert len(baseline["plan"]) == 6 and baseline["plan"][4:] == [None, None]
