"""CSV import: placing items on the PI board from their Iteration Path."""
from typing import Any

import pytest
from httpx import AsyncClient

PI8 = "Planner\\PI 08"
PI9 = "Planner\\PI 09"


def _url(pid: str) -> str:
    return f"/api/v1/projects/{pid}/import/csv"


def _row(n: int, item_type: str, title: str, **kw: Any) -> dict[str, Any]:
    # Every feature needs an Epic to be imported (ADR 0017); 900 stands in for one.
    if item_type == "feature":
        kw.setdefault("parent_id", 900)
    return {"row_number": n, "item_type": item_type, "title": title, **kw}


async def _import(
    client: AsyncClient, pid: str, rows: list[dict[str, Any]], *, apply: bool = True,
    dry_run: bool = False, column: bool = True,
) -> dict[str, Any]:
    """Run the import; the result carries the plan from a dry run of the same request."""
    body = {"rows": rows, "has_iteration_column": column, "apply_iterations": apply}
    review = await client.post(_url(pid) + "?dry_run=true", json=body)
    assert review.status_code == 200, review.text
    if dry_run:
        return dict(review.json())
    resp = await client.post(_url(pid), json=body)
    assert resp.status_code == 200, resp.text
    return {**resp.json(), "plan": review.json()["plan"]}


async def _make_pi(client: AsyncClient, pid: str, name: str, path: str | None) -> dict[str, Any]:
    pi = (await client.post(f"/api/v1/projects/{pid}/pis", json={"name": name})).json()
    if path is not None:
        await client.patch(f"/api/v1/pis/{pi['system_id']}", json={"iteration_path": path})
        sprints = (await client.get(f"/api/v1/pis/{pi['system_id']}/sprints")).json()
        for s in sprints:
            resp = await client.patch(
                f"/api/v1/sprints/{s['system_id']}",
                json={"iteration_path": f"{path}\\Sprint {s['sprint_index'] + 1}"},
            )
            assert resp.status_code == 200, resp.text
    return dict(pi)


async def _lanes(client: AsyncClient, pi: dict[str, Any]) -> dict[str, str]:
    lanes = (await client.get(f"/api/v1/pis/{pi['system_id']}/swimlines")).json()
    return {lane["name"]: lane["system_id"] for lane in lanes}


async def _feature(client: AsyncClient, pid: str, user_id: int) -> dict[str, Any]:
    features = (await client.get(f"/api/v1/projects/{pid}/features")).json()
    return dict(next(f for f in features if f["id"] == user_id))


async def _pbi(client: AsyncClient, pid: str, user_id: int) -> dict[str, Any]:
    pbis = (await client.get(f"/api/v1/projects/{pid}/pbis")).json()
    return dict(next(p for p in pbis if p["id"] == user_id))


async def _sprint_of(client: AsyncClient, pbi: dict[str, Any]) -> int | None:
    if pbi["group_id"] is None:
        return None
    group = (await client.get(f"/api/v1/groups/{pbi['group_id']}")).json()
    return int(group["sprint_index"]) if group["sprint_index"] is not None else None


@pytest.fixture
async def pid(client: AsyncClient) -> str:
    project = (await client.post("/api/v1/projects/", json={"name": "Iterations"})).json()
    return str(project["system_id"])


# ── Matching ──────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_feature_and_stories_land_in_pi_and_sprints(client, pid):
    pi = await _make_pi(client, pid, "PI 08", PI8)
    data = await _import(client, pid, [
        _row(2, "feature", "Auth", user_id=101, iteration=PI8),
        _row(3, "story", "Login", user_id=201, parent_id=101, iteration=PI8 + "\\Sprint 1"),
        _row(4, "story", "Reset", user_id=202, parent_id=101, iteration=PI8 + "\\Sprint 2"),
    ])
    assert data["items_placed"] == 3

    feature = await _feature(client, pid, 101)
    lanes = await _lanes(client, pi)
    assert feature["location"] == "pi"
    assert feature["pi_id"] == pi["system_id"]
    assert feature["swimlane_id"] == lanes["Needs Swimlane"]
    assert await _sprint_of(client, await _pbi(client, pid, 201)) == 0
    assert await _sprint_of(client, await _pbi(client, pid, 202)) == 1


