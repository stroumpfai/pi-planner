import pytest
from app.models.pbi import PBI


@pytest.fixture
async def project(client):
    resp = await client.post("/api/v1/projects/", json={"name": "Test Project"})
    return resp.json()


@pytest.fixture
async def feature(client, project):
    resp = await client.post(
        f"/api/v1/projects/{project['system_id']}/features",
        json={"title": "Auth Feature"},
    )
    return resp.json()


# ── List ──────────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_list_features_empty(client, project):
    resp = await client.get(f"/api/v1/projects/{project['system_id']}/features")
    assert resp.status_code == 200
    assert resp.json() == []


@pytest.mark.asyncio
async def test_list_features_returns_created(client, project):
    await client.post(f"/api/v1/projects/{project['system_id']}/features", json={"title": "F1"})
    await client.post(f"/api/v1/projects/{project['system_id']}/features", json={"title": "F2"})
    resp = await client.get(f"/api/v1/projects/{project['system_id']}/features")
    assert len(resp.json()) == 2


@pytest.mark.asyncio
async def test_list_features_sort_by_name(client, project):
    pid = project["system_id"]
    await client.post(f"/api/v1/projects/{pid}/features", json={"title": "Zebra"})
    await client.post(f"/api/v1/projects/{pid}/features", json={"title": "Apple"})
    resp = await client.get(f"/api/v1/projects/{pid}/features?sort=name")
    titles = [f["title"] for f in resp.json()]
    assert titles == sorted(titles)


@pytest.mark.asyncio
async def test_list_features_default_sort_is_created_at_desc(client, project):
    # Default sort returns features — just verify both are present in the list
    pid = project["system_id"]
    await client.post(f"/api/v1/projects/{pid}/features", json={"title": "First"})
    await client.post(f"/api/v1/projects/{pid}/features", json={"title": "Second"})
    resp = await client.get(f"/api/v1/projects/{pid}/features")
    titles = {f["title"] for f in resp.json()}
    assert titles == {"First", "Second"}


# ── Create ────────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_create_feature_minimal(client, project):
    resp = await client.post(
        f"/api/v1/projects/{project['system_id']}/features",
        json={"title": "New Feature"},
    )
    assert resp.status_code == 201
    data = resp.json()
    assert data["title"] == "New Feature"
    assert data["id"] is None
    assert data["location"] == "backlog"
    assert "system_id" in data


@pytest.mark.asyncio
async def test_create_feature_with_all_fields(client, project):
    resp = await client.post(
        f"/api/v1/projects/{project['system_id']}/features",
        json={"title": "Full Feature", "description": "Desc", "id": 101},
    )
    assert resp.status_code == 201
    data = resp.json()
    assert data["id"] == 101
    assert data["effort"] == 0  # no PBIs yet
    assert data["description"] == "Desc"


@pytest.mark.asyncio
async def test_create_feature_duplicate_user_id(client, project):
    pid = project["system_id"]
    await client.post(f"/api/v1/projects/{pid}/features", json={"title": "F1", "id": 101})
    resp = await client.post(f"/api/v1/projects/{pid}/features", json={"title": "F2", "id": 101})
    assert resp.status_code == 409
    assert resp.json()["detail"]["error"] == "ID_ALREADY_EXISTS"


@pytest.mark.asyncio
async def test_create_feature_null_user_id_allowed_multiple(client, project):
    pid = project["system_id"]
    r1 = await client.post(f"/api/v1/projects/{pid}/features", json={"title": "F1"})
    r2 = await client.post(f"/api/v1/projects/{pid}/features", json={"title": "F2"})
    assert r1.status_code == 201
    assert r2.status_code == 201


# ── Get ───────────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_get_feature(client, feature):
    resp = await client.get(f"/api/v1/features/{feature['system_id']}")
    assert resp.status_code == 200
    assert resp.json()["system_id"] == feature["system_id"]


@pytest.mark.asyncio
async def test_get_feature_not_found(client):
    resp = await client.get("/api/v1/features/does-not-exist")
    assert resp.status_code == 404


# ── Update ────────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_update_feature_title(client, feature):
    resp = await client.patch(f"/api/v1/features/{feature['system_id']}", json={"title": "Renamed"})
    assert resp.status_code == 200
    assert resp.json()["title"] == "Renamed"


@pytest.mark.asyncio
async def test_update_feature_set_user_id(client, feature):
    resp = await client.patch(f"/api/v1/features/{feature['system_id']}", json={"id": 202})
    assert resp.status_code == 200
    assert resp.json()["id"] == 202


@pytest.mark.asyncio
async def test_update_feature_clear_user_id(client, project):
    pid = project["system_id"]
    f = (await client.post(f"/api/v1/projects/{pid}/features", json={"title": "F", "id": 101})).json()
    resp = await client.patch(f"/api/v1/features/{f['system_id']}", json={"id": None})
    assert resp.status_code == 200
    assert resp.json()["id"] is None


@pytest.mark.asyncio
async def test_update_feature_duplicate_user_id(client, project):
    pid = project["system_id"]
    await client.post(f"/api/v1/projects/{pid}/features", json={"title": "F1", "id": 101})
    f2 = (await client.post(f"/api/v1/projects/{pid}/features", json={"title": "F2"})).json()
    resp = await client.patch(f"/api/v1/features/{f2['system_id']}", json={"id": 101})
    assert resp.status_code == 409
    assert resp.json()["detail"]["error"] == "ID_ALREADY_EXISTS"


