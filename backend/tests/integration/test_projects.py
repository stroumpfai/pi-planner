import json

import pytest
from httpx import AsyncClient


@pytest.mark.asyncio
async def test_list_projects_empty(client):
    resp = await client.get("/api/v1/projects/")
    assert resp.status_code == 200
    assert resp.json() == []


@pytest.mark.asyncio
async def test_create_project(client):
    resp = await client.post("/api/v1/projects/", json={"name": "My Project"})
    assert resp.status_code == 201
    data = resp.json()
    assert data["name"] == "My Project"
    assert "system_id" in data
    assert data["description"] is None


@pytest.mark.asyncio
async def test_create_project_with_description(client):
    resp = await client.post("/api/v1/projects/", json={"name": "Proj", "description": "Desc"})
    assert resp.status_code == 201
    assert resp.json()["description"] == "Desc"


@pytest.mark.asyncio
async def test_create_project_duplicate_name(client):
    await client.post("/api/v1/projects/", json={"name": "Dup"})
    resp = await client.post("/api/v1/projects/", json={"name": "Dup"})
    assert resp.status_code == 409
    assert resp.json()["detail"]["error"] == "NAME_TAKEN"


@pytest.mark.asyncio
async def test_get_project(client):
    create = await client.post("/api/v1/projects/", json={"name": "Proj"})
    pid = create.json()["system_id"]
    resp = await client.get(f"/api/v1/projects/{pid}")
    assert resp.status_code == 200
    assert resp.json()["system_id"] == pid


@pytest.mark.asyncio
async def test_get_project_not_found(client):
    resp = await client.get("/api/v1/projects/does-not-exist")
    assert resp.status_code == 404


@pytest.mark.asyncio
async def test_update_project(client):
    create = await client.post("/api/v1/projects/", json={"name": "Old Name"})
    pid = create.json()["system_id"]
    resp = await client.patch(f"/api/v1/projects/{pid}", json={"name": "New Name"})
    assert resp.status_code == 200
    assert resp.json()["name"] == "New Name"


@pytest.mark.asyncio
async def test_update_project_duplicate_name(client):
    await client.post("/api/v1/projects/", json={"name": "A"})
    b = await client.post("/api/v1/projects/", json={"name": "B"})
    pid = b.json()["system_id"]
    resp = await client.patch(f"/api/v1/projects/{pid}", json={"name": "A"})
    assert resp.status_code == 409


@pytest.mark.asyncio
async def test_delete_project(client):
    create = await client.post("/api/v1/projects/", json={"name": "To Delete"})
    pid = create.json()["system_id"]
    resp = await client.delete(f"/api/v1/projects/{pid}")
    assert resp.status_code == 204
    assert (await client.get(f"/api/v1/projects/{pid}")).status_code == 404


@pytest.mark.asyncio
async def test_list_projects_ordered_by_modified(client):
    a = await client.post("/api/v1/projects/", json={"name": "Alpha"})
    b = await client.post("/api/v1/projects/", json={"name": "Beta"})
    # Update Alpha so its modified_at is newest
    await client.patch(f"/api/v1/projects/{a.json()['system_id']}", json={"name": "Alpha Updated"})
    resp = await client.get("/api/v1/projects/")
    names = [p["name"] for p in resp.json()]
    assert names[0] == "Alpha Updated"
    assert b.json()["name"] in names


@pytest.mark.asyncio
async def test_export_project(client):
    create = await client.post("/api/v1/projects/", json={"name": "Export Me"})
    pid = create.json()["system_id"]
    resp = await client.get(f"/api/v1/projects/{pid}/export")
    assert resp.status_code == 200
    data = resp.json()
    assert data["version"] == "1.0"
    assert "exported_at" in data
    assert data["project"]["name"] == "Export Me"
    assert data["project"]["system_id"] == pid
    assert "features" in data["project"]
    assert "pbis" in data["project"]
    assert "pis" in data["project"]
    assert "Content-Disposition" in resp.headers
    assert "Export_Me" in resp.headers["Content-Disposition"]


@pytest.mark.asyncio
async def test_export_no_sensitive_data(client):
    create = await client.post("/api/v1/projects/", json={"name": "Secure"})
    pid = create.json()["system_id"]
    resp = await client.get(f"/api/v1/projects/{pid}/export")
    text = resp.text
    assert "password" not in text.lower()
    assert "session" not in text.lower()