@pytest.mark.asyncio
async def test_matching_ignores_case_separators_and_spacing(client, pid):
    pi = await _make_pi(client, pid, "PI 08", PI8)
    await _import(client, pid, [
        _row(2, "feature", "Auth", user_id=101, iteration=" planner / pi  08/ "),
    ])
    assert (await _feature(client, pid, 101))["pi_id"] == pi["system_id"]


@pytest.mark.asyncio
async def test_unmatched_path_leaves_new_item_in_backlog_and_is_reported(client, pid):
    await _make_pi(client, pid, "PI 08", PI8)
    data = await _import(client, pid, [
        _row(2, "feature", "Auth", user_id=101, iteration=PI9),
        _row(3, "feature", "Pay", user_id=102, iteration="planner\\pi 09"),
        _row(4, "feature", "Root", user_id=103, iteration="Planner"),
        _row(5, "feature", "Blank", user_id=104, iteration=""),
    ])
    assert data["items_placed"] == 0
    assert data["unmatched_iterations"] == [
        {"path": PI9, "rows": 2},
        {"path": "Planner", "rows": 1},
    ]
    for uid in (101, 102, 103, 104):
        assert (await _feature(client, pid, uid))["location"] == "backlog"


@pytest.mark.asyncio
async def test_unmatched_path_never_moves_a_placed_feature_to_backlog(client, pid):
    pi = await _make_pi(client, pid, "PI 08", PI8)
    await _import(client, pid, [_row(2, "feature", "Auth", user_id=101, iteration=PI8)])
    await _import(client, pid, [_row(2, "feature", "Auth", user_id=101, iteration="Planner")])
    assert (await _feature(client, pid, 101))["pi_id"] == pi["system_id"]


# ── Opt-out ───────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_opted_out_import_places_nothing(client, pid):
    await _make_pi(client, pid, "PI 08", PI8)
    data = await _import(
        client, pid, [_row(2, "feature", "Auth", user_id=101, iteration=PI8)], apply=False,
    )
    assert data["items_placed"] == 0
    assert (await _feature(client, pid, 101))["location"] == "backlog"


@pytest.mark.asyncio
async def test_file_without_the_column_places_nothing(client, pid):
    await _make_pi(client, pid, "PI 08", PI8)
    await _import(
        client, pid, [_row(2, "feature", "Auth", user_id=101, iteration=PI8)], column=False,
    )
    assert (await _feature(client, pid, 101))["location"] == "backlog"


@pytest.mark.asyncio
async def test_dry_run_reports_placement_and_writes_nothing(client, pid):
    pi = await _make_pi(client, pid, "PI 08", PI8)
    data = await _import(
        client, pid, [_row(2, "feature", "Auth", user_id=101, iteration=PI8)], dry_run=True,
    )
    placed = [c for c in data["plan"] if c["action"] == "placed"]
    assert placed[0]["detail"] == "→ PI 08 · Needs Swimlane"
    assert await _lanes(client, pi) == {}
    assert (await client.get(f"/api/v1/projects/{pid}/features")).json() == []


# ── Features ──────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_needs_swimlane_is_reused_not_duplicated(client, pid):
    pi = await _make_pi(client, pid, "PI 08", PI8)
    await _import(client, pid, [_row(2, "feature", "Auth", user_id=101, iteration=PI8)])
    await _import(client, pid, [_row(2, "feature", "Pay", user_id=102, iteration=PI8)])
    lanes = await _lanes(client, pi)
    assert list(lanes) == ["Needs Swimlane"]
    assert (await _feature(client, pid, 102))["swimlane_id"] == lanes["Needs Swimlane"]


@pytest.mark.asyncio
async def test_renamed_needs_swimlane_is_no_longer_the_landing_spot(client, pid):
    pi = await _make_pi(client, pid, "PI 08", PI8)
    await _import(client, pid, [_row(2, "feature", "Auth", user_id=101, iteration=PI8)])
    lane_id = (await _lanes(client, pi))["Needs Swimlane"]
    await client.patch(f"/api/v1/swimlines/{lane_id}", json={"name": "Team A"})
    await _import(client, pid, [_row(2, "feature", "Pay", user_id=102, iteration=PI8)])
    lanes = await _lanes(client, pi)
    assert set(lanes) == {"Team A", "Needs Swimlane"}
    assert (await _feature(client, pid, 101))["swimlane_id"] == lanes["Team A"]
    assert (await _feature(client, pid, 102))["swimlane_id"] == lanes["Needs Swimlane"]