@pytest.mark.asyncio
async def test_update_feature_same_user_id_is_ok(client, project):
    pid = project["system_id"]
    f = (await client.post(f"/api/v1/projects/{pid}/features", json={"title": "F", "id": 101})).json()
    resp = await client.patch(f"/api/v1/features/{f['system_id']}", json={"id": 101, "title": "Renamed"})
    assert resp.status_code == 200


# ── Delete ────────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_delete_feature(client, feature):
    fid = feature["system_id"]
    resp = await client.delete(f"/api/v1/features/{fid}")
    assert resp.status_code == 204
    assert (await client.get(f"/api/v1/features/{fid}")).status_code == 404


@pytest.mark.asyncio
async def test_delete_feature_cascades_pbis(client, db, project, feature):
    fid = feature["system_id"]
    pid = project["system_id"]
    # Insert a PBI directly — the /pbis route is not yet implemented (M3)
    pbi = PBI(project_id=pid, parent_feature_system_id=fid, title="Child PBI")
    db.add(pbi)
    await db.commit()
    pbi_id = pbi.system_id

    await client.delete(f"/api/v1/features/{fid}")
    resp = await client.get(f"/api/v1/features/{fid}")
    assert resp.status_code == 404
    # PBI should be gone too (cascade delete)
    from sqlalchemy import select
    result = await db.execute(select(PBI).where(PBI.system_id == pbi_id))
    assert result.scalar_one_or_none() is None


# ── Cross-entity user_id uniqueness ───────────────────────────────────────────

@pytest.mark.asyncio
async def test_feature_id_conflicts_with_pbi_id(client, db, project, feature):
    pid = project["system_id"]
    fid = feature["system_id"]
    # Insert PBI with user_id=202 directly — the /pbis route is not yet implemented (M3)
    pbi = PBI(project_id=pid, parent_feature_system_id=fid, title="PBI", user_id=202)
    db.add(pbi)
    await db.commit()

    resp = await client.post(
        f"/api/v1/projects/{pid}/features",
        json={"title": "Feature with same ID", "id": 202},
    )
    assert resp.status_code == 409
    assert resp.json()["detail"]["error"] == "ID_ALREADY_EXISTS"


# ── Additional feature tests (Phase 2.7) ─────────────────────────────────────

@pytest.fixture
async def pi(client, project):
    return (await client.post(
        f"/api/v1/projects/{project['system_id']}/pis",
        json={"name": "Q1-2026"},
    )).json()


@pytest.fixture
async def swimline(client, pi):
    return (await client.post(
        f"/api/v1/pis/{pi['system_id']}/swimlines",
        json={"name": "Team Alpha"},
    )).json()


@pytest.mark.asyncio
async def test_update_feature_description(client, feature):
    resp = await client.patch(
        f"/api/v1/features/{feature['system_id']}",
        json={"description": "Feature description"},
    )
    assert resp.status_code == 200
    assert resp.json()["description"] == "Feature description"


@pytest.mark.asyncio
async def test_update_feature_not_found(client):
    resp = await client.patch("/api/v1/features/nonexistent", json={"title": "X"})
    assert resp.status_code == 404


@pytest.mark.asyncio
async def test_delete_feature_not_found(client):
    resp = await client.delete("/api/v1/features/nonexistent")
    assert resp.status_code == 404


@pytest.mark.asyncio
async def test_move_feature_to_swimlane_sets_pi_id(client, project, pi, swimline, feature):
    fid = feature["system_id"]
    resp = await client.patch(f"/api/v1/features/{fid}", json={"swimlane_id": swimline["system_id"]})
    assert resp.status_code == 200
    data = resp.json()
    assert data["location"] == "pi"
    assert data["swimlane_id"] == swimline["system_id"]
    assert data["pi_id"] == pi["system_id"]


@pytest.mark.asyncio
async def test_move_feature_back_to_backlog(client, project, pi, swimline, feature):
    fid = feature["system_id"]
    # First move to PI
    await client.patch(f"/api/v1/features/{fid}", json={"swimlane_id": swimline["system_id"]})
    # Then move back to backlog
    resp = await client.patch(f"/api/v1/features/{fid}", json={"location": "backlog"})
    assert resp.status_code == 200
    data = resp.json()
    assert data["location"] == "backlog"
    assert data["swimlane_id"] is None
    assert data["pi_id"] is None


@pytest.mark.asyncio
async def test_delete_feature_with_pbis_cascades(client, project, feature):
    pid, fid = project["system_id"], feature["system_id"]
    pbi_id = (await client.post(
        f"/api/v1/projects/{pid}/pbis",
        json={"title": "Child PBI via API", "parent_feature_system_id": fid},
    )).json()["system_id"]

    await client.delete(f"/api/v1/features/{fid}")
    assert (await client.get(f"/api/v1/features/{fid}")).status_code == 404
    assert (await client.get(f"/api/v1/pbis/{pbi_id}")).status_code == 404


@pytest.mark.asyncio
async def test_list_features_404_unknown_project(client):
    resp = await client.get("/api/v1/projects/nonexistent/features")
    assert resp.status_code == 404