@pytest.mark.asyncio
async def test_export_includes_full_pi_structure(client):
    """Export contains PI, sprints, swimlines, groups, features and PBIs."""
    # Create project
    pid = (await client.post("/api/v1/projects/", json={"name": "Full Export"})).json()["system_id"]

    # Create feature in backlog (effort is computed from PBIs)
    fid = (await client.post(
        f"/api/v1/projects/{pid}/features",
        json={"title": "Auth"},
    )).json()["system_id"]

    # Create PBI
    pbi_id = (await client.post(
        f"/api/v1/projects/{pid}/pbis",
        json={"title": "Login", "effort": 3, "parent_feature_system_id": fid},
    )).json()["system_id"]

    # Create PI (auto-creates 5 sprints)
    pi_id = (await client.post(
        f"/api/v1/projects/{pid}/pis",
        json={"name": "Q1-2026"},
    )).json()["system_id"]

    # Create swimline and move feature into it
    sl_id = (await client.post(
        f"/api/v1/pis/{pi_id}/swimlines",
        json={"name": "Team A"},
    )).json()["system_id"]
    await client.patch(f"/api/v1/features/{fid}", json={"swimlane_id": sl_id})

    # Create group with PBI, assign to sprint 0
    g_id = (await client.post(
        f"/api/v1/swimlines/{sl_id}/groups",
        json={"name": "Login Group", "feature_system_id": fid,
              "pbi_ids": [pbi_id], "sprint_index": 0},
    )).json()["system_id"]

    # Export
    resp = await client.get(f"/api/v1/projects/{pid}/export")
    assert resp.status_code == 200
    data = resp.json()
    proj = data["project"]

    # Features
    assert len(proj["features"]) == 1
    assert proj["features"][0]["title"] == "Auth"
    assert proj["features"][0]["effort"] == 3  # sum of PBI efforts
    assert proj["features"][0]["location"] == "pi"

    # PBIs
    assert len(proj["pbis"]) == 1
    assert proj["pbis"][0]["title"] == "Login"
    assert proj["pbis"][0]["group_id"] == g_id

    # PI
    assert len(proj["pis"]) == 1
    pi_export = proj["pis"][0]
    assert pi_export["system_id"] == pi_id
    assert pi_export["name"] == "Q1-2026"

    # Sprints (5 auto-created)
    assert len(pi_export["sprints"]) == 5

    # Swimline and group
    assert len(pi_export["swimlines"]) == 1
    sl_export = pi_export["swimlines"][0]
    assert sl_export["name"] == "Team A"
    assert len(sl_export["groups"]) == 1
    assert sl_export["groups"][0]["name"] == "Login Group"
    assert sl_export["groups"][0]["sprint_index"] == 0


@pytest.mark.asyncio
async def test_export_404_unknown_project(client):
    resp = await client.get("/api/v1/projects/nonexistent/export")
    assert resp.status_code == 404


# ── Additional project tests (Phase 2.6) ──────────────────────────────────────

@pytest.mark.asyncio
async def test_update_project_description(client):
    create = await client.post("/api/v1/projects/", json={"name": "Desc Project"})
    pid = create.json()["system_id"]
    resp = await client.patch(f"/api/v1/projects/{pid}", json={"description": "A description"})
    assert resp.status_code == 200
    assert resp.json()["description"] == "A description"


@pytest.mark.asyncio
async def test_create_project_defaults_azure_url_null(client):
    resp = await client.post("/api/v1/projects/", json={"name": "No Azure"})
    assert resp.status_code == 201
    assert resp.json()["azure_devops_url"] is None


@pytest.mark.asyncio
async def test_create_project_with_azure_url(client):
    resp = await client.post(
        "/api/v1/projects/",
        json={"name": "Azure Proj", "azure_devops_url": "https://dev.azure.com/org/proj"},
    )
    assert resp.status_code == 201
    assert resp.json()["azure_devops_url"] == "https://dev.azure.com/org/proj"


@pytest.mark.asyncio
async def test_update_project_azure_url(client):
    pid = (await client.post("/api/v1/projects/", json={"name": "Set Azure"})).json()["system_id"]
    resp = await client.patch(
        f"/api/v1/projects/{pid}",
        json={"azure_devops_url": "https://myorg.visualstudio.com/proj"},
    )
    assert resp.status_code == 200
    assert resp.json()["azure_devops_url"] == "https://myorg.visualstudio.com/proj"