@pytest.mark.asyncio
async def test_feature_already_in_the_pi_keeps_its_swimlane(client, pid):
    pi = await _make_pi(client, pid, "PI 08", PI8)
    await _import(client, pid, [_row(2, "feature", "Auth", user_id=101)])
    lane = (await client.post(
        f"/api/v1/pis/{pi['system_id']}/swimlines", json={"name": "Team A"}
    )).json()
    feature = await _feature(client, pid, 101)
    await client.patch(f"/api/v1/features/{feature['system_id']}", json={
        "location": "pi", "swimlane_id": lane["system_id"], "pi_id": pi["system_id"],
    })
    data = await _import(client, pid, [_row(2, "feature", "Auth", user_id=101, iteration=PI8)])
    assert data["items_placed"] == 0
    assert (await _feature(client, pid, 101))["swimlane_id"] == lane["system_id"]


@pytest.mark.asyncio
async def test_cross_pi_move_uses_same_named_lane_and_drops_sprints(client, pid):
    pi8 = await _make_pi(client, pid, "PI 08", PI8)
    pi9 = await _make_pi(client, pid, "PI 09", PI9)
    for pi in (pi8, pi9):
        await client.post(f"/api/v1/pis/{pi['system_id']}/swimlines", json={"name": "Team A"})
    await _import(client, pid, [
        _row(2, "feature", "Auth", user_id=101),
        _row(3, "story", "Login", user_id=201, parent_id=101),
        _row(4, "story", "Reset", user_id=202, parent_id=101),
    ])
    feature = await _feature(client, pid, 101)
    await client.patch(f"/api/v1/features/{feature['system_id']}", json={
        "location": "pi", "swimlane_id": (await _lanes(client, pi8))["Team A"],
        "pi_id": pi8["system_id"],
    })
    for uid, sprint in ((201, 0), (202, 1)):
        pbi = await _pbi(client, pid, uid)
        await client.post(f"/api/v1/pbis/{pbi['system_id']}/place", json={"sprint_index": sprint})

    # ADO moved the feature and one story to PI 09; the other story is not in the file.
    data = await _import(client, pid, [
        _row(2, "feature", "Auth", user_id=101, iteration=PI9),
        _row(3, "story", "Login", user_id=201, parent_id=101, iteration=PI9 + "\\Sprint 3"),
    ])
    details = {c["user_id"]: c["detail"] for c in data["plan"] if c["action"] == "placed"}
    assert details[101] == "PI 08 → PI 09 · Team A; 2 stories leave their sprints"
    assert details[201] == "→ Sprint 3"

    feature = await _feature(client, pid, 101)
    assert feature["pi_id"] == pi9["system_id"]
    assert feature["swimlane_id"] == (await _lanes(client, pi9))["Team A"]
    assert await _sprint_of(client, await _pbi(client, pid, 201)) == 2
    assert await _sprint_of(client, await _pbi(client, pid, 202)) is None


@pytest.mark.asyncio
async def test_cross_pi_move_without_matching_lane_lands_in_needs_swimlane(client, pid):
    pi8 = await _make_pi(client, pid, "PI 08", PI8)
    pi9 = await _make_pi(client, pid, "PI 09", PI9)
    lane = (await client.post(
        f"/api/v1/pis/{pi8['system_id']}/swimlines", json={"name": "Team A"}
    )).json()
    await _import(client, pid, [_row(2, "feature", "Auth", user_id=101)])
    feature = await _feature(client, pid, 101)
    await client.patch(f"/api/v1/features/{feature['system_id']}", json={
        "location": "pi", "swimlane_id": lane["system_id"], "pi_id": pi8["system_id"],
    })
    await _import(client, pid, [_row(2, "feature", "Auth", user_id=101, iteration=PI9)])
    assert (await _feature(client, pid, 101))["swimlane_id"] == (
        await _lanes(client, pi9)
    )["Needs Swimlane"]