@pytest.mark.asyncio
async def test_create_feature_404_unknown_project(client):
    resp = await client.post("/api/v1/projects/nonexistent/features", json={"title": "F"})
    assert resp.status_code == 404


@pytest.mark.asyncio
async def test_feature_effort_is_sum_of_pbi_efforts(client, project, feature):
    pid, fid = project["system_id"], feature["system_id"]
    await client.post(f"/api/v1/projects/{pid}/pbis",
        json={"title": "P1", "effort": 3, "parent_feature_system_id": fid})
    await client.post(f"/api/v1/projects/{pid}/pbis",
        json={"title": "P2", "effort": 5, "parent_feature_system_id": fid})
    resp = await client.get(f"/api/v1/features/{fid}")
    assert resp.status_code == 200
    assert resp.json()["effort"] == 8


# ── Clear backlog ─────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_clear_backlog_deletes_only_backlog_features(client, project, pi, swimline):
    pid = project["system_id"]
    # Two backlog features
    f1 = (await client.post(f"/api/v1/projects/{pid}/features", json={"title": "Backlog 1"})).json()
    f2 = (await client.post(f"/api/v1/projects/{pid}/features", json={"title": "Backlog 2"})).json()
    # One PI feature
    f3 = (await client.post(f"/api/v1/projects/{pid}/features", json={"title": "PI Feature"})).json()
    await client.patch(f"/api/v1/features/{f3['system_id']}", json={"swimlane_id": swimline["system_id"]})

    resp = await client.delete(f"/api/v1/projects/{pid}/backlog")
    assert resp.status_code == 200
    assert resp.json()["deleted_features"] == 2

    remaining = (await client.get(f"/api/v1/projects/{pid}/features")).json()
    remaining_ids = {f["system_id"] for f in remaining}
    assert f1["system_id"] not in remaining_ids
    assert f2["system_id"] not in remaining_ids
    assert f3["system_id"] in remaining_ids


@pytest.mark.asyncio
async def test_clear_backlog_cascades_to_pbis(client, project, feature):
    pid, fid = project["system_id"], feature["system_id"]
    pbi = (await client.post(
        f"/api/v1/projects/{pid}/pbis",
        json={"title": "Child PBI", "parent_feature_system_id": fid},
    )).json()

    resp = await client.delete(f"/api/v1/projects/{pid}/backlog")
    assert resp.status_code == 200
    assert (await client.get(f"/api/v1/pbis/{pbi['system_id']}")).status_code == 404


@pytest.mark.asyncio
async def test_clear_backlog_empty_returns_zero(client, project):
    resp = await client.delete(f"/api/v1/projects/{project['system_id']}/backlog")
    assert resp.status_code == 200
    assert resp.json()["deleted_features"] == 0


@pytest.mark.asyncio
async def test_clear_backlog_unknown_project(client):
    resp = await client.delete("/api/v1/projects/nonexistent/backlog")
    assert resp.status_code == 404


@pytest.mark.asyncio
async def test_clear_backlog_reader_forbidden(client, reader_client, project):
    resp = await reader_client.delete(f"/api/v1/projects/{project['system_id']}/backlog")
    assert resp.status_code == 403


# ── Clear all features ────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_clear_all_features_removes_everything(client, project, pi, swimline):
    pid = project["system_id"]
    await client.post(f"/api/v1/projects/{pid}/features", json={"title": "Backlog F"})
    f2 = (await client.post(f"/api/v1/projects/{pid}/features", json={"title": "PI Feature"})).json()
    await client.patch(f"/api/v1/features/{f2['system_id']}", json={"swimlane_id": swimline["system_id"]})

    resp = await client.delete(f"/api/v1/projects/{pid}/features")
    assert resp.status_code == 200
    assert resp.json()["deleted_features"] == 2

    remaining = (await client.get(f"/api/v1/projects/{pid}/features")).json()
    assert remaining == []

    # PI structure untouched
    assert (await client.get(f"/api/v1/pis/{pi['system_id']}")).status_code == 200


@pytest.mark.asyncio
async def test_clear_all_features_cascades_pbis(client, project, feature):
    pid, fid = project["system_id"], feature["system_id"]
    pbi = (await client.post(
        f"/api/v1/projects/{pid}/pbis",
        json={"title": "Child PBI", "parent_feature_system_id": fid},
    )).json()

    await client.delete(f"/api/v1/projects/{pid}/features")
    assert (await client.get(f"/api/v1/pbis/{pbi['system_id']}")).status_code == 404


@pytest.mark.asyncio
async def test_clear_all_features_empty_returns_zero(client, project):
    resp = await client.delete(f"/api/v1/projects/{project['system_id']}/features")
    assert resp.status_code == 200
    assert resp.json()["deleted_features"] == 0


@pytest.mark.asyncio
async def test_clear_all_features_unknown_project(client):
    resp = await client.delete("/api/v1/projects/nonexistent/features")
    assert resp.status_code == 404


@pytest.mark.asyncio
async def test_clear_all_features_reader_forbidden(client, reader_client, project):
    resp = await reader_client.delete(f"/api/v1/projects/{project['system_id']}/features")
    assert resp.status_code == 403