@pytest.mark.asyncio
async def test_update_project_azure_url_can_be_cleared(client):
    pid = (await client.post(
        "/api/v1/projects/",
        json={"name": "Clear Azure", "azure_devops_url": "https://dev.azure.com/org/proj"},
    )).json()["system_id"]
    resp = await client.patch(f"/api/v1/projects/{pid}", json={"azure_devops_url": ""})
    assert resp.status_code == 200
    assert resp.json()["azure_devops_url"] is None


@pytest.mark.asyncio
async def test_update_project_azure_url_untouched_when_omitted(client):
    pid = (await client.post(
        "/api/v1/projects/",
        json={"name": "Keep Azure", "azure_devops_url": "https://dev.azure.com/org/proj"},
    )).json()["system_id"]
    resp = await client.patch(f"/api/v1/projects/{pid}", json={"description": "changed"})
    assert resp.status_code == 200
    assert resp.json()["azure_devops_url"] == "https://dev.azure.com/org/proj"


@pytest.mark.asyncio
@pytest.mark.parametrize("bad_url", ["javascript:alert(1)", "data:text/html,x", "ftp://host/x", "notaurl"])
async def test_create_project_rejects_dangerous_url(client, bad_url):
    resp = await client.post(
        "/api/v1/projects/",
        json={"name": f"Bad {bad_url[:6]}", "azure_devops_url": bad_url},
    )
    assert resp.status_code == 422


@pytest.mark.asyncio
async def test_export_import_round_trips_azure_url(client):
    pid = (await client.post(
        "/api/v1/projects/",
        json={"name": "Round Trip Azure", "azure_devops_url": "https://dev.azure.com/org/proj"},
    )).json()["system_id"]
    export = (await client.get(f"/api/v1/projects/{pid}/export")).json()
    assert export["project"]["azure_devops_url"] == "https://dev.azure.com/org/proj"

    resp = await client.post("/api/v1/projects/import", files=[_upload(export)])
    assert resp.status_code == 201
    assert resp.json()["azure_devops_url"] == "https://dev.azure.com/org/proj"


# ── Work-item path template ──────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_create_project_defaults_template_null(client):
    resp = await client.post("/api/v1/projects/", json={"name": "No Template"})
    assert resp.status_code == 201
    assert resp.json()["work_item_path_template"] is None


@pytest.mark.asyncio
async def test_create_and_update_project_with_template(client):
    pid = (await client.post(
        "/api/v1/projects/",
        json={"name": "Tmpl Proj", "work_item_path_template": "_workitems/edit/{id}"},
    )).json()["system_id"]
    get = await client.get(f"/api/v1/projects/{pid}")
    assert get.json()["work_item_path_template"] == "_workitems/edit/{id}"

    resp = await client.patch(f"/api/v1/projects/{pid}", json={"work_item_path_template": "browse/{id}"})
    assert resp.status_code == 200
    assert resp.json()["work_item_path_template"] == "browse/{id}"


@pytest.mark.asyncio
async def test_update_project_template_can_be_cleared(client):
    pid = (await client.post(
        "/api/v1/projects/",
        json={"name": "Clear Tmpl", "work_item_path_template": "browse/{id}"},
    )).json()["system_id"]
    resp = await client.patch(f"/api/v1/projects/{pid}", json={"work_item_path_template": ""})
    assert resp.status_code == 200
    assert resp.json()["work_item_path_template"] is None


@pytest.mark.asyncio
async def test_update_project_template_untouched_when_omitted(client):
    pid = (await client.post(
        "/api/v1/projects/",
        json={"name": "Keep Tmpl", "work_item_path_template": "browse/{id}"},
    )).json()["system_id"]
    resp = await client.patch(f"/api/v1/projects/{pid}", json={"description": "changed"})
    assert resp.status_code == 200
    assert resp.json()["work_item_path_template"] == "browse/{id}"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "bad_template",
    ["_workitems/edit/123", "https://evil.test/{id}", "_workitems/edit/{id} x"],
)
async def test_create_project_rejects_invalid_template(client, bad_template):
    resp = await client.post(
        "/api/v1/projects/",
        json={"name": f"Bad {bad_template[:8]}", "work_item_path_template": bad_template},
    )
    assert resp.status_code == 422