@pytest.mark.asyncio
async def test_closed_pi_is_neither_a_target_nor_left(client, pid):
    pi8 = await _make_pi(client, pid, "PI 08", PI8)
    await _make_pi(client, pid, "PI 09", PI9)
    await _import(client, pid, [
        _row(2, "feature", "Auth", user_id=101, iteration=PI8),
    ])
    await client.patch(f"/api/v1/pis/{pi8['system_id']}", json={"state": "closed"})

    data = await _import(client, pid, [
        _row(2, "feature", "Auth", user_id=101, iteration=PI9),
        _row(3, "feature", "Pay", user_id=102, iteration=PI8),
    ])
    skipped = {c["user_id"]: c["detail"] for c in data["plan"] if c["action"] == "skipped"}
    assert skipped == {101: "stays in PI 08, which is closed", 102: "PI 08 is closed"}
    assert (await _feature(client, pid, 101))["pi_id"] == pi8["system_id"]
    assert (await _feature(client, pid, 102))["location"] == "backlog"


@pytest.mark.asyncio
async def test_split_feature_is_not_moved(client, pid):
    pi8 = await _make_pi(client, pid, "PI 08", PI8)
    pi9 = await _make_pi(client, pid, "PI 09", PI9)
    pi10 = await _make_pi(client, pid, "PI 10", "Planner\\PI 10")
    await _import(client, pid, [
        _row(2, "feature", "Auth", user_id=101, iteration=PI8),
        _row(3, "story", "Login", user_id=201, parent_id=101),
        _row(4, "story", "Reset", user_id=202, parent_id=101),
    ])
    feature = await _feature(client, pid, 101)
    pbi = await _pbi(client, pid, 201)
    lane9 = (await client.post(
        f"/api/v1/pis/{pi9['system_id']}/swimlines", json={"name": "Team A"}
    )).json()
    resp = await client.post(f"/api/v1/features/{feature['system_id']}/split", json={
        "target_pi_id": pi9["system_id"], "target_swimline_id": lane9["system_id"],
        "pbi_ids": [pbi["system_id"]],
    })
    assert resp.status_code == 200, resp.text

    unchanged = await _import(client, pid, [_row(2, "feature", "Auth", user_id=101, iteration=PI9)])
    assert unchanged["items_placed"] == unchanged["placements_skipped"] == 0

    data = await _import(
        client, pid, [_row(2, "feature", "Auth", user_id=101, iteration="Planner\\PI 10")],
    )
    assert data["placements_skipped"] == 1
    assert (await _feature(client, pid, 101))["pi_id"] == pi8["system_id"]
    assert await _lanes(client, pi10) == {}


# ── Stories ───────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_story_never_moves_its_feature(client, pid):
    pi8 = await _make_pi(client, pid, "PI 08", PI8)
    await _make_pi(client, pid, "PI 09", PI9)
    data = await _import(client, pid, [
        _row(2, "feature", "Auth", user_id=101, iteration=PI8),
        _row(3, "story", "Login", user_id=201, parent_id=101, iteration=PI9 + "\\Sprint 1"),
        _row(4, "feature", "Pay", user_id=102),
        _row(5, "story", "Card", user_id=202, parent_id=102, iteration=PI8 + "\\Sprint 1"),
    ])
    skipped = {c["user_id"]: c["detail"] for c in data["plan"] if c["action"] == "skipped"}
    assert skipped == {
        201: "not placed in PI 09 — its feature is in PI 08",
        202: "not placed in PI 08 — its feature is in the backlog",
    }
    assert (await _feature(client, pid, 101))["pi_id"] == pi8["system_id"]
    assert (await _feature(client, pid, 102))["location"] == "backlog"
    assert (await _pbi(client, pid, 201))["group_id"] is None


@pytest.mark.asyncio
async def test_directly_placed_story_follows_its_sprint(client, pid):
    await _make_pi(client, pid, "PI 08", PI8)
    rows = [
        _row(2, "feature", "Auth", user_id=101, iteration=PI8),
        _row(3, "story", "Login", user_id=201, parent_id=101, iteration=PI8 + "\\Sprint 1"),
    ]
    await _import(client, pid, rows)
    group_before = (await _pbi(client, pid, 201))["group_id"]

    rows[1]["iteration"] = PI8 + "\\Sprint 4"
    data = await _import(client, pid, rows)
    assert [c["detail"] for c in data["plan"] if c["action"] == "placed"] == ["Sprint 1 → Sprint 4"]
    pbi = await _pbi(client, pid, 201)
    assert pbi["group_id"] == group_before
    assert await _sprint_of(client, pbi) == 3

    # Same file again: nothing to do.
    again = await _import(client, pid, rows)
    assert again["items_placed"] == 0


