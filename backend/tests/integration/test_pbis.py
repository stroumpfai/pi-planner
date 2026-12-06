from datetime import datetime, timezone

import pytest
from sqlalchemy import select

from app.models.group import Group
from app.models.pbi import PBI
from app.models.project_state import ProjectState


@pytest.fixture
async def project(client):
    return (await client.post("/api/v1/projects/", json={"name": "Test Project"})).json()


@pytest.fixture
async def feature(client, project):
    return (await client.post(
        f"/api/v1/projects/{project['system_id']}/features",
        json={"title": "Auth Feature"},
    )).json()


@pytest.fixture
async def pbi(client, project, feature):
    return (await client.post(
        f"/api/v1/projects/{project['system_id']}/pbis",
        json={"title": "Login UI", "parent_feature_system_id": feature["system_id"]},
    )).json()


# ── List ──────────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_list_pbis_empty(client, project, feature):
    resp = await client.get(f"/api/v1/projects/{project['system_id']}/pbis?feature_id={feature['system_id']}")
    assert resp.status_code == 200
    assert resp.json() == []


@pytest.mark.asyncio
async def test_list_pbis_for_feature(client, project, feature):
    pid, fid = project["system_id"], feature["system_id"]
    await client.post(f"/api/v1/projects/{pid}/pbis", json={"title": "P1", "parent_feature_system_id": fid})
    await client.post(f"/api/v1/projects/{pid}/pbis", json={"title": "P2", "parent_feature_system_id": fid})
    resp = await client.get(f"/api/v1/projects/{pid}/pbis?feature_id={fid}")
    assert len(resp.json()) == 2


@pytest.mark.asyncio
async def test_list_pbis_filters_by_feature(client, project):
    pid = project["system_id"]
    f1 = (await client.post(f"/api/v1/projects/{pid}/features", json={"title": "F1"})).json()
    f2 = (await client.post(f"/api/v1/projects/{pid}/features", json={"title": "F2"})).json()
    await client.post(f"/api/v1/projects/{pid}/pbis", json={"title": "P-F1", "parent_feature_system_id": f1["system_id"]})
    await client.post(f"/api/v1/projects/{pid}/pbis", json={"title": "P-F2", "parent_feature_system_id": f2["system_id"]})
    resp = await client.get(f"/api/v1/projects/{pid}/pbis?feature_id={f1['system_id']}")
    assert len(resp.json()) == 1
    assert resp.json()[0]["title"] == "P-F1"


# ── Create ────────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_create_pbi_minimal(client, project, feature):
    resp = await client.post(
        f"/api/v1/projects/{project['system_id']}/pbis",
        json={"title": "Login UI", "parent_feature_system_id": feature["system_id"]},
    )
    assert resp.status_code == 201
    data = resp.json()
    assert data["title"] == "Login UI"
    assert data["id"] is None
    assert data["location"] == "backlog"
    assert data["parent_feature_system_id"] == feature["system_id"]


@pytest.mark.asyncio
async def test_create_pbi_with_all_fields(client, project, feature):
    resp = await client.post(
        f"/api/v1/projects/{project['system_id']}/pbis",
        json={
            "title": "2FA",
            "description": "Two-factor auth",
            "effort": 3,
            "id": 102,
            "parent_feature_system_id": feature["system_id"],
        },
    )
    assert resp.status_code == 201
    data = resp.json()
    assert data["id"] == 102
    assert data["effort"] == 3


@pytest.mark.asyncio
async def test_create_pbi_parent_not_in_project(client, project):
    resp = await client.post(
        f"/api/v1/projects/{project['system_id']}/pbis",
        json={"title": "Orphan", "parent_feature_system_id": "does-not-exist"},
    )
    assert resp.status_code == 404


@pytest.mark.asyncio
async def test_create_pbi_duplicate_user_id(client, project, feature):
    pid, fid = project["system_id"], feature["system_id"]
    await client.post(f"/api/v1/projects/{pid}/pbis", json={"title": "P1", "id": 201, "parent_feature_system_id": fid})
    resp = await client.post(f"/api/v1/projects/{pid}/pbis", json={"title": "P2", "id": 201, "parent_feature_system_id": fid})
    assert resp.status_code == 409
    assert resp.json()["detail"]["error"] == "ID_ALREADY_EXISTS"


