"""A project's increment term is a display setting (plan-sprint-cadence.md, D6)."""
import json

import pytest


async def _project(client, name: str = "Cadence", **body) -> dict:
    resp = await client.post("/api/v1/projects/", json={"name": name, **body})
    assert resp.status_code == 201, resp.text
    return resp.json()


@pytest.mark.asyncio
async def test_a_project_has_no_term_by_default(client):
    project = await _project(client)
    assert (project["increment_term"], project["increment_term_plural"]) == (None, None)


@pytest.mark.asyncio
async def test_a_term_is_set_with_both_forms_and_trimmed(client):
    project = await _project(client, increment_term=" Quarter ", increment_term_plural="Quarters")
    assert (project["increment_term"], project["increment_term_plural"]) == ("Quarter", "Quarters")


@pytest.mark.asyncio
@pytest.mark.parametrize("body", [
    {"increment_term": "Quarter"},
    {"increment_term_plural": "Quarters"},
    {"increment_term": "Quarter", "increment_term_plural": None},
    {"increment_term": "", "increment_term_plural": "Quarters"},
    {"increment_term": "x" * 21, "increment_term_plural": "Quarters"},
])
async def test_half_a_term_a_blank_or_a_long_one_is_refused(client, body):
    resp = await client.post("/api/v1/projects/", json={"name": "Bad", **body})
    assert resp.status_code == 422
    project = await _project(client)
    resp = await client.patch(f"/api/v1/projects/{project['system_id']}", json=body)
    assert resp.status_code == 422


@pytest.mark.asyncio
async def test_a_term_is_kept_when_absent_and_cleared_with_both_nulls(client):
    project = await _project(client, increment_term="Semester", increment_term_plural="Semesters")
    pid = project["system_id"]
    kept = (await client.patch(f"/api/v1/projects/{pid}", json={"name": "Renamed"})).json()
    assert kept["increment_term"] == "Semester"
    cleared = await client.patch(
        f"/api/v1/projects/{pid}", json={"increment_term": None, "increment_term_plural": None},
    )
    assert cleared.status_code == 200, cleared.text
    assert (cleared.json()["increment_term"], cleared.json()["increment_term_plural"]) == (None, None)


@pytest.mark.asyncio
async def test_the_routes_still_say_pi(client):
    """Display only: a "Quarter" is still created and read through /pis."""
    project = await _project(client, increment_term="Quarter", increment_term_plural="Quarters")
    resp = await client.post(f"/api/v1/projects/{project['system_id']}/pis", json={"name": "Q1"})
    assert resp.status_code == 201
    assert (await client.get(f"/api/v1/pis/{resp.json()['system_id']}")).status_code == 200


@pytest.mark.asyncio
async def test_export_import_and_restore_carry_the_term(client):
    project = await _project(client, increment_term="Cycle", increment_term_plural="Cycles")
    pid = project["system_id"]
    export = (await client.get(f"/api/v1/projects/{pid}/export")).json()
    assert (export["project"]["increment_term"], export["project"]["increment_term_plural"]) == ("Cycle", "Cycles")

    export["project"]["name"] = "Copy"
    imported = await client.post(
        "/api/v1/projects/import",
        files=[("file", ("p.json", json.dumps(export).encode(), "application/json"))],
    )
    assert imported.status_code == 201, imported.text
    assert imported.json()["increment_term"] == "Cycle"

    # Half a term in a hand-edited file reads as "PI" rather than refusing the file.
    del export["project"]["increment_term_plural"]
    export["project"]["name"] = "Half"
    half = await client.post(
        "/api/v1/projects/import",
        files=[("file", ("p.json", json.dumps(export).encode(), "application/json"))],
    )
    assert (half.json()["increment_term"], half.json()["increment_term_plural"]) == (None, None)

    snap = (await client.post(f"/api/v1/projects/{pid}/snapshots/", json={"name": "S"})).json()
    await client.patch(f"/api/v1/projects/{pid}", json={"increment_term": None, "increment_term_plural": None})
    restored = await client.post(f"/api/v1/projects/{pid}/snapshots/{snap['system_id']}/restore")
    assert restored.status_code == 200, restored.text
    assert restored.json()["increment_term_plural"] == "Cycles"


async def _quarter(client) -> tuple[str, str]:
    """A "Quarter" project and its one Quarter, with its sprints."""
    project = await _project(client, "Quarterly", increment_term="Quarter", increment_term_plural="Quarters")
    resp = await client.post(f"/api/v1/projects/{project['system_id']}/pis", json={"name": "Q1"})
    assert resp.status_code == 201, resp.text
    return project["system_id"], resp.json()["system_id"]


@pytest.mark.asyncio
async def test_errors_name_the_projects_increments(client):
    pid, pi_id = await _quarter(client)
    await client.patch(f"/api/v1/pis/{pi_id}", json={"state": "in_progress"})
    second = await client.post(f"/api/v1/projects/{pid}/pis", json={"name": "Q2", "state": "in_progress"})
    assert second.status_code >= 400
    assert second.json()["detail"]["message"].startswith("Another quarter is already in progress")

    await client.patch(f"/api/v1/pis/{pi_id}", json={"state": "closed"})
    resp = await client.patch(f"/api/v1/pis/{pi_id}", json={"name": "Renamed"})
    assert resp.status_code == 403
    assert "Closed quarters are read-only" in resp.text


@pytest.mark.asyncio
async def test_exports_name_the_projects_increments(client):
    _, pi_id = await _quarter(client)
    readiness = await client.get(f"/api/v1/pis/{pi_id}/report?report_type=readiness")
    assert readiness.status_code == 200, readiness.text
    readout = await client.get(f"/api/v1/pis/{pi_id}/report?report_type=readout")
    assert readout.status_code == 200, readout.text
    assert "# Quarter Planning Readout — Q1" in readout.text

    dashboard = await client.get(f"/api/v1/pis/{pi_id}/export/html")
    assert dashboard.status_code == 200
    assert "Quarter Dashboard</title>" in dashboard.text


@pytest.mark.asyncio
async def test_a_project_without_a_term_still_says_pi(client):
    project = await _project(client, "Plain")
    pi = (await client.post(f"/api/v1/projects/{project['system_id']}/pis", json={"name": "PI 1"})).json()
    readout = await client.get(f"/api/v1/pis/{pi['system_id']}/report?report_type=readout")
    assert "# PI Planning Readout — PI 1" in readout.text