@pytest.mark.asyncio
async def test_pi_level_path_takes_a_direct_story_out_of_its_sprint(client, pid):
    await _make_pi(client, pid, "PI 08", PI8)
    rows = [
        _row(2, "feature", "Auth", user_id=101, iteration=PI8),
        _row(3, "story", "Login", user_id=201, parent_id=101, iteration=PI8 + "\\Sprint 2"),
    ]
    await _import(client, pid, rows)
    group_id = (await _pbi(client, pid, 201))["group_id"]

    rows[1]["iteration"] = PI8
    data = await _import(client, pid, rows)
    assert [c["detail"] for c in data["plan"] if c["action"] == "placed"] == ["out of Sprint 2"]
    assert (await _pbi(client, pid, 201))["group_id"] is None
    assert (await client.get(f"/api/v1/groups/{group_id}")).status_code == 404


@pytest.mark.asyncio
async def test_story_in_a_named_group_is_left_alone(client, pid):
    pi = await _make_pi(client, pid, "PI 08", PI8)
    await _import(client, pid, [
        _row(2, "feature", "Auth", user_id=101, iteration=PI8),
        _row(3, "story", "Login", user_id=201, parent_id=101),
    ])
    feature = await _feature(client, pid, 101)
    pbi = await _pbi(client, pid, 201)
    lane_id = (await _lanes(client, pi))["Needs Swimlane"]
    resp = await client.post(f"/api/v1/swimlines/{lane_id}/groups", json={
        "name": "Release 1", "feature_system_id": feature["system_id"],
        "pbi_ids": [pbi["system_id"]], "sprint_index": 0,
    })
    assert resp.status_code == 201, resp.text

    for path in (PI8 + "\\Sprint 3", PI8):
        data = await _import(client, pid, [
            _row(3, "story", "Login", user_id=201, parent_id=101, iteration=path),
        ])
        skipped = [c["detail"] for c in data["plan"] if c["action"] == "skipped"]
        assert skipped == ['stays in group "Release 1" (Sprint 1) — named groups are left alone']
        assert await _sprint_of(client, await _pbi(client, pid, 201)) == 0


@pytest.mark.asyncio
async def test_cross_pi_move_removes_named_groups_and_says_so(client, pid):
    # The one exception to "named groups are left alone" (ADR 0007): a sprint
    # index means nothing in another PI, so the feature's groups go with the move.
    pi8 = await _make_pi(client, pid, "PI 08", PI8)
    await _make_pi(client, pid, "PI 09", PI9)
    await _import(client, pid, [
        _row(2, "feature", "Auth", user_id=101, iteration=PI8),
        _row(3, "story", "Login", user_id=201, parent_id=101),
    ])
    feature = await _feature(client, pid, 101)
    pbi = await _pbi(client, pid, 201)
    lane_id = (await _lanes(client, pi8))["Needs Swimlane"]
    group = (await client.post(f"/api/v1/swimlines/{lane_id}/groups", json={
        "name": "Release 1", "feature_system_id": feature["system_id"],
        "pbi_ids": [pbi["system_id"]], "sprint_index": 0,
    })).json()

    data = await _import(client, pid, [_row(2, "feature", "Auth", user_id=101, iteration=PI9)])
    details = {c["user_id"]: c["detail"] for c in data["plan"] if c["action"] == "placed"}
    assert details[101] == (
        'PI 08 → PI 09 · Needs Swimlane; 1 story leaves its sprint; named group "Release 1" removed'
    )
    assert (await client.get(f"/api/v1/groups/{group['system_id']}")).status_code == 404


# ── Stories of a split feature ────────────────────────────────────────────────
#
# A split feature is one work item drawn as one part per PI (ADR 0004). A story's
# path picks the part in the PI it names, so carrying a story over in ADO carries it
# over on the board — but only between parts a planner already made.