@pytest.mark.asyncio
async def test_pbi_id_conflicts_with_feature_id(client, project, feature):
    pid, fid = project["system_id"], feature["system_id"]
    await client.patch(f"/api/v1/features/{fid}", json={"id": 101})
    resp = await client.post(
        f"/api/v1/projects/{pid}/pbis",
        json={"title": "PBI same id", "id": 101, "parent_feature_system_id": fid},
    )
    assert resp.status_code == 409
    assert resp.json()["detail"]["error"] == "ID_ALREADY_EXISTS"


@pytest.mark.asyncio
async def test_create_pbi_null_id_allowed_multiple(client, project, feature):
    pid, fid = project["system_id"], feature["system_id"]
    r1 = await client.post(f"/api/v1/projects/{pid}/pbis", json={"title": "P1", "parent_feature_system_id": fid})
    r2 = await client.post(f"/api/v1/projects/{pid}/pbis", json={"title": "P2", "parent_feature_system_id": fid})
    assert r1.status_code == 201
    assert r2.status_code == 201


# ── Get ───────────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_get_pbi(client, pbi):
    resp = await client.get(f"/api/v1/pbis/{pbi['system_id']}")
    assert resp.status_code == 200
    assert resp.json()["system_id"] == pbi["system_id"]


@pytest.mark.asyncio
async def test_get_pbi_not_found(client):
    assert (await client.get("/api/v1/pbis/does-not-exist")).status_code == 404


# ── Update ────────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_update_pbi_title(client, pbi):
    resp = await client.patch(f"/api/v1/pbis/{pbi['system_id']}", json={"title": "Renamed"})
    assert resp.status_code == 200
    assert resp.json()["title"] == "Renamed"


@pytest.mark.asyncio
async def test_update_pbi_set_user_id(client, pbi):
    resp = await client.patch(f"/api/v1/pbis/{pbi['system_id']}", json={"id": 303})
    assert resp.status_code == 200
    assert resp.json()["id"] == 303


@pytest.mark.asyncio
async def test_update_pbi_clear_user_id(client, project, feature):
    pid, fid = project["system_id"], feature["system_id"]
    p = (await client.post(f"/api/v1/projects/{pid}/pbis",
        json={"title": "P", "id": 201, "parent_feature_system_id": fid})).json()
    resp = await client.patch(f"/api/v1/pbis/{p['system_id']}", json={"id": None})
    assert resp.status_code == 200
    assert resp.json()["id"] is None


@pytest.mark.asyncio
async def test_update_pbi_same_id_is_ok(client, project, feature):
    pid, fid = project["system_id"], feature["system_id"]
    p = (await client.post(f"/api/v1/projects/{pid}/pbis",
        json={"title": "P", "id": 201, "parent_feature_system_id": fid})).json()
    resp = await client.patch(f"/api/v1/pbis/{p['system_id']}", json={"id": 201, "title": "Renamed"})
    assert resp.status_code == 200


@pytest.mark.asyncio
async def test_update_pbi_duplicate_id(client, project, feature):
    pid, fid = project["system_id"], feature["system_id"]
    await client.post(f"/api/v1/projects/{pid}/pbis", json={"title": "P1", "id": 201, "parent_feature_system_id": fid})
    p2 = (await client.post(f"/api/v1/projects/{pid}/pbis", json={"title": "P2", "parent_feature_system_id": fid})).json()
    resp = await client.patch(f"/api/v1/pbis/{p2['system_id']}", json={"id": 201})
    assert resp.status_code == 409


async def _lane(client, project_id: str) -> str:
    """A swimlane to hang a hand-made group on: a group must name a real one."""
    pi = (await client.post(f"/api/v1/projects/{project_id}/pis", json={"name": "PI"})).json()["system_id"]
    return (await client.post(f"/api/v1/pis/{pi}/swimlines", json={"name": "Lane"})).json()["system_id"]