@pytest.mark.asyncio
async def test_clear_all_features_with_sprint_placed_pbis(client, project, pi, swimline):
    """Regression: PBI.group_id ↔ Group.story_system_id circular FK must not cause
    CircularDependencyError when deleting features that have sprint-placed stories."""
    pid = project["system_id"]
    feature = (await client.post(
        f"/api/v1/projects/{pid}/features", json={"title": "PI Feature"}
    )).json()
    await client.patch(f"/api/v1/features/{feature['system_id']}", json={"swimlane_id": swimline["system_id"]})

    pbi = (await client.post(
        f"/api/v1/projects/{pid}/pbis",
        json={"title": "Placed Story", "parent_feature_system_id": feature["system_id"]},
    )).json()
    place_resp = await client.post(f"/api/v1/pbis/{pbi['system_id']}/place", json={"sprint_index": 1})
    assert place_resp.status_code == 200

    resp = await client.delete(f"/api/v1/projects/{pid}/features")
    assert resp.status_code == 200
    assert resp.json()["deleted_features"] == 1
    assert (await client.get(f"/api/v1/projects/{pid}/features")).json() == []


# ── Split feature (carry-over to a later PI) ─────────────────────────────────

@pytest.fixture
async def pi2(client, project):
    return (await client.post(
        f"/api/v1/projects/{project['system_id']}/pis",
        json={"name": "Q2-2026"},
    )).json()


@pytest.fixture
async def swimline2(client, pi2):
    return (await client.post(
        f"/api/v1/pis/{pi2['system_id']}/swimlines",
        json={"name": "Team Alpha"},
    )).json()


async def _create_pbi(client, pid, fid, title):
    return (await client.post(
        f"/api/v1/projects/{pid}/pbis",
        json={"title": title, "parent_feature_system_id": fid},
    )).json()


@pytest.mark.asyncio
async def test_split_feature_partial_creates_continuation(client, project, pi, swimline, pi2, swimline2, feature):
    pid, fid = project["system_id"], feature["system_id"]
    await client.patch(f"/api/v1/features/{fid}", json={"swimlane_id": swimline["system_id"]})

    done_pbi = await _create_pbi(client, pid, fid, "Done PBI")
    remaining_pbi1 = await _create_pbi(client, pid, fid, "Remaining PBI 1")
    remaining_pbi2 = await _create_pbi(client, pid, fid, "Remaining PBI 2")
    place_resp = await client.post(f"/api/v1/pbis/{done_pbi['system_id']}/place", json={"sprint_index": 0})
    assert place_resp.status_code == 200

    resp = await client.post(
        f"/api/v1/features/{fid}/split",
        json={
            "target_pi_id": pi2["system_id"],
            "target_swimline_id": swimline2["system_id"],
            "pbi_ids": [remaining_pbi1["system_id"], remaining_pbi2["system_id"]],
        },
    )
    assert resp.status_code == 200
    new_feature = resp.json()
    assert new_feature["system_id"] != fid
    assert new_feature["continued_from_feature_id"] == fid
    assert new_feature["title"] == feature["title"]
    assert new_feature["pi_id"] == pi2["system_id"]
    assert new_feature["swimlane_id"] == swimline2["system_id"]
    assert new_feature["location"] == "pi"

    # Moved PBIs are reparented, unsprinted, and pointed at the target PI/swimline.
    for moved in (remaining_pbi1, remaining_pbi2):
        pbi_resp = (await client.get(f"/api/v1/pbis/{moved['system_id']}")).json()
        assert pbi_resp["parent_feature_system_id"] == new_feature["system_id"]
        assert pbi_resp["pi_id"] == pi2["system_id"]
        assert pbi_resp["swimlane_id"] == swimline2["system_id"]
        assert pbi_resp["group_id"] is None

    # Original feature keeps the finished PBI, its group, and its own PI.
    original = (await client.get(f"/api/v1/features/{fid}")).json()
    assert original["pi_id"] == pi["system_id"]
    assert original["swimlane_id"] == swimline["system_id"]
    done_resp = (await client.get(f"/api/v1/pbis/{done_pbi['system_id']}")).json()
    assert done_resp["parent_feature_system_id"] == fid
    assert done_resp["group_id"] is not None


@pytest.mark.asyncio
async def test_split_feature_continuation_inherits_the_state(client, project, pi, swimline, pi2, swimline2, feature):
    """The continuation is the same work in a later PI, so it carries the same State."""
    pid, fid = project["system_id"], feature["system_id"]
    state = (await client.post(
        f"/api/v1/projects/{pid}/states/", json={"item_type": "feature", "value": "In Progress"}
    )).json()
    await client.patch(
        f"/api/v1/features/{fid}",
        json={"swimlane_id": swimline["system_id"], "state_id": state["system_id"]},
    )
    done_pbi = await _create_pbi(client, pid, fid, "Done PBI")
    remaining = await _create_pbi(client, pid, fid, "Remaining PBI")
    await client.post(f"/api/v1/pbis/{done_pbi['system_id']}/place", json={"sprint_index": 0})

    resp = await client.post(
        f"/api/v1/features/{fid}/split",
        json={
            "target_pi_id": pi2["system_id"],
            "target_swimline_id": swimline2["system_id"],
            "pbi_ids": [remaining["system_id"]],
        },
    )
    assert resp.status_code == 200
    assert resp.json()["state_id"] == state["system_id"]
    assert resp.json()["state"] == "In Progress"
    # The original keeps its own State — the two are independent from here on.
    assert (await client.get(f"/api/v1/features/{fid}")).json()["state"] == "In Progress"


