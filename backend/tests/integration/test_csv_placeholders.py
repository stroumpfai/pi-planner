"""The CSV import and the "Unassigned" placeholders it used to fill (ADR 0017).

The import no longer files stories under a placeholder. Projects still hold the
ones it made, so a story there leaves on the first file that names its parent,
whatever the re-parenting option says, and a placeholder left empty is deleted.
"""
from typing import Any
from uuid import uuid4

import pytest
from httpx import AsyncClient

from app.models.feature import Feature
from app.models.pbi import PBI

PI8 = "Planner\\PI 08"


def _url(pid: str, dry_run: bool = False) -> str:
    return f"/api/v1/projects/{pid}/import/csv" + ("?dry_run=true" if dry_run else "")


def _row(n: int, item_type: str, title: str, **kw: Any) -> dict[str, Any]:
    if item_type == "feature":
        kw.setdefault("parent_id", 900)
    return {"row_number": n, "item_type": item_type, "title": title, **kw}


async def _import(client: AsyncClient, pid: str, rows: list[dict[str, Any]], **body: Any) -> dict[str, Any]:
    resp = await client.post(_url(pid), json={"rows": rows, **body})
    assert resp.status_code == 200, resp.text
    return dict(resp.json())


async def _features(client: AsyncClient, pid: str) -> list[dict[str, Any]]:
    return list((await client.get(f"/api/v1/projects/{pid}/features")).json())


async def _pbi(client: AsyncClient, pid: str, user_id: int) -> dict[str, Any]:
    pbis = (await client.get(f"/api/v1/projects/{pid}/pbis")).json()
    return dict(next(p for p in pbis if p["id"] == user_id))


async def _placeholder(db: Any, pid: str, story_ids: list[int], **where: Any) -> str:
    """An "Unassigned" placeholder holding these stories, as the old import left it."""
    sysid = str(uuid4())
    db.add(Feature(
        system_id=sysid, project_id=pid, title="Unassigned", is_placeholder=True,
        location=where.get("location", "backlog"),
        pi_id=where.get("pi_id"), swimlane_id=where.get("swimlane_id"),
    ))
    for user_id in story_ids:
        db.add(PBI(
            project_id=pid, parent_feature_system_id=sysid, user_id=user_id,
            title=f"Story {user_id}", item_type="story",
            location=where.get("location", "backlog"),
            pi_id=where.get("pi_id"), swimlane_id=where.get("swimlane_id"),
        ))
    await db.commit()
    return sysid


@pytest.fixture
async def pid(client: AsyncClient) -> str:
    project = (await client.post("/api/v1/projects/", json={"name": "Placeholders"})).json()
    return str(project["system_id"])


@pytest.mark.asyncio
async def test_the_api_flags_a_placeholder(client, db, pid):
    await _placeholder(db, pid, [201])
    [feature] = await _features(client, pid)
    assert feature["is_placeholder"] is True


@pytest.mark.asyncio
async def test_a_story_leaves_its_placeholder_without_being_asked(client, db, pid):
    await _placeholder(db, pid, [201])
    result = await _import(client, pid, [
        _row(2, "feature", "Auth", user_id=101),
        _row(3, "story", "Login", user_id=201, parent_id=101),
    ])  # apply_reparenting left off

    assert result["placeholder_moves"] == 1
    assert result["stories_reparented"] == 0
    assert result["placeholders_deleted"] == 1
    [auth] = await _features(client, pid)
    assert auth["title"] == "Auth"
    assert (await _pbi(client, pid, 201))["parent_feature_system_id"] == auth["system_id"]


@pytest.mark.asyncio
async def test_a_placeholder_still_holding_stories_stays(client, db, pid):
    sysid = await _placeholder(db, pid, [201, 202])
    result = await _import(client, pid, [
        _row(2, "feature", "Auth", user_id=101),
        _row(3, "story", "Login", user_id=201, parent_id=101),
        _row(4, "story", "Still no parent", user_id=202, parent_id=None),
    ])

    assert result["placeholder_moves"] == 1
    assert result["placeholders_deleted"] == 0
    [entry] = result["needs_parent"]
    assert (entry["user_id"], entry["reason"], entry["current_feature"]) == (202, "no_parent", "Unassigned")
    placeholder = next(f for f in await _features(client, pid) if f["system_id"] == sysid)
    assert placeholder["is_placeholder"] is True
    assert (await _pbi(client, pid, 202))["title"] == "Story 202"  # not updated