# ── Delete ────────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_delete_pbi(client, pbi):
    resp = await client.delete(f"/api/v1/pbis/{pbi['system_id']}")
    assert resp.status_code == 204
    assert (await client.get(f"/api/v1/pbis/{pbi['system_id']}")).status_code == 404


@pytest.mark.asyncio
async def test_delete_last_pbi_in_group_removes_group(client, db, project, feature):
    from app.models.pbi import PBI as PBIModel
    pid, fid = project["system_id"], feature["system_id"]

    # Create a PBI via API
    p = (await client.post(f"/api/v1/projects/{pid}/pbis",
        json={"title": "Only PBI", "parent_feature_system_id": fid})).json()
    pbi_id = p["system_id"]

    # Create a group and assign the PBI to it directly in DB
    group = Group(swimline_id=await _lane(client, pid), feature_system_id=fid, name="G1")
    db.add(group)
    await db.flush()
    pbi_row = await db.get(PBIModel, pbi_id)
    pbi_row.group_id = group.system_id
    await db.commit()

    group_id = group.system_id
    resp = await client.delete(f"/api/v1/pbis/{pbi_id}")
    assert resp.status_code == 204

    result = await db.execute(select(Group).where(Group.system_id == group_id))
    assert result.scalar_one_or_none() is None


@pytest.mark.asyncio
async def test_delete_pbi_non_last_in_group_keeps_group(client, db, project, feature):
    from app.models.pbi import PBI as PBIModel
    pid, fid = project["system_id"], feature["system_id"]

    p1 = (await client.post(f"/api/v1/projects/{pid}/pbis",
        json={"title": "PBI 1", "parent_feature_system_id": fid})).json()
    p2 = (await client.post(f"/api/v1/projects/{pid}/pbis",
        json={"title": "PBI 2", "parent_feature_system_id": fid})).json()

    group = Group(swimline_id=await _lane(client, pid), feature_system_id=fid, name="G2")
    db.add(group)
    await db.flush()
    for pbi_id in [p1["system_id"], p2["system_id"]]:
        row = await db.get(PBIModel, pbi_id)
        row.group_id = group.system_id
    await db.commit()

    group_id = group.system_id
    await client.delete(f"/api/v1/pbis/{p1['system_id']}")

    result = await db.execute(select(Group).where(Group.system_id == group_id))
    assert result.scalar_one_or_none() is not None


@pytest.mark.asyncio
async def test_deleting_an_implicit_groups_story_keeps_its_room_mate_placed(client, project, feature):
    """The group was made for the first story; a second one joined it. Deleting the
    first must leave the group, and the second story in its sprint (ADR 0022)."""
    pid, fid = project["system_id"], feature["system_id"]
    lane = await _lane(client, pid)
    await client.patch(f"/api/v1/features/{fid}", json={"swimlane_id": lane})
    first, second = [
        (await client.post(f"/api/v1/projects/{pid}/pbis", json={"title": t, "parent_feature_system_id": fid})).json()
        for t in ("First", "Second")
    ]
    group = (await client.post(f"/api/v1/pbis/{first['system_id']}/place", json={"sprint_index": 1})).json()["group"]
    await client.patch(f"/api/v1/pbis/{second['system_id']}", json={"group_id": group["system_id"]})

    assert (await client.delete(f"/api/v1/pbis/{first['system_id']}")).status_code == 204

    assert (await client.get(f"/api/v1/pbis/{second['system_id']}")).json()["group_id"] == group["system_id"]
    kept = (await client.get(f"/api/v1/groups/{group['system_id']}")).json()
    assert kept["story_system_id"] is None


# ── Patch: group_id change cleans up empty implicit group ─────────────────────

