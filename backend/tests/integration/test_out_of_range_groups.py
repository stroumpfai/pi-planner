"""Groups that land past a PI's last sprint become unscheduled, and are named (D7).

PIs can have different sprint counts (plan-sprint-cadence.md), so a group placed in
sprint 6 of one PI has nowhere to go in a five-sprint PI. Wherever groups land in
a PI they were not placed against — a feature moved, split or carried whole, a
project imported — such a group keeps its swimlane and stories, loses its sprint,
and the response lists it. A file whose PIs' sprints are not ``0 … n-1`` with
1 ≤ n ≤ 26 is refused before anything is written.
"""
import json

import pytest
from sqlalchemy import select

from app.models.project_snapshot import ProjectSnapshot
from app.models.sprint import Sprint


async def _pi_with(client, db, project_id: str, name: str, sprints: int) -> tuple[str, str]:
    """A PI with *sprints* sprints and one swimlane named "Lane"; returns (pi, swimlane)."""
    pi_id = (await client.post(f"/api/v1/projects/{project_id}/pis", json={"name": name})).json()["system_id"]
    for index in range(5, sprints):
        db.add(Sprint(pi_id=pi_id, sprint_index=index, available=0))
    await db.commit()
    sl_id = (await client.post(f"/api/v1/pis/{pi_id}/swimlines", json={"name": "Lane"})).json()["system_id"]
    return pi_id, sl_id


@pytest.fixture
async def board(client, db):
    """A feature in a 6-sprint PI with a group in sprint 6 and one in sprint 2,
    and a 5-sprint PI to move it to."""
    project_id = (await client.post("/api/v1/projects/", json={"name": "Cadence"})).json()["system_id"]
    long_pi, long_sl = await _pi_with(client, db, project_id, "Q1", 6)
    short_pi, short_sl = await _pi_with(client, db, project_id, "PI 2", 5)
    feature_id = (await client.post(
        f"/api/v1/projects/{project_id}/features", json={"title": "Billing"},
    )).json()["system_id"]
    await client.patch(f"/api/v1/features/{feature_id}", json={"swimlane_id": long_sl})
    stories = [
        (await client.post(
            f"/api/v1/projects/{project_id}/pbis",
            json={"title": title, "parent_feature_system_id": feature_id},
        )).json()["system_id"]
        for title in ("Late story", "Early story")
    ]
    late = (await client.post(
        f"/api/v1/swimlines/{long_sl}/groups",
        json={"name": "Late", "feature_system_id": feature_id, "sprint_index": 5, "pbi_ids": [stories[0]]},
    )).json()
    early = (await client.post(
        f"/api/v1/swimlines/{long_sl}/groups",
        json={"name": "Early", "feature_system_id": feature_id, "sprint_index": 1, "pbi_ids": [stories[1]]},
    )).json()
    return {
        "project_id": project_id, "feature_id": feature_id,
        "long_pi": long_pi, "short_pi": short_pi, "short_sl": short_sl,
        "late": late, "early": early, "stories": stories,
    }


async def _sprint_of(client, group_id: str) -> int | None:
    return (await client.get(f"/api/v1/groups/{group_id}")).json()["sprint_index"]