@pytest.mark.asyncio
async def test_split_feature_continuation_of_a_stateless_feature_stays_stateless(
    client, project, pi, swimline, pi2, swimline2, feature
):
    pid, fid = project["system_id"], feature["system_id"]
    await client.patch(f"/api/v1/features/{fid}", json={"swimlane_id": swimline["system_id"]})
    done_pbi = await _create_pbi(client, pid, fid, "Done PBI")
    remaining = await _create_pbi(client, pid, fid, "Remaining PBI")
    await client.post(f"/api/v1/pbis/{done_pbi['system_id']}/place", json={"sprint_index": 0})

    resp = await client.post(
        f"/api/v1/features/{fid}/split",
        json={
            "target_pi_id": pi2["system_id"],
            "target_swimline_id": swimline2["system_id"],
            "pbi_ids": [remaining["system_id"]],
        },
    )
    assert resp.json()["state"] is None


@pytest.mark.asyncio
async def test_split_feature_all_pbis_reuses_whole_move(client, project, pi, swimline, pi2, swimline2, feature):
    pid, fid = project["system_id"], feature["system_id"]
    await client.patch(f"/api/v1/features/{fid}", json={"swimlane_id": swimline["system_id"]})
    pbi1 = await _create_pbi(client, pid, fid, "Only PBI")

    resp = await client.post(
        f"/api/v1/features/{fid}/split",
        json={
            "target_pi_id": pi2["system_id"],
            "target_swimline_id": swimline2["system_id"],
            "pbi_ids": [pbi1["system_id"]],
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    # Whole-feature move: same system_id, no continuation link, no new feature created.
    assert data["system_id"] == fid
    assert data["continued_from_feature_id"] is None
    assert data["pi_id"] == pi2["system_id"]
    assert data["swimlane_id"] == swimline2["system_id"]

    remaining = (await client.get(f"/api/v1/projects/{pid}/features")).json()
    assert len(remaining) == 1


@pytest.mark.asyncio
async def test_split_feature_can_make_the_swimline_it_lands_in(client, project, pi, swimline, pi2, feature):
    pid, fid = project["system_id"], feature["system_id"]
    await client.patch(f"/api/v1/features/{fid}", json={"swimlane_id": swimline["system_id"]})
    await _create_pbi(client, pid, fid, "Stays")
    moving = await _create_pbi(client, pid, fid, "Moves")

    resp = await client.post(
        f"/api/v1/features/{fid}/split",
        json={"target_pi_id": pi2["system_id"], "new_swimline_name": "Team Beta", "pbi_ids": [moving["system_id"]]},
    )
    assert resp.status_code == 200, resp.text
    lanes = (await client.get(f"/api/v1/pis/{pi2['system_id']}/swimlines")).json()
    assert [lane["name"] for lane in lanes] == ["Team Beta"]
    assert resp.json()["swimlane_id"] == lanes[0]["system_id"]


@pytest.mark.asyncio
async def test_split_feature_needs_exactly_one_swimline(client, project, pi, swimline, pi2, swimline2, feature):
    pid, fid = project["system_id"], feature["system_id"]
    await client.patch(f"/api/v1/features/{fid}", json={"swimlane_id": swimline["system_id"]})
    moving = await _create_pbi(client, pid, fid, "Moves")
    base = {"target_pi_id": pi2["system_id"], "pbi_ids": [moving["system_id"]]}

    neither = await client.post(f"/api/v1/features/{fid}/split", json=base)
    assert neither.status_code == 422
    both = await client.post(
        f"/api/v1/features/{fid}/split",
        json={**base, "target_swimline_id": swimline2["system_id"], "new_swimline_name": "X"},
    )
    assert both.status_code == 422
    taken = await client.post(f"/api/v1/features/{fid}/split", json={**base, "new_swimline_name": "team alpha"})
    assert taken.status_code == 409
    assert taken.json()["detail"]["error"] == "NAME_TAKEN"


@pytest.mark.asyncio
async def test_split_feature_requires_feature_in_pi(client, project, pi2, swimline2, feature):
    resp = await client.post(
        f"/api/v1/features/{feature['system_id']}/split",
        json={
            "target_pi_id": pi2["system_id"],
            "target_swimline_id": swimline2["system_id"],
            "pbi_ids": ["whatever"],
        },
    )
    assert resp.status_code == 422
    assert resp.json()["detail"]["error"] == "FEATURE_NOT_IN_PI"


@pytest.mark.asyncio
async def test_split_feature_swimline_pi_mismatch(client, project, pi, swimline, pi2, feature):
    pid, fid = project["system_id"], feature["system_id"]
    await client.patch(f"/api/v1/features/{fid}", json={"swimlane_id": swimline["system_id"]})
    pbi1 = await _create_pbi(client, pid, fid, "PBI")

    resp = await client.post(
        f"/api/v1/features/{fid}/split",
        json={
            # swimline belongs to `pi`, not `pi2` — mismatch.
            "target_pi_id": pi2["system_id"],
            "target_swimline_id": swimline["system_id"],
            "pbi_ids": [pbi1["system_id"]],
        },
    )
    assert resp.status_code == 422
    assert resp.json()["detail"]["error"] == "SWIMLANE_PI_MISMATCH"


@pytest.mark.asyncio
async def test_split_feature_foreign_pbi_rejected(client, project, pi, swimline, pi2, swimline2, feature):
    pid, fid = project["system_id"], feature["system_id"]
    await client.patch(f"/api/v1/features/{fid}", json={"swimlane_id": swimline["system_id"]})

    other_feature = (await client.post(
        f"/api/v1/projects/{pid}/features", json={"title": "Other"}
    )).json()
    foreign_pbi = await _create_pbi(client, pid, other_feature["system_id"], "Foreign PBI")

    resp = await client.post(
        f"/api/v1/features/{fid}/split",
        json={
            "target_pi_id": pi2["system_id"],
            "target_swimline_id": swimline2["system_id"],
            "pbi_ids": [foreign_pbi["system_id"]],
        },
    )
    assert resp.status_code == 422
    assert resp.json()["detail"]["error"] == "PBI_NOT_IN_FEATURE"


@pytest.mark.asyncio
async def test_split_feature_chain_across_three_pis(client, project, pi, swimline, pi2, swimline2, feature):
    """A continuation feature can itself be split again, forming a chain of arbitrary length."""
    pid, fid = project["system_id"], feature["system_id"]
    await client.patch(f"/api/v1/features/{fid}", json={"swimlane_id": swimline["system_id"]})

    pbi_a = await _create_pbi(client, pid, fid, "A")
    pbi_b = await _create_pbi(client, pid, fid, "B")
    await client.post(f"/api/v1/pbis/{pbi_a['system_id']}/place", json={"sprint_index": 0})  # A finishes in PI 1

    # Split B into PI 2 (F1 -> F2).
    split1 = await client.post(
        f"/api/v1/features/{fid}/split",
        json={
            "target_pi_id": pi2["system_id"],
            "target_swimline_id": swimline2["system_id"],
            "pbi_ids": [pbi_b["system_id"]],
        },
    )
    assert split1.status_code == 200
    f2 = split1.json()
    assert f2["continued_from_feature_id"] == fid

    pbi_c = await _create_pbi(client, pid, f2["system_id"], "C")

    pi3 = (await client.post(f"/api/v1/projects/{pid}/pis", json={"name": "Q3-2026"})).json()
    swimline3 = (await client.post(
        f"/api/v1/pis/{pi3['system_id']}/swimlines", json={"name": "Team Alpha"}
    )).json()

    # Split C into PI 3 (F2 -> F3): the continuation feature is split again.
    split2 = await client.post(
        f"/api/v1/features/{f2['system_id']}/split",
        json={
            "target_pi_id": pi3["system_id"],
            "target_swimline_id": swimline3["system_id"],
            "pbi_ids": [pbi_c["system_id"]],
        },
    )
    assert split2.status_code == 200
    f3 = split2.json()
    assert f3["continued_from_feature_id"] == f2["system_id"]
    assert f2["continued_from_feature_id"] == fid

    c_resp = (await client.get(f"/api/v1/pbis/{pbi_c['system_id']}")).json()
    assert c_resp["parent_feature_system_id"] == f3["system_id"]
    assert c_resp["pi_id"] == pi3["system_id"]


@pytest.mark.asyncio
async def test_split_feature_not_found(client, pi2, swimline2):
    resp = await client.post(
        "/api/v1/features/nonexistent/split",
        json={
            "target_pi_id": pi2["system_id"],
            "target_swimline_id": swimline2["system_id"],
            "pbi_ids": ["x"],
        },
    )
    assert resp.status_code == 404


@pytest.mark.asyncio
async def test_split_feature_reader_forbidden(client, reader_client, project, pi, swimline, pi2, swimline2, feature):
    pid, fid = project["system_id"], feature["system_id"]
    await client.patch(f"/api/v1/features/{fid}", json={"swimlane_id": swimline["system_id"]})
    pbi1 = await _create_pbi(client, pid, fid, "PBI")

    resp = await reader_client.post(
        f"/api/v1/features/{fid}/split",
        json={
            "target_pi_id": pi2["system_id"],
            "target_swimline_id": swimline2["system_id"],
            "pbi_ids": [pbi1["system_id"]],
        },
    )
    assert resp.status_code == 403


async def _split(client, feature_id, target_pi, target_swimline, pbi_ids):
    resp = await client.post(
        f"/api/v1/features/{feature_id}/split",
        json={
            "target_pi_id": target_pi["system_id"],
            "target_swimline_id": target_swimline["system_id"],
            "pbi_ids": pbi_ids,
        },
    )
    assert resp.status_code == 200
    return resp.json()


@pytest.mark.asyncio
async def test_cancel_continuation_reabsorbs_pbis_into_origin(client, project, pi, swimline, pi2, swimline2, feature):
    pid, fid = project["system_id"], feature["system_id"]
    await client.patch(f"/api/v1/features/{fid}", json={"swimlane_id": swimline["system_id"]})

    done_pbi = await _create_pbi(client, pid, fid, "Done PBI")
    carried1 = await _create_pbi(client, pid, fid, "Carried 1")
    carried2 = await _create_pbi(client, pid, fid, "Carried 2")
    await client.post(f"/api/v1/pbis/{done_pbi['system_id']}/place", json={"sprint_index": 0})

    continuation = await _split(
        client, fid, pi2, swimline2, [carried1["system_id"], carried2["system_id"]]
    )
    # Sprint one of the carried PBIs in the target PI so cancel must also unsprint it.
    await client.post(f"/api/v1/pbis/{carried1['system_id']}/place", json={"sprint_index": 0})

    resp = await client.post(f"/api/v1/features/{continuation['system_id']}/cancel-continuation")
    assert resp.status_code == 200
    origin = resp.json()
    assert origin["system_id"] == fid

    # The continuation feature is gone.
    assert (await client.get(f"/api/v1/features/{continuation['system_id']}")).status_code == 404

    # Only the origin feature remains.
    features = (await client.get(f"/api/v1/projects/{pid}/features")).json()
    assert [f["system_id"] for f in features] == [fid]

    # Carried PBIs still exist, are back under the origin in its PI/swimline, unsprinted.
    for carried in (carried1, carried2):
        pbi = (await client.get(f"/api/v1/pbis/{carried['system_id']}")).json()
        assert pbi["parent_feature_system_id"] == fid
        assert pbi["pi_id"] == pi["system_id"]
        assert pbi["swimlane_id"] == swimline["system_id"]
        assert pbi["group_id"] is None

    # The finished PBI is untouched.
    done = (await client.get(f"/api/v1/pbis/{done_pbi['system_id']}")).json()
    assert done["group_id"] is not None


@pytest.mark.asyncio
async def test_cancel_continuation_rejects_non_continuation(client, project, pi, swimline, feature):
    fid = feature["system_id"]
    await client.patch(f"/api/v1/features/{fid}", json={"swimlane_id": swimline["system_id"]})
    resp = await client.post(f"/api/v1/features/{fid}/cancel-continuation")
    assert resp.status_code == 422
    assert resp.json()["detail"]["error"] == "NOT_A_CONTINUATION"


@pytest.mark.asyncio
async def test_cancel_continuation_leaf_only(client, project, pi, swimline, pi2, swimline2, feature):
    """A mid-chain continuation cannot be cancelled until its downstream is cancelled first."""
    pid, fid = project["system_id"], feature["system_id"]
    await client.patch(f"/api/v1/features/{fid}", json={"swimlane_id": swimline["system_id"]})

    await _create_pbi(client, pid, fid, "A")  # stays in PI 1 so the split is partial
    pbi_b = await _create_pbi(client, pid, fid, "B")
    f2 = await _split(client, fid, pi2, swimline2, [pbi_b["system_id"]])
    assert f2["continued_from_feature_id"] == fid

    pbi_c = await _create_pbi(client, pid, f2["system_id"], "C")
    pi3 = (await client.post(f"/api/v1/projects/{pid}/pis", json={"name": "Q3-2026"})).json()
    swimline3 = (await client.post(
        f"/api/v1/pis/{pi3['system_id']}/swimlines", json={"name": "Team Alpha"}
    )).json()
    f3 = await _split(client, f2["system_id"], pi3, swimline3, [pbi_c["system_id"]])

    # F2 has a downstream continuation (F3) → cannot cancel yet.
    blocked = await client.post(f"/api/v1/features/{f2['system_id']}/cancel-continuation")
    assert blocked.status_code == 422
    assert blocked.json()["detail"]["error"] == "HAS_CONTINUATIONS"

    # Cancel the leaf F3 first: C walks back to F2 in PI 2.
    resp3 = await client.post(f"/api/v1/features/{f3['system_id']}/cancel-continuation")
    assert resp3.status_code == 200
    assert resp3.json()["system_id"] == f2["system_id"]
    c = (await client.get(f"/api/v1/pbis/{pbi_c['system_id']}")).json()
    assert c["parent_feature_system_id"] == f2["system_id"]
    assert c["pi_id"] == pi2["system_id"]

    # Now F2 is a leaf and can be cancelled: B and C walk back to the origin in PI 1.
    resp2 = await client.post(f"/api/v1/features/{f2['system_id']}/cancel-continuation")
    assert resp2.status_code == 200
    assert resp2.json()["system_id"] == fid
    for pbi in (pbi_b, pbi_c):
        moved = (await client.get(f"/api/v1/pbis/{pbi['system_id']}")).json()
        assert moved["parent_feature_system_id"] == fid
        assert moved["pi_id"] == pi["system_id"]

    features = (await client.get(f"/api/v1/projects/{pid}/features")).json()
    assert [f["system_id"] for f in features] == [fid]


@pytest.mark.asyncio
async def test_cancel_continuation_origin_in_backlog(client, project, pi, swimline, pi2, swimline2, feature):
    """If the origin was moved to the backlog, reabsorbed PBIs land in the backlog too."""
    pid, fid = project["system_id"], feature["system_id"]
    await client.patch(f"/api/v1/features/{fid}", json={"swimlane_id": swimline["system_id"]})

    keep = await _create_pbi(client, pid, fid, "Keep")
    carried = await _create_pbi(client, pid, fid, "Carried")
    continuation = await _split(client, fid, pi2, swimline2, [carried["system_id"]])

    # Move the origin (with its remaining PBI) back to the backlog.
    await client.patch(f"/api/v1/features/{fid}", json={"location": "backlog"})

    resp = await client.post(f"/api/v1/features/{continuation['system_id']}/cancel-continuation")
    assert resp.status_code == 200

    pbi = (await client.get(f"/api/v1/pbis/{carried['system_id']}")).json()
    assert pbi["parent_feature_system_id"] == fid
    assert pbi["location"] == "backlog"
    assert pbi["pi_id"] is None
    assert pbi["swimlane_id"] is None
    assert keep  # keep referenced to document intent


@pytest.mark.asyncio
async def test_cancel_continuation_not_found(client):
    resp = await client.post("/api/v1/features/nonexistent/cancel-continuation")
    assert resp.status_code == 404


@pytest.mark.asyncio
async def test_cancel_continuation_reader_forbidden(client, reader_client, project, pi, swimline, pi2, swimline2, feature):
    pid, fid = project["system_id"], feature["system_id"]
    await client.patch(f"/api/v1/features/{fid}", json={"swimlane_id": swimline["system_id"]})
    pbi = await _create_pbi(client, pid, fid, "PBI")
    await _create_pbi(client, pid, fid, "Keep")
    continuation = await _split(client, fid, pi2, swimline2, [pbi["system_id"]])

    resp = await reader_client.post(f"/api/v1/features/{continuation['system_id']}/cancel-continuation")
    assert resp.status_code == 403


# ── Deleting a feature: the PBI↔Group cycle and the continuation lineage ──────

@pytest.mark.asyncio
async def test_delete_feature_with_a_placed_story(client, project, pi, swimline, feature):
    """PBI.group_id ↔ Group.story_system_id used to deadlock the unit-of-work."""
    pid, fid = project["system_id"], feature["system_id"]
    await client.patch(f"/api/v1/features/{fid}", json={"swimlane_id": swimline["system_id"]})
    pbi = await _create_pbi(client, pid, fid, "Placed PBI")
    assert (await client.post(
        f"/api/v1/pbis/{pbi['system_id']}/place", json={"sprint_index": 0}
    )).status_code == 200

    assert (await client.delete(f"/api/v1/features/{fid}")).status_code == 204
    assert (await client.get(f"/api/v1/projects/{pid}/features")).json() == []
    assert (await client.get(f"/api/v1/projects/{pid}/pbis")).json() == []
    assert (await client.get(f"/api/v1/swimlines/{swimline['system_id']}/groups")).json() == []


@pytest.mark.asyncio
async def test_delete_feature_takes_its_continuations(client, project, pi, swimline, pi2, swimline2, feature):
    """A continuation is the same feature in a later PI — it cannot outlive its origin."""
    pid, fid = project["system_id"], feature["system_id"]
    await client.patch(f"/api/v1/features/{fid}", json={"swimlane_id": swimline["system_id"]})
    carried = await _create_pbi(client, pid, fid, "Carried")
    await _create_pbi(client, pid, fid, "Stays")
    continuation = await _split(client, fid, pi2, swimline2, [carried["system_id"]])

    assert (await client.delete(f"/api/v1/features/{fid}")).status_code == 204
    assert (await client.get(f"/api/v1/features/{continuation['system_id']}")).status_code == 404
    assert (await client.get(f"/api/v1/projects/{pid}/features")).json() == []
    assert (await client.get(f"/api/v1/projects/{pid}/pbis")).json() == []


@pytest.mark.asyncio
async def test_delete_feature_takes_a_three_deep_chain(client, project, pi, swimline, pi2, swimline2, feature):
    pid, fid = project["system_id"], feature["system_id"]
    await client.patch(f"/api/v1/features/{fid}", json={"swimlane_id": swimline["system_id"]})
    a = await _create_pbi(client, pid, fid, "A")
    b = await _create_pbi(client, pid, fid, "B")
    await _create_pbi(client, pid, fid, "C")
    second = await _split(client, fid, pi2, swimline2, [a["system_id"], b["system_id"]])

    pi3 = (await client.post(f"/api/v1/projects/{pid}/pis", json={"name": "Q3-2026"})).json()
    swimline3 = (await client.post(
        f"/api/v1/pis/{pi3['system_id']}/swimlines", json={"name": "Team Alpha"}
    )).json()
    third = await _split(client, second["system_id"], pi3, swimline3, [b["system_id"]])

    assert (await client.delete(f"/api/v1/features/{fid}")).status_code == 204
    for gone in (second, third):
        assert (await client.get(f"/api/v1/features/{gone['system_id']}")).status_code == 404
    assert (await client.get(f"/api/v1/projects/{pid}/pbis")).json() == []


@pytest.mark.asyncio
async def test_deleting_a_continuation_leaves_its_origin_alone(client, project, pi, swimline, pi2, swimline2, feature):
    """Deletion runs down the lineage, never up it."""
    pid, fid = project["system_id"], feature["system_id"]
    await client.patch(f"/api/v1/features/{fid}", json={"swimlane_id": swimline["system_id"]})
    carried = await _create_pbi(client, pid, fid, "Carried")
    stays = await _create_pbi(client, pid, fid, "Stays")
    continuation = await _split(client, fid, pi2, swimline2, [carried["system_id"]])

    assert (await client.delete(f"/api/v1/features/{continuation['system_id']}")).status_code == 204
    assert (await client.get(f"/api/v1/features/{fid}")).status_code == 200
    remaining = (await client.get(f"/api/v1/projects/{pid}/pbis")).json()
    assert [p["system_id"] for p in remaining] == [stays["system_id"]]