@pytest.mark.asyncio
async def test_patch_group_id_change_cleans_empty_implicit_group(client, db, project, feature):
    """Moving a PBI out of an implicit group removes that group if it becomes empty."""
    from app.models.pbi import PBI as PBIModel

    pid, fid = project["system_id"], feature["system_id"]
    p = (await client.post(f"/api/v1/projects/{pid}/pbis",
        json={"title": "Solo PBI", "parent_feature_system_id": fid})).json()
    pbi_id = p["system_id"]

    # Create an implicit group and assign the PBI to it directly in DB
    group = Group(swimline_id=await _lane(client, pid), feature_system_id=fid, name="Implicit G", is_implicit=True)
    db.add(group)
    await db.flush()
    pbi_row = await db.get(PBIModel, pbi_id)
    pbi_row.group_id = group.system_id
    await db.commit()
    group_id = group.system_id

    # Clear the group_id via PATCH
    resp = await client.patch(f"/api/v1/pbis/{pbi_id}", json={"group_id": None})
    assert resp.status_code == 200
    assert resp.json()["group_id"] is None

    # Implicit group should be deleted because it's now empty
    result = await db.execute(select(Group).where(Group.system_id == group_id))
    assert result.scalar_one_or_none() is None


@pytest.mark.asyncio
async def test_patch_group_id_change_keeps_non_implicit_group(client, db, project, feature):
    """Moving a PBI out of an explicit group does NOT delete the group."""
    from app.models.pbi import PBI as PBIModel

    pid, fid = project["system_id"], feature["system_id"]
    p = (await client.post(f"/api/v1/projects/{pid}/pbis",
        json={"title": "Solo PBI", "parent_feature_system_id": fid})).json()
    pbi_id = p["system_id"]

    # Create an explicit (non-implicit) group
    group = Group(swimline_id=await _lane(client, pid), feature_system_id=fid, name="Explicit G", is_implicit=False)
    db.add(group)
    await db.flush()
    pbi_row = await db.get(PBIModel, pbi_id)
    pbi_row.group_id = group.system_id
    await db.commit()
    group_id = group.system_id

    # Clear the group_id via PATCH
    resp = await client.patch(f"/api/v1/pbis/{pbi_id}", json={"group_id": None})
    assert resp.status_code == 200

    # Explicit group should still exist
    result = await db.execute(select(Group).where(Group.system_id == group_id))
    assert result.scalar_one_or_none() is not None


# ── Place in sprint ────────────────────────────────────────────────────────────

@pytest.fixture
async def placed_pi(client, project):
    return (await client.post(
        f"/api/v1/projects/{project['system_id']}/pis",
        json={"name": "Q1"},
    )).json()


@pytest.fixture
async def placed_swimline(client, placed_pi):
    return (await client.post(
        f"/api/v1/pis/{placed_pi['system_id']}/swimlines",
        json={"name": "Team A"},
    )).json()


@pytest.fixture
async def placed_feature(client, project, placed_swimline):
    f = (await client.post(
        f"/api/v1/projects/{project['system_id']}/features",
        json={"title": "Place Feature"},
    )).json()
    await client.patch(f"/api/v1/features/{f['system_id']}", json={"swimlane_id": placed_swimline["system_id"]})
    return (await client.get(f"/api/v1/features/{f['system_id']}")).json()


@pytest.mark.asyncio
async def test_place_story_in_sprint(client, project, placed_feature):
    pid = project["system_id"]
    fid = placed_feature["system_id"]
    p = (await client.post(f"/api/v1/projects/{pid}/pbis",
        json={"title": "Place Me", "parent_feature_system_id": fid})).json()
    pbi_id = p["system_id"]

    resp = await client.post(f"/api/v1/pbis/{pbi_id}/place", json={"sprint_index": 1})
    assert resp.status_code == 200
    data = resp.json()
    assert data["story"]["group_id"] is not None
    assert data["group"]["sprint_index"] == 1
    assert data["group"]["is_implicit"] is True