async def _split_auth(client: AsyncClient, pid: str) -> dict[str, Any]:
    """Auth (101) in PI 08 with Login (201) in Sprint 1 and Reset (202) in Sprint 2,
    then split so Login continues in PI 09."""
    pi8 = await _make_pi(client, pid, "PI 08", PI8)
    pi9 = await _make_pi(client, pid, "PI 09", PI9)
    await _import(client, pid, [
        _row(2, "feature", "Auth", user_id=101, iteration=PI8),
        _row(3, "story", "Login", user_id=201, parent_id=101, iteration=PI8 + "\\Sprint 1"),
        _row(4, "story", "Reset", user_id=202, parent_id=101, iteration=PI8 + "\\Sprint 2"),
    ])
    root = await _feature(client, pid, 101)
    lane9 = (await client.post(
        f"/api/v1/pis/{pi9['system_id']}/swimlines", json={"name": "Team A"}
    )).json()
    resp = await client.post(f"/api/v1/features/{root['system_id']}/split", json={
        "target_pi_id": pi9["system_id"], "target_swimline_id": lane9["system_id"],
        "pbi_ids": [(await _pbi(client, pid, 201))["system_id"]],
    })
    assert resp.status_code == 200, resp.text
    return {"pi8": pi8, "pi9": pi9, "root": root, "part9": resp.json(), "lane9": lane9}


def _details(data: dict[str, Any], action: str) -> dict[int, str]:
    return {c["user_id"]: c["detail"] for c in data["plan"] if c["action"] == action}


@pytest.mark.asyncio
async def test_story_carried_over_in_ado_joins_the_part_in_that_pi(client, pid):
    split = await _split_auth(client, pid)
    reset_group = (await _pbi(client, pid, 202))["group_id"]

    data = await _import(client, pid, [
        _row(2, "feature", "Auth", user_id=101, iteration=PI8),
        _row(4, "story", "Reset", user_id=202, parent_id=101, iteration=PI9 + "\\Sprint 1"),
    ])
    assert _details(data, "placed") == {202: "PI 08 → PI 09 · Sprint 1"}
    assert data["stories_reparented"] == 0

    reset = await _pbi(client, pid, 202)
    assert reset["parent_feature_system_id"] == split["part9"]["system_id"]
    assert reset["swimlane_id"] == split["lane9"]["system_id"]
    assert await _sprint_of(client, reset) == 0
    assert (await client.get(f"/api/v1/groups/{reset_group}")).status_code == 404

    again = await _import(client, pid, [
        _row(4, "story", "Reset", user_id=202, parent_id=101, iteration=PI9 + "\\Sprint 1"),
    ])
    assert again["items_placed"] == again["placements_skipped"] == 0


@pytest.mark.asyncio
async def test_continued_story_goes_back_to_an_earlier_part(client, pid):
    split = await _split_auth(client, pid)
    data = await _import(client, pid, [
        _row(3, "story", "Login", user_id=201, parent_id=101, iteration=PI8 + "\\Sprint 3"),
    ])
    assert _details(data, "placed") == {201: "PI 09 → PI 08 · Sprint 3"}
    login = await _pbi(client, pid, 201)
    assert login["parent_feature_system_id"] == split["root"]["system_id"]
    assert await _sprint_of(client, login) == 2


@pytest.mark.asyncio
async def test_pi_level_path_moves_a_story_between_parts_without_a_sprint(client, pid):
    split = await _split_auth(client, pid)
    data = await _import(client, pid, [
        _row(4, "story", "Reset", user_id=202, parent_id=101, iteration=PI9),
    ])
    assert _details(data, "placed") == {202: "PI 08 → PI 09 · no sprint"}
    reset = await _pbi(client, pid, 202)
    assert reset["parent_feature_system_id"] == split["part9"]["system_id"]
    assert reset["group_id"] is None


@pytest.mark.asyncio
async def test_new_story_lands_in_the_part_its_path_names(client, pid):
    # A new story joins the newest part, PI 09; its path then puts it in PI 08.
    split = await _split_auth(client, pid)
    await _import(client, pid, [
        _row(5, "story", "Audit", user_id=203, parent_id=101, iteration=PI8 + "\\Sprint 4"),
    ])
    audit = await _pbi(client, pid, 203)
    assert audit["parent_feature_system_id"] == split["root"]["system_id"]
    assert await _sprint_of(client, audit) == 3