@pytest.mark.asyncio
async def test_export_import_round_trips_template(client):
    pid = (await client.post(
        "/api/v1/projects/",
        json={"name": "Round Trip Tmpl", "work_item_path_template": "_workitems/edit/{id}"},
    )).json()["system_id"]
    export = (await client.get(f"/api/v1/projects/{pid}/export")).json()
    assert export["project"]["work_item_path_template"] == "_workitems/edit/{id}"

    resp = await client.post("/api/v1/projects/import", files=[_upload(export)])
    assert resp.status_code == 201
    assert resp.json()["work_item_path_template"] == "_workitems/edit/{id}"


@pytest.mark.asyncio
async def test_delete_project_not_found(client):
    resp = await client.delete("/api/v1/projects/nonexistent")
    assert resp.status_code == 404


@pytest.mark.asyncio
async def test_delete_project_with_nested_data(client):
    """Delete a project that has features, PBIs, PI, and swimlane — should cascade."""
    create = await client.post("/api/v1/projects/", json={"name": "Nested Project"})
    pid = create.json()["system_id"]

    # Create feature
    fid = (await client.post(f"/api/v1/projects/{pid}/features", json={"title": "F1"})).json()["system_id"]

    # Create PBI
    await client.post(
        f"/api/v1/projects/{pid}/pbis",
        json={"title": "PBI 1", "parent_feature_system_id": fid},
    )

    # Create PI (auto-creates sprints)
    pi_id = (await client.post(
        f"/api/v1/projects/{pid}/pis", json={"name": "Q1"}
    )).json()["system_id"]

    # Create swimline
    sl_id = (await client.post(
        f"/api/v1/pis/{pi_id}/swimlines", json={"name": "Team A"}
    )).json()["system_id"]

    # Move feature to swimline
    await client.patch(f"/api/v1/features/{fid}", json={"swimlane_id": sl_id})

    # Delete the project
    resp = await client.delete(f"/api/v1/projects/{pid}")
    assert resp.status_code == 204

    # Project should be gone
    assert (await client.get(f"/api/v1/projects/{pid}")).status_code == 404

    # Features, PI, swimline should be gone too
    assert (await client.get(f"/api/v1/features/{fid}")).status_code == 404
    assert (await client.get(f"/api/v1/pis/{pi_id}")).status_code == 404
    assert (await client.get(f"/api/v1/swimlines/{sl_id}")).status_code == 404


@pytest.mark.asyncio
async def test_delete_project_with_implicit_group(client):
    """Regression: deleting a project containing an implicit group (a directly-placed story)
    must not hit SQLAlchemy's CircularDependencyError from the Group.story_system_id <-> PBI.group_id
    cycle. See delete_project's explicit story-link nulling."""
    pid = (await client.post("/api/v1/projects/", json={"name": "Implicit Group Delete"})).json()["system_id"]

    # Feature -> PBI
    fid = (await client.post(
        f"/api/v1/projects/{pid}/features", json={"title": "F1"}
    )).json()["system_id"]
    pbi_id = (await client.post(
        f"/api/v1/projects/{pid}/pbis",
        json={"title": "Story", "parent_feature_system_id": fid},
    )).json()["system_id"]

    # Move feature into a PI + swimline so the story can be placed
    pi_id = (await client.post(f"/api/v1/projects/{pid}/pis", json={"name": "Q1"})).json()["system_id"]
    sl_id = (await client.post(f"/api/v1/pis/{pi_id}/swimlines", json={"name": "Team A"})).json()["system_id"]
    await client.patch(f"/api/v1/features/{fid}", json={"swimlane_id": sl_id})

    # Directly place the story -> creates an implicit group with the FK cycle
    place = await client.post(f"/api/v1/pbis/{pbi_id}/place", json={"sprint_index": 0})
    assert place.status_code == 200
    assert place.json()["group"]["is_implicit"] is True

    # Delete must succeed (previously raised 500 CircularDependencyError)
    resp = await client.delete(f"/api/v1/projects/{pid}")
    assert resp.status_code == 204
    assert (await client.get(f"/api/v1/projects/{pid}")).status_code == 404


@pytest.mark.asyncio
async def test_export_content_disposition_filename(client):
    """Content-Disposition header includes safe project name and date."""
    create = await client.post("/api/v1/projects/", json={"name": "My Project Name"})
    pid = create.json()["system_id"]
    resp = await client.get(f"/api/v1/projects/{pid}/export")
    assert resp.status_code == 200
    cd = resp.headers["Content-Disposition"]
    assert "attachment" in cd
    assert "My_Project_Name" in cd
    assert ".json" in cd