@pytest.mark.asyncio
async def test_moving_a_feature_to_a_shorter_pi_unschedules_the_groups_past_its_end(client, board):
    resp = await client.patch(
        f"/api/v1/features/{board['feature_id']}", json={"swimlane_id": board["short_sl"]},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["unscheduled_groups"] == [
        {"system_id": board["late"]["system_id"], "name": "Late", "sprint_number": 6},
    ]
    assert await _sprint_of(client, board["late"]["system_id"]) is None
    assert await _sprint_of(client, board["early"]["system_id"]) == 1
    late = (await client.get(f"/api/v1/groups/{board['late']['system_id']}")).json()
    assert late["swimline_id"] == board["short_sl"]


@pytest.mark.asyncio
async def test_a_move_where_everything_fits_names_nothing(client, board):
    await client.patch(f"/api/v1/groups/{board['late']['system_id']}", json={"sprint_index": 4})
    resp = await client.patch(
        f"/api/v1/features/{board['feature_id']}", json={"swimlane_id": board["short_sl"]},
    )
    assert resp.json()["unscheduled_groups"] == []
    assert await _sprint_of(client, board["late"]["system_id"]) == 4


@pytest.mark.asyncio
async def test_an_edit_that_moves_nothing_names_nothing(client, board):
    resp = await client.patch(f"/api/v1/features/{board['feature_id']}", json={"title": "Renamed"})
    assert resp.json()["unscheduled_groups"] == []
    assert await _sprint_of(client, board["late"]["system_id"]) == 5


@pytest.mark.asyncio
async def test_splitting_every_story_moves_the_feature_and_unschedules_the_same_way(client, board):
    story = (await client.post(
        f"/api/v1/projects/{board['project_id']}/pbis",
        json={"title": "S", "parent_feature_system_id": board["feature_id"]},
    )).json()
    resp = await client.post(
        f"/api/v1/features/{board['feature_id']}/split",
        json={"target_pi_id": board["short_pi"], "target_swimline_id": board["short_sl"],
              "pbi_ids": [*board["stories"], story["system_id"]]},
    )
    assert resp.status_code == 200, resp.text
    assert [g["name"] for g in resp.json()["unscheduled_groups"]] == ["Late"]


@pytest.mark.asyncio
async def test_carrying_a_feature_whole_unschedules_the_same_way(client, board):
    # An unplanned story and two named groups left empty (their stories taken
    # out): carrying every story moves the feature itself, groups included.
    for planned in board["stories"]:
        out = await client.patch(f"/api/v1/pbis/{planned}", json={"group_id": None})
        assert out.status_code == 200, out.text
    story = (await client.post(
        f"/api/v1/projects/{board['project_id']}/pbis",
        json={"title": "S", "parent_feature_system_id": board["feature_id"]},
    )).json()
    resp = await client.post(
        f"/api/v1/features/{board['feature_id']}/carry",
        json={"target_pi_id": board["short_pi"], "pbi_ids": [*board["stories"], story["system_id"]]},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["system_id"] == board["feature_id"]
    assert [g["name"] for g in resp.json()["unscheduled_groups"]] == ["Late"]
    assert await _sprint_of(client, board["late"]["system_id"]) is None


# ── Import and restore ────────────────────────────────────────────────────────

def _upload(payload: dict) -> tuple[str, tuple[str, bytes, str]]:
    return ("file", ("backup.json", json.dumps(payload).encode(), "application/json"))


async def _export(client, project_id: str) -> dict:
    return (await client.get(f"/api/v1/projects/{project_id}/export")).json()


def _pi_named(payload: dict, name: str) -> dict:
    return next(pi for pi in payload["project"]["pis"] if pi["name"] == name)


@pytest.mark.asyncio
async def test_import_keeps_a_six_sprint_pi_and_its_sixth_sprint_group(client, board):
    resp = await client.post("/api/v1/projects/import", files=[_upload(await _export(client, board["project_id"]))])
    assert resp.status_code == 201, resp.text
    assert resp.json()["unscheduled_groups"] == []


@pytest.mark.asyncio
async def test_import_unschedules_a_group_past_its_pis_last_sprint_and_names_it(client, board):
    payload = await _export(client, board["project_id"])
    q1 = _pi_named(payload, "Q1")
    q1["sprints"] = [s for s in q1["sprints"] if s["sprint_index"] < 5]  # Q1 now ends at sprint 5

    resp = await client.post("/api/v1/projects/import", files=[_upload(payload)])
    assert resp.status_code == 201, resp.text
    named = resp.json()["unscheduled_groups"]
    assert [(g["name"], g["sprint_number"]) for g in named] == [("Late", 6)]
    assert resp.json()["import_notes"] == [
        "Group 'Late' was in sprint 6, past its PI's last sprint, and was imported unscheduled."
    ]
    # Named under its new id, which is the imported group.
    assert named[0]["system_id"] != board["late"]["system_id"]
    assert await _sprint_of(client, named[0]["system_id"]) is None


@pytest.mark.asyncio
@pytest.mark.parametrize("indices", [[0, 1, 3], [0, 1, 1], [1, 2, 3], [], list(range(27))])
async def test_import_refuses_sprints_that_are_not_0_to_n_minus_1(client, board, indices):
    payload = await _export(client, board["project_id"])
    q1 = _pi_named(payload, "Q1")
    template = q1["sprints"][0]
    q1["sprints"] = [{**template, "system_id": f"s-{i}-{n}", "sprint_index": i} for n, i in enumerate(indices)]
    before = len((await client.get("/api/v1/projects/")).json())

    resp = await client.post("/api/v1/projects/import", files=[_upload(payload)])
    assert resp.status_code == 422, resp.text
    assert resp.json()["detail"]["error"] == "INVALID_SPRINTS"
    assert "'Q1'" in resp.json()["detail"]["message"]
    assert len((await client.get("/api/v1/projects/")).json()) == before


async def _tamper_snapshot(db, snapshot_id: str, change) -> None:
    snapshot = (await db.execute(
        select(ProjectSnapshot).where(ProjectSnapshot.system_id == snapshot_id)
    )).scalar_one()
    data = json.loads(json.dumps(snapshot.snapshot_data))
    change(data["project"])
    snapshot.snapshot_data = data  # reassigned, so the JSON column is written
    await db.commit()


@pytest.mark.asyncio
async def test_restore_refuses_bad_sprints_before_wiping_anything(client, db, board):
    pid = board["project_id"]
    snap = (await client.post(f"/api/v1/projects/{pid}/snapshots/", json={"name": "S"})).json()

    def gap(project: dict) -> None:
        q1 = next(pi for pi in project["pis"] if pi["name"] == "Q1")
        q1["sprints"] = [s for s in q1["sprints"] if s["sprint_index"] != 2]

    await _tamper_snapshot(db, snap["system_id"], gap)
    resp = await client.post(f"/api/v1/projects/{pid}/snapshots/{snap['system_id']}/restore")
    assert resp.status_code == 422, resp.text
    assert resp.json()["detail"]["error"] == "INVALID_SPRINTS"
    # Nothing was wiped: the board is as it was, and no safety snapshot was taken.
    assert await _sprint_of(client, board["late"]["system_id"]) == 5
    assert len((await client.get(f"/api/v1/projects/{pid}/snapshots/")).json()) == 1


@pytest.mark.asyncio
async def test_restore_unschedules_a_group_past_its_pis_last_sprint(client, db, board):
    pid = board["project_id"]
    snap = (await client.post(f"/api/v1/projects/{pid}/snapshots/", json={"name": "S"})).json()

    def shorten(project: dict) -> None:
        q1 = next(pi for pi in project["pis"] if pi["name"] == "Q1")
        q1["sprints"] = [s for s in q1["sprints"] if s["sprint_index"] < 5]

    await _tamper_snapshot(db, snap["system_id"], shorten)
    resp = await client.post(f"/api/v1/projects/{pid}/snapshots/{snap['system_id']}/restore")
    assert resp.status_code == 200, resp.text
    assert await _sprint_of(client, board["late"]["system_id"]) is None
    assert await _sprint_of(client, board["early"]["system_id"]) == 1
