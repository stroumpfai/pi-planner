"""Carrying a feature to a later PI from the board's tray, and what deleting it takes.

The carry plan proposes the unfinished stories that are not planned; a planned
story (on a card in its PI) stays and is refused by name. The deletion preview
names everything ``DELETE /features/{id}`` removes, continuations included.
"""

import pytest


@pytest.fixture
async def project(client):
    return (await client.post("/api/v1/projects/", json={"name": "Carry"})).json()


async def _pi(client, pid: str, name: str, start: str) -> dict:
    return (await client.post(f"/api/v1/projects/{pid}/pis", json={"name": name, "start_date": start})).json()


async def _lane(client, pi_id: str, name: str) -> dict:
    return (await client.post(f"/api/v1/pis/{pi_id}/swimlines", json={"name": name})).json()


async def _story(client, pid: str, fid: str, title: str, user_id: int, **extra) -> dict:
    resp = await client.post(
        f"/api/v1/projects/{pid}/pbis",
        json={"title": title, "parent_feature_system_id": fid, "id": user_id, **extra},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


@pytest.fixture
async def board(client, project):
    """[101] Checkout in Q2 · Payments, with a done, a placed, a grouped and two open stories."""
    pid = project["system_id"]
    q2 = await _pi(client, pid, "Q2", "2026-04-06")
    q3 = await _pi(client, pid, "Q3", "2026-07-06")
    lane = await _lane(client, q2["system_id"], "Payments")
    lane3 = await _lane(client, q3["system_id"], " payments ")
    feature = (await client.post(f"/api/v1/projects/{pid}/features", json={"title": "Checkout", "id": 101})).json()
    fid = feature["system_id"]
    await client.patch(f"/api/v1/features/{fid}", json={"swimlane_id": lane["system_id"]})

    done_state = (await client.post(
        f"/api/v1/projects/{pid}/states/", json={"item_type": "story", "value": "Closed", "category": "done"},
    )).json()
    done = await _story(client, pid, fid, "Address autocomplete", 204, state_id=done_state["system_id"])
    placed = await _story(client, pid, fid, "Payment summary", 201)
    grouped = await _story(client, pid, fid, "Order review", 202)
    open1 = await _story(client, pid, fid, "Card form validation", 205)
    bug = await _story(client, pid, fid, "Total rounds wrong", 311, item_type="bug")

    assert (await client.post(f"/api/v1/pbis/{placed['system_id']}/place", json={"sprint_index": 0})).status_code == 200
    group = await client.post(
        f"/api/v1/swimlines/{lane['system_id']}/groups",
        json={"name": "Review", "feature_system_id": fid, "sprint_index": 1, "pbi_ids": [grouped["system_id"]]},
    )
    assert group.status_code == 201, group.text

    return {
        "pid": pid, "fid": fid, "q2": q2, "q3": q3, "lane3": lane3,
        "done": done, "placed": placed, "grouped": grouped, "open": open1, "bug": bug,
    }


@pytest.mark.asyncio
async def test_the_plan_proposes_the_unfinished_unplanned_stories(client, board):
    resp = await client.get(f"/api/v1/features/{board['fid']}/carry-plan")
    assert resp.status_code == 200
    stories = {s["id"]: s for s in resp.json()["stories"]}

    assert [s["id"] for s in resp.json()["stories"]] == [201, 202, 204, 205, 311]
    assert {i for i, s in stories.items() if s["carry"]} == {205, 311}
    assert stories[204]["done"] and not stories[204]["planned"]
    assert stories[201]["planned"] and stories[201]["sprint_index"] == 0 and stories[201]["group_name"] is None
    assert stories[202]["planned"] and stories[202]["sprint_index"] == 1 and stories[202]["group_name"] == "Review"
    assert stories[311]["item_type"] == "bug"


@pytest.mark.asyncio
async def test_carry_by_default_takes_the_proposal_into_a_continuation(client, board):
    resp = await client.post(f"/api/v1/features/{board['fid']}/carry", json={"target_pi_id": board["q3"]["system_id"]})
    assert resp.status_code == 200, resp.text
    cont = resp.json()
    assert cont["continued_from_feature_id"] == board["fid"]
    # The swimline is matched by name, ignoring case and spaces.
    assert cont["swimlane_id"] == board["lane3"]["system_id"]

    for key in ("open", "bug"):
        pbi = (await client.get(f"/api/v1/pbis/{board[key]['system_id']}")).json()
        assert pbi["parent_feature_system_id"] == cont["system_id"]
    for key in ("done", "placed", "grouped"):
        pbi = (await client.get(f"/api/v1/pbis/{board[key]['system_id']}")).json()
        assert pbi["parent_feature_system_id"] == board["fid"]


@pytest.mark.asyncio
async def test_a_done_story_can_be_picked_by_hand(client, board):
    resp = await client.post(
        f"/api/v1/features/{board['fid']}/carry",
        json={"target_pi_id": board["q3"]["system_id"], "pbi_ids": [board["done"]["system_id"]]},
    )
    assert resp.status_code == 200
    pbi = (await client.get(f"/api/v1/pbis/{board['done']['system_id']}")).json()
    assert pbi["parent_feature_system_id"] == resp.json()["system_id"]


@pytest.mark.asyncio
async def test_a_planned_story_is_refused_by_name(client, board):
    resp = await client.post(
        f"/api/v1/features/{board['fid']}/carry",
        json={"target_pi_id": board["q3"]["system_id"],
              "pbi_ids": [board["open"]["system_id"], board["grouped"]["system_id"]]},
    )
    assert resp.status_code == 422
    assert resp.json()["detail"]["error"] == "STORY_PLANNED"
    assert "[202] Order review" in resp.json()["detail"]["message"]


@pytest.mark.asyncio
async def test_carrying_every_story_moves_the_feature(client, project):
    pid = project["system_id"]
    q2 = await _pi(client, pid, "Q2", "2026-04-06")
    q3 = await _pi(client, pid, "Q3", "2026-07-06")
    lane = await _lane(client, q2["system_id"], "Payments")
    await _lane(client, q3["system_id"], "Payments")
    fid = (await client.post(f"/api/v1/projects/{pid}/features", json={"title": "Small"})).json()["system_id"]
    await client.patch(f"/api/v1/features/{fid}", json={"swimlane_id": lane["system_id"]})
    await _story(client, pid, fid, "Only", 501)

    resp = await client.post(f"/api/v1/features/{fid}/carry", json={"target_pi_id": q3["system_id"]})
    assert resp.status_code == 200
    assert resp.json()["system_id"] == fid
    assert resp.json()["pi_id"] == q3["system_id"]


@pytest.mark.asyncio
async def test_nothing_left_to_carry_is_refused(client, board):
    for key in ("open", "bug"):
        await client.post(f"/api/v1/pbis/{board[key]['system_id']}/place", json={"sprint_index": 2})
    resp = await client.post(f"/api/v1/features/{board['fid']}/carry", json={"target_pi_id": board["q3"]["system_id"]})
    assert resp.status_code == 422
    assert resp.json()["detail"]["error"] == "NOTHING_TO_CARRY"


@pytest.mark.asyncio
async def test_the_target_must_be_a_later_open_pi_with_a_swimlane(client, board):
    pid = board["pid"]
    q1 = await _pi(client, pid, "Q1", "2026-01-05")
    q4 = await _pi(client, pid, "Q4", "2026-10-05")
    await client.patch(f"/api/v1/pis/{board['q3']['system_id']}", json={"state": "closed"})
    url = f"/api/v1/features/{board['fid']}/carry"

    async def error(body: dict) -> str:
        resp = await client.post(url, json=body)
        assert resp.status_code == 422, resp.text
        return str(resp.json()["detail"]["error"])

    assert await error({"target_pi_id": board["q2"]["system_id"]}) == "SAME_PI"
    assert await error({"target_pi_id": q1["system_id"]}) == "TARGET_PI_EARLIER"
    assert await error({"target_pi_id": board["q3"]["system_id"]}) == "PI_CLOSED"
    assert await error({"target_pi_id": q4["system_id"]}) == "NO_MATCHING_SWIMLANE"

    other = await _lane(client, q4["system_id"], "Elsewhere")
    ok = await client.post(url, json={"target_pi_id": q4["system_id"], "target_swimline_id": other["system_id"]})
    assert ok.status_code == 200
    assert await error({"target_pi_id": q4["system_id"], "target_swimline_id": board["lane3"]["system_id"]}) == "SWIMLANE_PI_MISMATCH"


@pytest.mark.asyncio
async def test_carry_can_make_the_swimline_it_lands_in(client, board):
    """An empty later PI is the usual target: the carry adds the lane in the same request."""
    pid = board["pid"]
    q4 = await _pi(client, pid, "Q4", "2026-10-05")
    await _lane(client, q4["system_id"], "Existing")
    resp = await client.post(
        f"/api/v1/features/{board['fid']}/carry",
        json={"target_pi_id": q4["system_id"], "new_swimline_name": "  Payments  "},
    )
    assert resp.status_code == 200, resp.text
    lanes = (await client.get(f"/api/v1/pis/{q4['system_id']}/swimlines")).json()
    assert [lane["name"] for lane in lanes] == ["Existing", "Payments"]
    assert resp.json()["swimlane_id"] == lanes[1]["system_id"]
    pbi = (await client.get(f"/api/v1/pbis/{board['open']['system_id']}")).json()
    assert pbi["swimlane_id"] == lanes[1]["system_id"]


@pytest.mark.asyncio
async def test_a_refused_carry_leaves_no_new_swimline_behind(client, board):
    pid = board["pid"]
    q4 = await _pi(client, pid, "Q4", "2026-10-05")
    resp = await client.post(
        f"/api/v1/features/{board['fid']}/carry",
        json={"target_pi_id": q4["system_id"], "new_swimline_name": "Payments",
              "pbi_ids": [board["placed"]["system_id"]]},
    )
    assert resp.status_code == 422
    assert resp.json()["detail"]["error"] == "STORY_PLANNED"
    assert (await client.get(f"/api/v1/pis/{q4['system_id']}/swimlines")).json() == []


@pytest.mark.asyncio
async def test_a_new_swimline_must_have_a_free_name_and_not_come_with_an_id(client, board):
    url = f"/api/v1/features/{board['fid']}/carry"
    q3 = board["q3"]["system_id"]
    taken = await client.post(url, json={"target_pi_id": q3, "new_swimline_name": "PAYMENTS"})
    assert taken.status_code == 409
    assert taken.json()["detail"]["error"] == "NAME_TAKEN"

    both = await client.post(
        url, json={"target_pi_id": q3, "new_swimline_name": "X", "target_swimline_id": board["lane3"]["system_id"]}
    )
    assert both.status_code == 422
    blank = await client.post(url, json={"target_pi_id": q3, "new_swimline_name": "   "})
    assert blank.status_code == 422


@pytest.mark.asyncio
async def test_a_backlog_feature_cannot_be_carried(client, project):
    pid = project["system_id"]
    q3 = await _pi(client, pid, "Q3", "2026-07-06")
    fid = (await client.post(f"/api/v1/projects/{pid}/features", json={"title": "Loose"})).json()["system_id"]
    resp = await client.post(f"/api/v1/features/{fid}/carry", json={"target_pi_id": q3["system_id"]})
    assert resp.status_code == 422
    assert resp.json()["detail"]["error"] == "FEATURE_NOT_IN_PI"


@pytest.mark.asyncio
async def test_the_deletion_preview_names_the_continuation_and_its_stories(client, board):
    cont = (await client.post(
        f"/api/v1/features/{board['fid']}/carry", json={"target_pi_id": board["q3"]["system_id"]},
    )).json()

    resp = await client.get(f"/api/v1/features/{board['fid']}/deletion-preview")
    assert resp.status_code == 200
    preview = resp.json()
    assert [f["system_id"] for f in preview["features"]] == [board["fid"], cont["system_id"]]
    origin, carried = preview["features"]
    assert not origin["is_continuation"] and origin["pi_name"] == "Q2"
    assert carried["is_continuation"] and carried["pi_name"] == "Q3"
    assert [s["id"] for s in origin["stories"]] == [201, 202, 204]
    assert [s["id"] for s in carried["stories"]] == [205, 311]
    assert preview["story_count"] == 5
    assert preview["group_count"] == 2  # the lone card in sprint 1 and "Review"

    # Reading it deletes nothing.
    assert (await client.get(f"/api/v1/features/{board['fid']}")).status_code == 200


@pytest.mark.asyncio
async def test_unknown_features_answer_404(client):
    for path in ("carry-plan", "deletion-preview"):
        assert (await client.get(f"/api/v1/features/nope/{path}")).status_code == 404


# ── Work moves forward along a lineage, never back (LINEAGE_ORDER) ───────────

async def _continuation(client, board) -> dict:
    resp = await client.post(f"/api/v1/features/{board['fid']}/carry", json={"target_pi_id": board["q3"]["system_id"]})
    assert resp.status_code == 200, resp.text
    return resp.json()


async def _q2_lane(client, board) -> str:
    lanes = (await client.get(f"/api/v1/pis/{board['q2']['system_id']}/swimlines")).json()
    return str(lanes[0]["system_id"])


def _refused(resp) -> str:
    assert resp.status_code == 422, resp.text
    assert resp.json()["detail"]["error"] == "LINEAGE_ORDER"
    return str(resp.json()["detail"]["message"])


@pytest.mark.asyncio
async def test_a_continuations_stories_cannot_be_split_back_into_the_origins_pi(client, board):
    cont = await _continuation(client, board)
    url = f"/api/v1/features/{cont['system_id']}/split"
    q2 = board["q2"]["system_id"]
    lane = await _q2_lane(client, board)

    # Some of its stories (a new part) or all of them (the continuation itself moves).
    some = await client.post(url, json={"target_pi_id": q2, "target_swimline_id": lane, "pbi_ids": [board["open"]["system_id"]]})
    assert "cancel the continuation" in _refused(some)
    every = [board["open"]["system_id"], board["bug"]["system_id"]]
    _refused(await client.post(url, json={"target_pi_id": q2, "target_swimline_id": lane, "pbi_ids": every}))

    titles = [f["title"] for f in (await client.get(f"/api/v1/projects/{board['pid']}/features")).json()]
    assert titles.count("Checkout") == 2


@pytest.mark.asyncio
async def test_a_continuation_cannot_be_placed_on_an_earlier_parts_board(client, board):
    cont = await _continuation(client, board)
    await client.patch(f"/api/v1/features/{cont['system_id']}", json={"location": "backlog"})
    resp = await client.patch(f"/api/v1/features/{cont['system_id']}", json={"swimlane_id": await _q2_lane(client, board)})
    _refused(resp)


@pytest.mark.asyncio
async def test_dates_order_the_lineage_even_in_another_pi(client, board):
    pid = board["pid"]
    cont = await _continuation(client, board)
    q1 = await _pi(client, pid, "Q1", "2026-01-05")
    q1_lane = await _lane(client, q1["system_id"], "Payments")
    q4 = await _pi(client, pid, "Q4", "2026-10-05")
    q4_lane = await _lane(client, q4["system_id"], "Payments")

    # The continuation may not go before its origin…
    await client.patch(f"/api/v1/features/{cont['system_id']}", json={"location": "backlog"})
    msg = _refused(await client.patch(f"/api/v1/features/{cont['system_id']}", json={"swimlane_id": q1_lane["system_id"]}))
    assert msg == "Q1 starts before Q2, which holds an earlier part of this feature."
    # …nor the origin after its continuation.
    await client.patch(f"/api/v1/features/{cont['system_id']}", json={"swimlane_id": board["lane3"]["system_id"]})
    msg = _refused(await client.patch(f"/api/v1/features/{board['fid']}", json={"swimlane_id": q4_lane["system_id"]}))
    assert msg == "Q4 starts after Q3, which holds a later part of this feature."
    # Forward is fine.
    ok = await client.patch(f"/api/v1/features/{cont['system_id']}", json={"swimlane_id": q4_lane["system_id"]})
    assert ok.status_code == 200, ok.text


@pytest.mark.asyncio
async def test_undated_pis_are_ordered_by_the_parts_they_hold(client, project):
    """Without dates, only the PIs the lineage already occupies say what is earlier."""
    pid = project["system_id"]
    a = (await client.post(f"/api/v1/projects/{pid}/pis", json={"name": "A"})).json()
    b = (await client.post(f"/api/v1/projects/{pid}/pis", json={"name": "B"})).json()
    lane_a = await _lane(client, a["system_id"], "Lane")
    lane_b = await _lane(client, b["system_id"], "Lane")
    fid = (await client.post(f"/api/v1/projects/{pid}/features", json={"title": "F"})).json()["system_id"]
    await client.patch(f"/api/v1/features/{fid}", json={"swimlane_id": lane_a["system_id"]})
    await _story(client, pid, fid, "Stays", 900)
    s1 = await _story(client, pid, fid, "One", 901)
    s2 = await _story(client, pid, fid, "Two", 902)
    cont = (await client.post(
        f"/api/v1/features/{fid}/split",
        json={"target_pi_id": b["system_id"], "target_swimline_id": lane_b["system_id"], "pbi_ids": [s2["system_id"]]},
    )).json()

    back = await client.post(
        f"/api/v1/features/{cont['system_id']}/split",
        json={"target_pi_id": a["system_id"], "target_swimline_id": lane_a["system_id"], "pbi_ids": [s2["system_id"]]},
    )
    _refused(back)
    # Splitting the origin into B again (a sibling branch) stays allowed.
    again = await client.post(
        f"/api/v1/features/{fid}/split",
        json={"target_pi_id": b["system_id"], "target_swimline_id": lane_b["system_id"], "pbi_ids": [s1["system_id"]]},
    )
    assert again.status_code == 200, again.text