@pytest.mark.asyncio
async def test_story_is_not_placed_in_a_pi_the_feature_has_no_part_in(client, pid):
    await _split_auth(client, pid)
    await _make_pi(client, pid, "PI 10", "Planner\\PI 10")
    data = await _import(client, pid, [
        _row(4, "story", "Reset", user_id=202, parent_id=101, iteration="Planner\\PI 10\\Sprint 1"),
    ])
    assert _details(data, "skipped") == {
        202: "not placed in PI 10 — its feature is split across PI 08, PI 09",
    }
    assert await _sprint_of(client, await _pbi(client, pid, 202)) == 1


@pytest.mark.asyncio
async def test_story_in_a_named_group_stays_in_its_part(client, pid):
    split = await _split_auth(client, pid)
    reset = await _pbi(client, pid, 202)
    lane8 = (await _lanes(client, split["pi8"]))["Needs Swimlane"]
    await client.delete(f"/api/v1/groups/{reset['group_id']}")
    resp = await client.post(f"/api/v1/swimlines/{lane8}/groups", json={
        "name": "Release 1", "feature_system_id": split["root"]["system_id"],
        "pbi_ids": [reset["system_id"]], "sprint_index": 0,
    })
    assert resp.status_code == 201, resp.text

    data = await _import(client, pid, [
        _row(4, "story", "Reset", user_id=202, parent_id=101, iteration=PI9 + "\\Sprint 1"),
    ])
    assert _details(data, "skipped") == {
        202: 'stays in group "Release 1" (Sprint 1) — named groups are left alone',
    }
    assert (await _pbi(client, pid, 202))["parent_feature_system_id"] == split["root"]["system_id"]


@pytest.mark.asyncio
async def test_story_does_not_leave_a_closed_pi_for_another_part(client, pid):
    split = await _split_auth(client, pid)
    await client.patch(f"/api/v1/pis/{split['pi8']['system_id']}", json={"state": "closed"})
    data = await _import(client, pid, [
        _row(4, "story", "Reset", user_id=202, parent_id=101, iteration=PI9 + "\\Sprint 1"),
    ])
    assert _details(data, "skipped") == {202: "stays in PI 08, which is closed"}
    assert (await _pbi(client, pid, 202))["parent_feature_system_id"] == split["root"]["system_id"]


@pytest.mark.asyncio
async def test_story_is_not_placed_when_two_parts_share_the_pi(client, pid):
    split = await _split_auth(client, pid)
    await _import(client, pid, [
        _row(5, "story", "Audit", user_id=203, parent_id=101, iteration=PI8 + "\\Sprint 4"),
    ])
    lane_b = (await client.post(
        f"/api/v1/pis/{split['pi9']['system_id']}/swimlines", json={"name": "Team B"}
    )).json()
    resp = await client.post(f"/api/v1/features/{split['root']['system_id']}/split", json={
        "target_pi_id": split["pi9"]["system_id"], "target_swimline_id": lane_b["system_id"],
        "pbi_ids": [(await _pbi(client, pid, 203))["system_id"]],
    })
    assert resp.status_code == 200, resp.text

    data = await _import(client, pid, [
        _row(4, "story", "Reset", user_id=202, parent_id=101, iteration=PI9 + "\\Sprint 1"),
    ])
    assert _details(data, "skipped") == {
        202: "not placed in PI 09 — its feature has more than one part there",
    }


# ── Mapping ───────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_iteration_paths_are_unique_across_pis_and_sprints(client, pid):
    pi8 = await _make_pi(client, pid, "PI 08", PI8)
    pi9 = await _make_pi(client, pid, "PI 09", None)

    clash = await client.patch(
        f"/api/v1/pis/{pi9['system_id']}", json={"iteration_path": "planner/pi 08"}
    )
    assert clash.status_code == 409
    assert clash.json()["detail"]["error"] == "ITERATION_PATH_TAKEN"

    sprint9 = (await client.get(f"/api/v1/pis/{pi9['system_id']}/sprints")).json()[0]
    clash = await client.patch(
        f"/api/v1/sprints/{sprint9['system_id']}", json={"iteration_path": PI8 + "\\Sprint 2"}
    )
    assert clash.status_code == 409

    # Re-saving its own value, and clearing with a blank, are fine.
    same = await client.patch(f"/api/v1/pis/{pi8['system_id']}", json={"iteration_path": PI8})
    assert same.status_code == 200
    cleared = await client.patch(f"/api/v1/pis/{pi8['system_id']}", json={"iteration_path": "  "})
    assert cleared.json()["iteration_path"] is None