@pytest.mark.asyncio
async def test_an_empty_placeholder_goes_on_any_import(client, db, pid):
    await _placeholder(db, pid, [])
    result = await _import(client, pid, [_row(2, "feature", "Auth", user_id=101)])
    assert result["placeholders_deleted"] == 1
    assert [f["title"] for f in await _features(client, pid)] == ["Auth"]


@pytest.mark.asyncio
async def test_a_split_placeholder_goes_part_by_part(client, db, pid):
    """A part with a later part still holding stories stays: deleting takes continuations."""
    root = await _placeholder(db, pid, [])
    later = await _placeholder(db, pid, [201])
    feature = await db.get(Feature, later)
    feature.continued_from_feature_id = root
    await db.commit()

    kept = await _import(client, pid, [_row(2, "feature", "Auth", user_id=101)])
    assert kept["placeholders_deleted"] == 0

    gone = await _import(client, pid, [_row(3, "story", "Login", user_id=201, parent_id=101)])
    assert gone["placeholder_moves"] == 1
    assert gone["placeholders_deleted"] == 2
    assert [f["title"] for f in await _features(client, pid)] == ["Auth"]


@pytest.mark.asyncio
async def test_a_move_out_of_a_sprint_says_so_and_the_iteration_puts_it_back(client, db, pid):
    pi = (await client.post(f"/api/v1/projects/{pid}/pis", json={"name": "PI 08"})).json()
    await client.patch(f"/api/v1/pis/{pi['system_id']}", json={"iteration_path": PI8})
    for sprint in (await client.get(f"/api/v1/pis/{pi['system_id']}/sprints")).json():
        await client.patch(
            f"/api/v1/sprints/{sprint['system_id']}",
            json={"iteration_path": f"{PI8}\\Sprint {sprint['sprint_index'] + 1}"},
        )
    lane = (await client.post(f"/api/v1/pis/{pi['system_id']}/swimlines", json={"name": "Team A"})).json()
    await _placeholder(db, pid, [201], location="pi", pi_id=pi["system_id"], swimlane_id=lane["system_id"])
    story = await _pbi(client, pid, 201)
    placed = await client.post(f"/api/v1/pbis/{story['system_id']}/place", json={"sprint_index": 0})
    assert placed.status_code == 200, placed.text

    rows = [
        _row(2, "feature", "Auth", user_id=101, iteration=PI8),
        _row(3, "story", "Login", user_id=201, parent_id=101, iteration=f"{PI8}\\Sprint 2"),
    ]
    body = {"rows": rows, "has_iteration_column": True, "apply_iterations": True}
    review = (await client.post(_url(pid, dry_run=True), json=body)).json()
    move = next(c for c in review["plan"] if c["action"] == "moved")
    assert move["detail"] == "Unassigned → Auth, out of its sprint"

    result = await _import(client, pid, rows, has_iteration_column=True, apply_iterations=True)
    assert result["placeholder_moves"] == 1
    story = await _pbi(client, pid, 201)
    group = (await client.get(f"/api/v1/groups/{story['group_id']}")).json()
    assert group["sprint_index"] == 1


@pytest.mark.asyncio
async def test_a_file_of_parentless_rows_changes_nothing(client, pid):
    rows = [
        _row(2, "feature", "Auth", user_id=101, parent_id=None),
        _row(3, "story", "Login", user_id=201, parent_id=101),
        _row(4, "bug", "Crash", user_id=202, parent_id=4711),
    ]
    review = (await client.post(_url(pid, dry_run=True), json={"rows": rows})).json()
    result = await _import(client, pid, rows)

    reasons = [(r["row"], r["reason"], r["parent_id"]) for r in result["needs_parent"]]
    assert reasons == [(2, "no_parent", None), (3, "parent_not_imported", 101), (4, "parent_not_found", 4711)]
    assert review["needs_parent"] == result["needs_parent"]
    assert (result["created_features"], result["created_stories"]) == (0, 0)
    assert await _features(client, pid) == []


@pytest.mark.asyncio
async def test_an_existing_feature_without_an_epic_waits_but_its_stories_import(client, pid):
    await _import(client, pid, [_row(2, "feature", "Auth", user_id=101)])
    result = await _import(client, pid, [
        _row(2, "feature", "Auth, renamed", user_id=101, parent_id=None),
        _row(3, "story", "Login", user_id=201, parent_id=101),
    ])

    assert [(r["user_id"], r["reason"]) for r in result["needs_parent"]] == [(101, "no_parent")]
    assert (result["updated_features"], result["created_stories"]) == (0, 1)
    [auth] = await _features(client, pid)
    assert auth["title"] == "Auth"