@pytest.mark.asyncio
async def test_place_already_grouped_story_409(client, project, placed_feature):
    pid = project["system_id"]
    fid = placed_feature["system_id"]
    p = (await client.post(f"/api/v1/projects/{pid}/pbis",
        json={"title": "Place Me Twice", "parent_feature_system_id": fid})).json()
    pbi_id = p["system_id"]

    await client.post(f"/api/v1/pbis/{pbi_id}/place", json={"sprint_index": 0})
    resp = await client.post(f"/api/v1/pbis/{pbi_id}/place", json={"sprint_index": 1})
    assert resp.status_code == 409
    assert resp.json()["detail"]["error"] == "STORY_ALREADY_GROUPED"


@pytest.mark.asyncio
async def test_place_story_feature_not_in_pi(client, project, feature):
    """Placing a story whose parent is still in backlog returns 422."""
    pid, fid = project["system_id"], feature["system_id"]
    p = (await client.post(f"/api/v1/projects/{pid}/pbis",
        json={"title": "Backlog Story", "parent_feature_system_id": fid})).json()
    resp = await client.post(f"/api/v1/pbis/{p['system_id']}/place", json={"sprint_index": 0})
    assert resp.status_code == 422
    assert resp.json()["detail"]["error"] == "FEATURE_NOT_IN_PI"


@pytest.mark.asyncio
async def test_unplace_story_removes_implicit_group(client, project, placed_feature):
    pid = project["system_id"]
    fid = placed_feature["system_id"]
    p = (await client.post(f"/api/v1/projects/{pid}/pbis",
        json={"title": "To Unplace", "parent_feature_system_id": fid})).json()
    pbi_id = p["system_id"]

    place_resp = await client.post(f"/api/v1/pbis/{pbi_id}/place", json={"sprint_index": 2})
    group_id = place_resp.json()["group"]["system_id"]

    unplace_resp = await client.delete(f"/api/v1/pbis/{pbi_id}/place")
    assert unplace_resp.status_code == 204

    # Implicit group should be gone
    group_resp = await client.get(f"/api/v1/groups/{group_id}")
    assert group_resp.status_code == 404

    # PBI should have no group_id
    pbi_resp = (await client.get(f"/api/v1/pbis/{pbi_id}")).json()
    assert pbi_resp["group_id"] is None


@pytest.mark.asyncio
async def test_update_pbi_all_fields(client, project, feature):
    pid, fid = project["system_id"], feature["system_id"]
    p = (await client.post(f"/api/v1/projects/{pid}/pbis",
        json={"title": "Original", "parent_feature_system_id": fid})).json()
    pbi_id = p["system_id"]

    resp = await client.patch(f"/api/v1/pbis/{pbi_id}", json={
        "title": "Updated",
        "description": "A description",
        "effort": 5,
        "item_type": "bug",
    })
    assert resp.status_code == 200
    data = resp.json()
    assert data["title"] == "Updated"
    assert data["description"] == "A description"
    assert data["effort"] == 5
    assert data["item_type"] == "bug"


# ── Effort validation ─────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_create_pbi_effort_zero(client, project, feature):
    """effort=0 is a valid value."""
    pid, fid = project["system_id"], feature["system_id"]
    resp = await client.post(
        f"/api/v1/projects/{pid}/pbis",
        json={"title": "Zero effort", "parent_feature_system_id": fid, "effort": 0},
    )
    assert resp.status_code == 201
    assert resp.json()["effort"] == 0


@pytest.mark.asyncio
async def test_create_pbi_effort_half(client, project, feature):
    """effort=0.5 is a valid value."""
    pid, fid = project["system_id"], feature["system_id"]
    resp = await client.post(
        f"/api/v1/projects/{pid}/pbis",
        json={"title": "Half point", "parent_feature_system_id": fid, "effort": 0.5},
    )
    assert resp.status_code == 201
    assert resp.json()["effort"] == pytest.approx(0.5)


@pytest.mark.asyncio
async def test_create_pbi_effort_invalid_value(client, project, feature):
    """effort=4 is not in the allowed set."""
    pid, fid = project["system_id"], feature["system_id"]
    resp = await client.post(
        f"/api/v1/projects/{pid}/pbis",
        json={"title": "Bad effort", "parent_feature_system_id": fid, "effort": 4},
    )
    assert resp.status_code == 422


