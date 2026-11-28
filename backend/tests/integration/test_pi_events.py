import pytest

_EVENT = {"name": "Release v2.0", "event_date": "2026-06-15", "color": "green"}


@pytest.fixture
async def project(client):
    return (await client.post("/api/v1/projects/", json={"name": "Test Project"})).json()


@pytest.fixture
async def pi(client, project):
    return (await client.post(
        f"/api/v1/projects/{project['system_id']}/pis",
        json={"name": "Q1-2026"},
    )).json()


@pytest.fixture
async def event(client, pi):
    return (await client.post(
        f"/api/v1/pis/{pi['system_id']}/events",
        json=_EVENT,
    )).json()


# ── List ──────────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_list_events_empty(client, pi):
    resp = await client.get(f"/api/v1/pis/{pi['system_id']}/events")
    assert resp.status_code == 200
    assert resp.json() == []


@pytest.mark.asyncio
async def test_list_events_pi_not_found(client):
    resp = await client.get("/api/v1/pis/no-such/events")
    assert resp.status_code == 404


# ── Create ────────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_create_event(client, pi):
    resp = await client.post(f"/api/v1/pis/{pi['system_id']}/events", json=_EVENT)
    assert resp.status_code == 201
    data = resp.json()
    assert data["name"] == "Release v2.0"
    assert data["event_date"] == "2026-06-15"
    assert data["color"] == "green"
    assert data["description"] is None
    assert data["pi_id"] == pi["system_id"]
    assert "system_id" in data


@pytest.mark.asyncio
async def test_create_event_invalid_color(client, pi):
    resp = await client.post(
        f"/api/v1/pis/{pi['system_id']}/events",
        json={"name": "Bad", "event_date": "2026-06-15", "color": "teal"},
    )
    assert resp.status_code == 422


@pytest.mark.asyncio
async def test_create_event_defaults_to_blue_without_notes(client, pi):
    resp = await client.post(
        f"/api/v1/pis/{pi['system_id']}/events",
        json={"name": "Plain", "event_date": "2026-06-15"},
    )
    assert resp.status_code == 201
    assert resp.json()["color"] == "blue"
    assert resp.json()["description"] is None


@pytest.mark.asyncio
async def test_create_event_with_notes(client, pi):
    resp = await client.post(
        f"/api/v1/pis/{pi['system_id']}/events",
        json={**_EVENT, "description": "  Demo to the steering board.\nBring the beta build.  "},
    )
    assert resp.status_code == 201
    assert resp.json()["description"] == "Demo to the steering board.\nBring the beta build."


@pytest.mark.asyncio
async def test_create_event_blank_notes_are_none(client, pi):
    resp = await client.post(f"/api/v1/pis/{pi['system_id']}/events", json={**_EVENT, "description": "   "})
    assert resp.status_code == 201
    assert resp.json()["description"] is None


@pytest.mark.asyncio
async def test_create_event_notes_too_long(client, pi):
    resp = await client.post(f"/api/v1/pis/{pi['system_id']}/events", json={**_EVENT, "description": "x" * 501})
    assert resp.status_code == 422


@pytest.mark.asyncio
async def test_create_event_missing_date(client, pi):
    resp = await client.post(
        f"/api/v1/pis/{pi['system_id']}/events",
        json={"name": "No date", "color": "blue"},
    )
    assert resp.status_code == 422


@pytest.mark.asyncio
async def test_create_event_pi_not_found(client):
    resp = await client.post("/api/v1/pis/no-such/events", json=_EVENT)
    assert resp.status_code == 404


@pytest.mark.asyncio
async def test_reader_cannot_create(reader_client, pi):
    resp = await reader_client.post(f"/api/v1/pis/{pi['system_id']}/events", json=_EVENT)
    assert resp.status_code == 403


# ── Update ────────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_update_event_name(client, pi, event):
    resp = await client.patch(
        f"/api/v1/pis/{pi['system_id']}/events/{event['system_id']}",
        json={"name": "Updated Name"},
    )
    assert resp.status_code == 200
    assert resp.json()["name"] == "Updated Name"
    # unchanged fields preserved
    assert resp.json()["color"] == "green"
    assert resp.json()["event_date"] == "2026-06-15"