@pytest.mark.asyncio
async def test_export_project_structure_keys(client):
    """Export JSON has expected top-level keys."""
    create = await client.post("/api/v1/projects/", json={"name": "Keys Test"})
    pid = create.json()["system_id"]
    resp = await client.get(f"/api/v1/projects/{pid}/export")
    data = resp.json()
    assert "version" in data
    assert "exported_at" in data
    assert "project" in data
    project = data["project"]
    for key in ("system_id", "name", "features", "pbis", "pis"):
        assert key in project


# ── Import tests ──────────────────────────────────────────────────────────────

def _make_export_payload(name: str = "Import Test", **overrides) -> dict:
    """Minimal valid export payload."""
    return {
        "version": "1.0",
        "exported_at": "2026-01-01T00:00:00+00:00",
        "project": {
            "system_id": "old-proj-uuid",
            "name": name,
            "description": "A description",
            "effort_unit": "pts",
            "created_at": "2026-01-01T00:00:00+00:00",
            "modified_at": "2026-01-01T00:00:00+00:00",
            "features": [],
            "pbis": [],
            "pis": [],
            **overrides,
        },
    }


def _upload(payload: dict) -> tuple[str, tuple[str, bytes, str]]:
    return ("file", ("backup.json", json.dumps(payload).encode(), "application/json"))


@pytest.mark.asyncio
async def test_import_creates_new_project(client: AsyncClient):
    resp = await client.post(
        "/api/v1/projects/import",
        files=[_upload(_make_export_payload("Imported Project"))],
    )
    assert resp.status_code == 201
    data = resp.json()
    assert data["name"] == "Imported Project"
    assert "system_id" in data

    projects = (await client.get("/api/v1/projects/")).json()
    assert any(p["name"] == "Imported Project" for p in projects)


@pytest.mark.asyncio
async def test_import_preserves_scalar_fields(client: AsyncClient):
    payload = _make_export_payload("Scalar Fields")
    payload["project"]["description"] = "My desc"
    payload["project"]["effort_unit"] = "days"
    resp = await client.post("/api/v1/projects/import", files=[_upload(payload)])
    assert resp.status_code == 201
    data = resp.json()
    assert data["description"] == "My desc"
    assert data["effort_unit"] == "days"


@pytest.mark.asyncio
async def test_import_regenerates_uuids(client: AsyncClient):
    """New system_id differs from original; PBI→Feature relationship preserved."""
    old_feat_id = "old-feat-uuid"
    old_pbi_id = "old-pbi-uuid"
    payload = _make_export_payload("UUID Regen")
    payload["project"]["features"] = [
        {
            "system_id": old_feat_id,
            "id": None,
            "title": "Auth",
            "description": None,
            "effort": 3,
            "location": "backlog",
            "pi_id": None,
            "swimlane_id": None,
            "created_at": "2026-01-01T00:00:00+00:00",
            "modified_at": "2026-01-01T00:00:00+00:00",
        }
    ]
    payload["project"]["pbis"] = [
        {
            "system_id": old_pbi_id,
            "id": None,
            "parent_feature_system_id": old_feat_id,
            "title": "Login",
            "description": None,
            "effort": 3,
            "location": "backlog",
            "pi_id": None,
            "swimlane_id": None,
            "group_id": None,
            "created_at": "2026-01-01T00:00:00+00:00",
            "modified_at": "2026-01-01T00:00:00+00:00",
        }
    ]

    resp = await client.post("/api/v1/projects/import", files=[_upload(payload)])
    assert resp.status_code == 201
    new_pid = resp.json()["system_id"]
    assert new_pid != "old-proj-uuid"

    export = (await client.get(f"/api/v1/projects/{new_pid}/export")).json()
    feat = export["project"]["features"][0]
    pbi = export["project"]["pbis"][0]

    assert feat["system_id"] != old_feat_id
    assert pbi["system_id"] != old_pbi_id
    assert pbi["parent_feature_system_id"] == feat["system_id"]


@pytest.mark.asyncio
async def test_import_name_conflict_auto_suffix(client: AsyncClient):
    payload = _make_export_payload("Conflict Name")
    await client.post("/api/v1/projects/import", files=[_upload(payload)])

    resp2 = await client.post("/api/v1/projects/import", files=[_upload(payload)])
    assert resp2.status_code == 201
    assert resp2.json()["name"] == "Conflict Name (imported)"

    resp3 = await client.post("/api/v1/projects/import", files=[_upload(payload)])
    assert resp3.status_code == 201
    assert resp3.json()["name"] == "Conflict Name (imported 2)"