@pytest.mark.asyncio
async def test_create_pbi_effort_negative_rejected(client, project, feature):
    """Negative effort is not in the allowed set."""
    pid, fid = project["system_id"], feature["system_id"]
    resp = await client.post(
        f"/api/v1/projects/{pid}/pbis",
        json={"title": "Neg effort", "parent_feature_system_id": fid, "effort": -1},
    )
    assert resp.status_code == 422


@pytest.mark.asyncio
async def test_update_pbi_effort_to_zero(client, project, feature):
    """Patching effort to 0 stores and returns 0 (not null)."""
    pid, fid = project["system_id"], feature["system_id"]
    p = (await client.post(
        f"/api/v1/projects/{pid}/pbis",
        json={"title": "Story", "parent_feature_system_id": fid, "effort": 3},
    )).json()
    resp = await client.patch(f"/api/v1/pbis/{p['system_id']}", json={"effort": 0})
    assert resp.status_code == 200
    assert resp.json()["effort"] == 0


# ── Completion date (team-achievement.md §4) ─────────────────────────────────

async def _state(db, pid: str, value: str, category: str | None, item_type: str = "story") -> str:
    """Categories are set on the row directly; writing them over the States API is WP-1A."""
    state = ProjectState(project_id=pid, item_type=item_type, value=value, category=category)
    db.add(state)
    await db.commit()
    return state.system_id


@pytest.fixture
async def states(db, project):
    pid = project["system_id"]
    return {
        "active": await _state(db, pid, "Active", "in_progress"),
        "triage": await _state(db, pid, "Triage", None),
        "done": await _state(db, pid, "Done", "done"),
        "closed": await _state(db, pid, "Closed", "done"),
    }


def _today() -> str:
    return datetime.now(timezone.utc).date().isoformat()


async def _patch(client, pbi_id: str, **body):
    return await client.patch(f"/api/v1/pbis/{pbi_id}", json=body)


@pytest.mark.asyncio
async def test_new_pbi_has_no_completion_date(client, pbi):
    assert pbi["completed_on"] is None
    assert (await client.get(f"/api/v1/pbis/{pbi['system_id']}")).json()["completed_on"] is None


@pytest.mark.asyncio
async def test_transition_into_done_stamps_today(client, pbi, states):
    await _patch(client, pbi["system_id"], state_id=states["active"])
    resp = await _patch(client, pbi["system_id"], state_id=states["done"])
    assert resp.status_code == 200
    assert resp.json()["completed_on"] == _today()
    assert (await client.get(f"/api/v1/pbis/{pbi['system_id']}")).json()["completed_on"] == _today()


@pytest.mark.asyncio
async def test_create_in_a_done_state_stamps_today(client, project, feature, states):
    resp = await client.post(f"/api/v1/projects/{project['system_id']}/pbis", json={
        "title": "Already finished",
        "parent_feature_system_id": feature["system_id"],
        "state_id": states["done"],
    })
    assert resp.status_code == 201
    assert resp.json()["completed_on"] == _today()


@pytest.mark.asyncio
@pytest.mark.parametrize("target", ["active", "triage", None])
async def test_transition_out_of_done_clears(client, pbi, states, target):
    await _patch(client, pbi["system_id"], state_id=states["done"])
    resp = await _patch(client, pbi["system_id"], state_id=states[target] if target else None)
    assert resp.status_code == 200
    assert resp.json()["completed_on"] is None


@pytest.mark.asyncio
async def test_switching_type_clears_the_state_and_the_date(client, pbi, states):
    await _patch(client, pbi["system_id"], state_id=states["done"])
    resp = await _patch(client, pbi["system_id"], item_type="bug")
    assert resp.json()["state_id"] is None
    assert resp.json()["completed_on"] is None


@pytest.mark.asyncio
async def test_re_entering_done_stamps_afresh(client, pbi, states):
    await _patch(client, pbi["system_id"], state_id=states["done"], completed_on="2026-01-15")
    await _patch(client, pbi["system_id"], state_id=states["active"])
    resp = await _patch(client, pbi["system_id"], state_id=states["done"])
    assert resp.json()["completed_on"] == _today()