@pytest.mark.asyncio
async def test_update_event_date_and_color(client, pi, event):
    resp = await client.patch(
        f"/api/v1/pis/{pi['system_id']}/events/{event['system_id']}",
        json={"event_date": "2026-09-01", "color": "red"},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["event_date"] == "2026-09-01"
    assert data["color"] == "red"


@pytest.mark.asyncio
async def test_update_event_sets_and_clears_notes(client, pi, event):
    url = f"/api/v1/pis/{pi['system_id']}/events/{event['system_id']}"
    resp = await client.patch(url, json={"description": "Bring the beta build"})
    assert resp.json()["description"] == "Bring the beta build"

    resp = await client.patch(url, json={"name": "Renamed"})
    assert resp.json()["description"] == "Bring the beta build"  # untouched when not sent

    resp = await client.patch(url, json={"description": ""})
    assert resp.json()["description"] is None

    await client.patch(url, json={"description": "Again"})
    resp = await client.patch(url, json={"description": None})
    assert resp.json()["description"] is None


@pytest.mark.asyncio
async def test_update_event_not_found(client, pi):
    resp = await client.patch(
        f"/api/v1/pis/{pi['system_id']}/events/no-such",
        json={"name": "X"},
    )
    assert resp.status_code == 404


@pytest.mark.asyncio
async def test_reader_cannot_update(reader_client, pi, event):
    resp = await reader_client.patch(
        f"/api/v1/pis/{pi['system_id']}/events/{event['system_id']}",
        json={"name": "X"},
    )
    assert resp.status_code == 403


# ── Delete ────────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_delete_event(client, pi, event):
    resp = await client.delete(f"/api/v1/pis/{pi['system_id']}/events/{event['system_id']}")
    assert resp.status_code == 204

    remaining = (await client.get(f"/api/v1/pis/{pi['system_id']}/events")).json()
    assert remaining == []


@pytest.mark.asyncio
async def test_delete_event_not_found(client, pi):
    resp = await client.delete(f"/api/v1/pis/{pi['system_id']}/events/no-such")
    assert resp.status_code == 404


@pytest.mark.asyncio
async def test_reader_cannot_delete(reader_client, pi, event):
    resp = await reader_client.delete(
        f"/api/v1/pis/{pi['system_id']}/events/{event['system_id']}"
    )
    assert resp.status_code == 403


# ── Ordering ──────────────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_events_ordered_by_date(client, pi):
    pid = pi["system_id"]
    await client.post(f"/api/v1/pis/{pid}/events",
                      json={"name": "Late", "event_date": "2026-12-01", "color": "green"})
    await client.post(f"/api/v1/pis/{pid}/events",
                      json={"name": "Early", "event_date": "2026-01-01", "color": "blue"})
    await client.post(f"/api/v1/pis/{pid}/events",
                      json={"name": "Mid", "event_date": "2026-06-15", "color": "red"})

    events = (await client.get(f"/api/v1/pis/{pid}/events")).json()
    dates = [e["event_date"] for e in events]
    assert dates == sorted(dates)


# ── Data from before event colours ────────────────────────────────────────────

@pytest.mark.asyncio
@pytest.mark.parametrize(("legacy_type", "color"), [
    ("release", "green"), ("milestone", "blue"), ("deadline", "red"),
    ("pilot", "purple"), ("go_no_go", "orange"), ("other", "gray"),
])
async def test_import_of_an_old_export_keeps_each_events_colour(client, project, pi, legacy_type, color):
    import json

    await client.post(f"/api/v1/pis/{pi['system_id']}/events", json=_EVENT)
    export = (await client.get(f"/api/v1/projects/{project['system_id']}/export")).json()
    old_event = export["project"]["pis"][0]["events"][0]
    del old_event["color"]
    del old_event["description"]
    old_event["event_type"] = legacy_type
    export["project"]["name"] = f"Old export {legacy_type}"

    resp = await client.post(
        "/api/v1/projects/import",
        files=[("file", ("old.json", json.dumps(export).encode(), "application/json"))],
    )
    assert resp.status_code == 201, resp.text
    new_pid = resp.json()["system_id"]
    new_pi = (await client.get(f"/api/v1/projects/{new_pid}/pis")).json()[0]
    events = (await client.get(f"/api/v1/pis/{new_pi['system_id']}/events")).json()
    assert [(e["color"], e["description"]) for e in events] == [(color, None)]


def test_event_color_from_prefers_its_own_colour_then_the_retired_type() -> None:
    from app.models.pi_event import event_color_from

    assert event_color_from({"color": "purple", "event_type": "release"}) == "purple"
    assert event_color_from({"event_type": "deadline"}) == "red"
    assert event_color_from({"color": "teal"}) == "blue"
    assert event_color_from({}) == "blue"


def test_a_diff_against_a_snapshot_from_before_colours_sees_no_change() -> None:
    from app.services.snapshot_diff import diff_project_states

    def project(event: dict) -> dict:
        return {"features": [], "pbis": [], "pis": [{
            "system_id": "pi-1", "name": "PI", "swimlines": [], "sprints": [],
            "events": [{"system_id": "ev-1", "name": "Go-live", "event_date": "2026-11-04", **event}],
        }]}

    old = project({"event_type": "deadline"})
    new = project({"color": "red", "description": None})
    result = diff_project_states(old, new, snapshot_meta={})
    assert result["summary"]["events"] == {"added": 0, "removed": 0, "changed": 0}