@pytest.mark.asyncio
async def test_import_invalid_json(client: AsyncClient):
    resp = await client.post(
        "/api/v1/projects/import",
        files=[("file", ("bad.json", b"not valid json", "application/json"))],
    )
    assert resp.status_code == 422
    assert resp.json()["detail"]["error"] == "INVALID_JSON"


@pytest.mark.asyncio
async def test_import_missing_required_fields(client: AsyncClient):
    payload = {"version": "1.0", "project": {"system_id": "x", "features": [], "pbis": [], "pis": []}}
    resp = await client.post("/api/v1/projects/import", files=[_upload(payload)])
    assert resp.status_code == 422
    assert resp.json()["detail"]["error"] == "INVALID_FORMAT"


@pytest.mark.asyncio
async def test_import_wrong_version(client: AsyncClient):
    payload = _make_export_payload("Version Test")
    payload["version"] = "2.0"
    resp = await client.post("/api/v1/projects/import", files=[_upload(payload)])
    assert resp.status_code == 422
    assert resp.json()["detail"]["error"] == "UNSUPPORTED_VERSION"


@pytest.mark.asyncio
async def test_import_requires_auth(client: AsyncClient):
    from httpx import ASGITransport, AsyncClient as UnauthClient
    from app.main import app

    transport = ASGITransport(app=app)
    async with UnauthClient(transport=transport, base_url="https://test") as unauth:
        resp = await unauth.post(
            "/api/v1/projects/import",
            files=[_upload(_make_export_payload("Auth Test"))],
        )
    assert resp.status_code == 401


@pytest.mark.asyncio
async def test_import_empty_project(client: AsyncClient):
    """Project with no features, PBIs, or PIs imports successfully."""
    resp = await client.post(
        "/api/v1/projects/import",
        files=[_upload(_make_export_payload("Empty Project"))],
    )
    assert resp.status_code == 201
    new_pid = resp.json()["system_id"]
    export = (await client.get(f"/api/v1/projects/{new_pid}/export")).json()
    assert export["project"]["features"] == []
    assert export["project"]["pbis"] == []
    assert export["project"]["pis"] == []


@pytest.mark.asyncio
async def test_import_missing_project_system_id(client: AsyncClient):
    """Project object missing system_id returns 422, not 500."""
    payload = _make_export_payload("No SysID")
    del payload["project"]["system_id"]
    resp = await client.post("/api/v1/projects/import", files=[_upload(payload)])
    assert resp.status_code == 422
    assert resp.json()["detail"]["error"] == "INVALID_FORMAT"


@pytest.mark.asyncio
async def test_import_dangling_group_feature_reference(client: AsyncClient):
    """Group referencing an unknown feature_system_id returns 422, not 500."""
    payload = _make_export_payload("Dangling Ref")
    payload["project"]["features"] = [
        {
            "system_id": "real-feat-uuid",
            "id": None,
            "title": "Auth",
            "description": None,
            "effort": 0,
            "location": "pi",
            "pi_id": "pi-uuid",
            "swimlane_id": "sl-uuid",
            "created_at": "2026-01-01T00:00:00+00:00",
            "modified_at": "2026-01-01T00:00:00+00:00",
        }
    ]
    payload["project"]["pis"] = [
        {
            "system_id": "pi-uuid",
            "name": "Q1",
            "description": None,
            "state": "draft",
            "start_date": None,
            "end_date": None,
            "created_at": "2026-01-01T00:00:00+00:00",
            "modified_at": "2026-01-01T00:00:00+00:00",
            "sprints": [{"system_id": "sp-uuid", "sprint_index": 0, "available": 0}],
            "swimlines": [
                {
                    "system_id": "sl-uuid",
                    "name": "Team A",
                    "order_index": 0,
                    "groups": [
                        {
                            "system_id": "g-uuid",
                            "name": "Login",
                            "feature_system_id": "DOES-NOT-EXIST",
                            "sprint_index": 0,
                            "order_index": 0,
                        }
                    ],
                }
            ],
        }
    ]
    resp = await client.post("/api/v1/projects/import", files=[_upload(payload)])
    assert resp.status_code == 422
    assert resp.json()["detail"]["error"] == "DANGLING_REFERENCE"