@pytest.mark.asyncio
async def test_unrelated_edit_on_a_done_item_keeps_its_date(client, pbi, states):
    await _patch(client, pbi["system_id"], state_id=states["done"], completed_on="2026-01-15")
    resp = await _patch(client, pbi["system_id"], title="Renamed", effort=5)
    assert resp.json()["completed_on"] == "2026-01-15"
    # Re-saving the same State, or moving to another done State, is not an edge either.
    resp = await _patch(client, pbi["system_id"], state_id=states["done"])
    assert resp.json()["completed_on"] == "2026-01-15"
    resp = await _patch(client, pbi["system_id"], state_id=states["closed"])
    assert resp.json()["completed_on"] == "2026-01-15"


@pytest.mark.asyncio
async def test_done_but_undated_item_is_not_back_stamped(client, db, pbi, states):
    """§9.2: items already done when the feature shipped carry no date and gain none."""
    await _patch(client, pbi["system_id"], state_id=states["done"])
    row = await db.get(PBI, pbi["system_id"])
    row.completed_on = None
    await db.commit()
    resp = await _patch(client, pbi["system_id"], title="Touched", state_id=states["done"])
    assert resp.json()["completed_on"] is None


@pytest.mark.asyncio
async def test_completed_on_on_a_non_done_item_is_refused(client, pbi, states):
    await _patch(client, pbi["system_id"], state_id=states["active"])
    resp = await _patch(client, pbi["system_id"], completed_on="2026-01-15")
    assert resp.status_code == 422
    assert resp.json()["detail"]["error"] == "NOT_COMPLETED"


@pytest.mark.asyncio
async def test_completed_on_on_a_stateless_item_is_refused(client, pbi):
    resp = await _patch(client, pbi["system_id"], completed_on="2026-01-15")
    assert resp.status_code == 422
    assert resp.json()["detail"]["error"] == "NOT_COMPLETED"


@pytest.mark.asyncio
async def test_completed_on_with_a_move_out_of_done_is_refused(client, pbi, states):
    """The check is against the State *after* this request's change."""
    await _patch(client, pbi["system_id"], state_id=states["done"])
    resp = await _patch(
        client, pbi["system_id"], state_id=states["active"], completed_on="2026-01-15"
    )
    assert resp.status_code == 422
    assert resp.json()["detail"]["error"] == "NOT_COMPLETED"


@pytest.mark.asyncio
async def test_explicit_null_completed_on_is_refused(client, pbi, states):
    await _patch(client, pbi["system_id"], state_id=states["done"])
    resp = await _patch(client, pbi["system_id"], completed_on=None)
    assert resp.status_code == 422
    assert resp.json()["detail"]["error"] == "NOT_COMPLETED"


@pytest.mark.asyncio
async def test_manual_correction_on_a_done_item_is_stored(client, pbi, states):
    await _patch(client, pbi["system_id"], state_id=states["done"])
    resp = await _patch(client, pbi["system_id"], completed_on="2026-01-15")
    assert resp.status_code == 200
    assert resp.json()["completed_on"] == "2026-01-15"
    got = (await client.get(f"/api/v1/pbis/{pbi['system_id']}")).json()
    assert got["completed_on"] == "2026-01-15"


@pytest.mark.asyncio
async def test_moving_into_done_with_a_date_uses_that_date(client, pbi, states):
    await _patch(client, pbi["system_id"], state_id=states["active"])
    resp = await _patch(
        client, pbi["system_id"], state_id=states["done"], completed_on="2026-01-15"
    )
    assert resp.status_code == 200
    assert resp.json()["completed_on"] == "2026-01-15"


@pytest.mark.asyncio
async def test_list_pbis_carries_the_completion_date(client, project, pbi, states):
    await _patch(client, pbi["system_id"], state_id=states["done"], completed_on="2026-01-15")
    listed = (await client.get(f"/api/v1/projects/{project['system_id']}/pbis")).json()
    assert listed[0]["completed_on"] == "2026-01-15"