def _paths_url(pi: dict[str, Any]) -> str:
    return f"/api/v1/pis/{pi['system_id']}/iteration-paths"


@pytest.mark.asyncio
async def test_iteration_paths_move_and_swap_in_one_save(client, pid):
    pi = await _make_pi(client, pid, "PI 08", PI8)
    s1, s2 = (await client.get(f"/api/v1/pis/{pi['system_id']}/sprints")).json()[:2]

    # Sprint 1's path moves up to the PI, and sprints 1 and 2 swap — each of
    # which collides with an old value if saved one row at a time.
    resp = await client.put(_paths_url(pi), json={
        "iteration_path": PI8 + "\\Sprint 1",
        "sprints": [
            {"system_id": s1["system_id"], "iteration_path": PI8 + "\\Sprint 2"},
            {"system_id": s2["system_id"], "iteration_path": PI8},
        ],
    })
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["iteration_path"] == PI8 + "\\Sprint 1"
    assert [s["iteration_path"] for s in body["sprints"][:3]] == [
        PI8 + "\\Sprint 2", PI8, PI8 + "\\Sprint 3",
    ]


@pytest.mark.asyncio
async def test_iteration_paths_refuse_a_duplicate_within_one_save(client, pid):
    pi = await _make_pi(client, pid, "PI 08", None)
    s1, s2 = (await client.get(f"/api/v1/pis/{pi['system_id']}/sprints")).json()[:2]

    resp = await client.put(_paths_url(pi), json={
        "iteration_path": None,
        "sprints": [
            {"system_id": s1["system_id"], "iteration_path": "Planner\\X"},
            {"system_id": s2["system_id"], "iteration_path": "planner / x"},
        ],
    })
    assert resp.status_code == 409
    assert resp.json()["detail"]["error"] == "ITERATION_PATH_TAKEN"
    # Nothing was written.
    sprints = (await client.get(f"/api/v1/pis/{pi['system_id']}/sprints")).json()
    assert all(s["iteration_path"] is None for s in sprints)


@pytest.mark.asyncio
async def test_iteration_paths_refuse_another_pis_path(client, pid):
    await _make_pi(client, pid, "PI 08", PI8)
    pi9 = await _make_pi(client, pid, "PI 09", None)

    resp = await client.put(_paths_url(pi9), json={"iteration_path": PI8 + "\\Sprint 4"})
    assert resp.status_code == 409


@pytest.mark.asyncio
async def test_iteration_paths_refuse_a_sprint_of_another_pi(client, pid):
    pi8 = await _make_pi(client, pid, "PI 08", None)
    pi9 = await _make_pi(client, pid, "PI 09", None)
    foreign = (await client.get(f"/api/v1/pis/{pi9['system_id']}/sprints")).json()[0]

    resp = await client.put(_paths_url(pi8), json={
        "sprints": [{"system_id": foreign["system_id"], "iteration_path": "Planner\\Y"}],
    })
    assert resp.status_code == 422
    assert resp.json()["detail"]["error"] == "SPRINT_NOT_IN_PI"


@pytest.mark.asyncio
async def test_iteration_paths_refused_on_a_closed_pi(client, pid):
    pi = await _make_pi(client, pid, "PI 08", None)
    await client.patch(f"/api/v1/pis/{pi['system_id']}", json={"state": "closed"})

    resp = await client.put(_paths_url(pi), json={"iteration_path": PI9})
    assert resp.status_code == 403


@pytest.mark.asyncio
async def test_iteration_paths_survive_export_and_import(client, pid):
    await _make_pi(client, pid, "PI 08", PI8)
    exported = (await client.get(f"/api/v1/projects/{pid}/export")).content
    resp = await client.post(
        "/api/v1/projects/import", files={"file": ("p.json", exported, "application/json")},
    )
    assert resp.status_code in (200, 201), resp.text
    new_pid = resp.json()["system_id"]
    pis = (await client.get(f"/api/v1/projects/{new_pid}/pis")).json()
    assert pis[0]["iteration_path"] == PI8
    sprints = (await client.get(f"/api/v1/pis/{pis[0]['system_id']}/sprints")).json()
    assert sprints[0]["iteration_path"] == PI8 + "\\Sprint 1"