def _feature(system_id: str, title: str, **overrides) -> dict:
    return {
        "system_id": system_id,
        "id": None,
        "title": title,
        "description": None,
        "effort": 0,
        "location": "backlog",
        "pi_id": None,
        "swimlane_id": None,
        "continued_from_feature_id": None,
        "created_at": "2026-01-01T00:00:00+00:00",
        "modified_at": "2026-01-01T00:00:00+00:00",
        **overrides,
    }


@pytest.mark.asyncio
async def test_import_remaps_continuation_link(client: AsyncClient):
    """A continued_from_feature_id is preserved and remapped to the new origin id."""
    payload = _make_export_payload("Continuation")
    payload["project"]["features"] = [
        _feature("origin-uuid", "Origin"),
        _feature("cont-uuid", "Continuation", continued_from_feature_id="origin-uuid"),
    ]
    resp = await client.post("/api/v1/projects/import", files=[_upload(payload)])
    assert resp.status_code == 201
    new_pid = resp.json()["system_id"]

    features = (await client.get(f"/api/v1/projects/{new_pid}/export")).json()["project"]["features"]
    origin = next(f for f in features if f["title"] == "Origin")
    cont = next(f for f in features if f["title"] == "Continuation")
    # Remapped to the imported origin's new id, not the old export id.
    assert cont["continued_from_feature_id"] == origin["system_id"]
    assert cont["continued_from_feature_id"] != "origin-uuid"
    assert origin["continued_from_feature_id"] is None


@pytest.mark.asyncio
async def test_import_drops_dangling_continuation(client: AsyncClient):
    """A continuation whose origin is absent from the payload imports with the link nulled."""
    payload = _make_export_payload("Dangling Continuation")
    payload["project"]["features"] = [
        _feature("cont-uuid", "Orphan Continuation", continued_from_feature_id="MISSING"),
    ]
    resp = await client.post("/api/v1/projects/import", files=[_upload(payload)])
    assert resp.status_code == 201
    new_pid = resp.json()["system_id"]

    features = (await client.get(f"/api/v1/projects/{new_pid}/export")).json()["project"]["features"]
    assert features[0]["continued_from_feature_id"] is None


@pytest.mark.asyncio
async def test_import_file_too_large(client: AsyncClient):
    """File over 10 MB returns 413."""
    big = b"x" * (10 * 1024 * 1024 + 1)
    resp = await client.post(
        "/api/v1/projects/import",
        files=[("file", ("big.json", big, "application/json"))],
    )
    assert resp.status_code == 413
    assert resp.json()["detail"]["error"] == "FILE_TOO_LARGE"


# ── Role enforcement ───────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_reader_cannot_create_project(reader_client):
    resp = await reader_client.post("/api/v1/projects/", json={"name": "Should Fail"})
    assert resp.status_code == 403


@pytest.mark.asyncio
async def test_reader_cannot_update_project(client, reader_client):
    pid = (await client.post("/api/v1/projects/", json={"name": "RO Project"})).json()["system_id"]
    resp = await reader_client.patch(f"/api/v1/projects/{pid}", json={"name": "New Name"})
    assert resp.status_code == 403


@pytest.mark.asyncio
async def test_reader_cannot_delete_project(client, reader_client):
    pid = (await client.post("/api/v1/projects/", json={"name": "RO Del"})).json()["system_id"]
    resp = await reader_client.delete(f"/api/v1/projects/{pid}")
    assert resp.status_code == 403


@pytest.mark.asyncio
async def test_reader_cannot_export_project(client, reader_client):
    pid = (await client.post("/api/v1/projects/", json={"name": "RO Export"})).json()["system_id"]
    resp = await reader_client.get(f"/api/v1/projects/{pid}/export")
    assert resp.status_code == 403


@pytest.mark.asyncio
async def test_reader_can_list_projects(client, reader_client):
    await client.post("/api/v1/projects/", json={"name": "Visible"})
    resp = await reader_client.get("/api/v1/projects/")
    assert resp.status_code == 200
    names = [p["name"] for p in resp.json()]
    assert "Visible" in names


@pytest.mark.asyncio
async def test_editor_can_create_project(editor_client):
    resp = await editor_client.post("/api/v1/projects/", json={"name": "Editor Project"})
    assert resp.status_code == 201


@pytest.mark.asyncio
async def test_editor_cannot_delete_project(editor_client):
    """Deleting a project is permanent: admins only (security audit #3)."""
    pid = (await editor_client.post("/api/v1/projects/", json={"name": "Ed Del"})).json()["system_id"]
    resp = await editor_client.delete(f"/api/v1/projects/{pid}")
    assert resp.status_code == 403
    assert (await editor_client.get(f"/api/v1/projects/{pid}")).status_code == 200


@pytest.mark.asyncio
async def _project_with_feature(client, name: str) -> tuple[str, str]:
    pid = (await client.post("/api/v1/projects/", json={"name": name})).json()["system_id"]
    fid = (await client.post(
        f"/api/v1/projects/{pid}/features", json={"title": "Auth"},
    )).json()["system_id"]
    return pid, fid


@pytest.mark.asyncio
async def test_export_import_round_trips_completion_date_and_category(client):
    """An imported project keeps its history: dates and done-categories both survive."""
    pid, fid = await _project_with_feature(client, "Dated")
    done = (await client.post(
        f"/api/v1/projects/{pid}/states/",
        json={"item_type": "story", "value": "Done", "category": "done"},
    )).json()
    pbi = (await client.post(f"/api/v1/projects/{pid}/pbis", json={
        "title": "Finished story",
        "parent_feature_system_id": fid,
        "state_id": done["system_id"],
    })).json()
    await client.patch(f"/api/v1/pbis/{pbi['system_id']}", json={"completed_on": "2026-09-03"})
    export = (await client.get(f"/api/v1/projects/{pid}/export")).json()

    new_pid = (await client.post("/api/v1/projects/import", files=[_upload(export)])).json()["system_id"]

    [imported] = (await client.get(f"/api/v1/projects/{new_pid}/pbis")).json()
    assert imported["completed_on"] == "2026-09-03"
    [state] = (await client.get(f"/api/v1/projects/{new_pid}/states/")).json()
    assert state["category"] == "done"


@pytest.mark.asyncio
async def test_import_of_an_export_without_completion_dates_leaves_items_undated(client):
    pid, fid = await _project_with_feature(client, "Undated")
    await client.post(f"/api/v1/projects/{pid}/pbis", json={
        "title": "Old story", "parent_feature_system_id": fid,
    })
    export = (await client.get(f"/api/v1/projects/{pid}/export")).json()
    for p in export["project"]["pbis"]:
        p.pop("completed_on", None)  # as every export taken before this feature

    new_pid = (await client.post("/api/v1/projects/import", files=[_upload(export)])).json()["system_id"]

    [imported] = (await client.get(f"/api/v1/projects/{new_pid}/pbis")).json()
    assert imported["completed_on"] is None


# ── current PI (plan-home-page.md, B1) ───────────────────────────────────────


async def _project_with_pis(client: AsyncClient, name: str, pis: list[dict[str, str]]) -> str:
    pid: str = (await client.post("/api/v1/projects/", json={"name": name})).json()["system_id"]
    for pi in pis:
        assert (await client.post(f"/api/v1/projects/{pid}/pis", json=pi)).status_code == 201
    return pid


@pytest.mark.asyncio
async def test_list_projects_names_each_projects_current_pi(client):
    from datetime import timedelta

    from app.services.clock import utc_today

    today = utc_today()
    day = timedelta(days=1)
    running = await _project_with_pis(client, "Running", [
        {"name": "PI past", "start_date": str(today - 90 * day), "end_date": str(today - 10 * day)},
        {"name": "PI now", "start_date": str(today - 2 * day), "end_date": str(today + 60 * day)},
    ])
    idle = await _project_with_pis(client, "Idle", [
        {"name": "PI later", "start_date": str(today + 10 * day), "end_date": str(today + 90 * day)},
        {"name": "PI undated"},
    ])

    by_id = {p["system_id"]: p for p in (await client.get("/api/v1/projects/")).json()}
    assert by_id[running]["current_pi"]["name"] == "PI now"
    assert by_id[running]["current_pi"]["start_date"] == str(today - 2 * day)
    assert by_id[running]["current_pi"]["end_date"] == str(today + 60 * day)
    assert by_id[idle]["current_pi"] is None

    # One project, and the response after an edit, say the same.
    assert (await client.get(f"/api/v1/projects/{running}")).json()["current_pi"]["name"] == "PI now"
    patched = await client.patch(f"/api/v1/projects/{running}", json={"description": "x"})
    assert patched.json()["current_pi"]["name"] == "PI now"
