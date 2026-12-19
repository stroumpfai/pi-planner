"""A project's sprint length fills in sprint dates (plan-sprint-cadence.md, D5).

It fills blanks only: a new PI with a start date, and a sprint added after a dated
one. No date already on a sprint is rewritten from it.
"""
import json

import pytest

_TEAMS = "/api/v1/teams"


async def _project(client, name: str = "Cadence", **body) -> dict:
    resp = await client.post("/api/v1/projects/", json={"name": name, **body})
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _new_pi(client, project_id: str, **body) -> dict:
    resp = await client.post(f"/api/v1/projects/{project_id}/pis", json={"name": "Q1", **body})
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _dates(client, pi_id: str) -> list[tuple[str | None, str | None]]:
    sprints = (await client.get(f"/api/v1/pis/{pi_id}/sprints")).json()
    return [(s["start_date"], s["end_date"]) for s in sorted(sprints, key=lambda s: s["sprint_index"])]


@pytest.mark.asyncio
async def test_a_project_has_no_sprint_length_by_default(client):
    project = await _project(client)
    assert project["sprint_length_weeks"] is None
    pi = await _new_pi(client, project["system_id"], start_date="2027-01-04")
    assert await _dates(client, pi["system_id"]) == [(None, None)] * 5
    assert pi["end_date"] is None


@pytest.mark.asyncio
async def test_a_new_pi_gets_its_sprint_dates_and_end_date(client):
    project = await _project(client, sprints_per_increment=3, sprint_length_weeks=2)
    pi = await _new_pi(client, project["system_id"], start_date="2027-01-04")
    assert await _dates(client, pi["system_id"]) == [
        ("2027-01-04", "2027-01-17"),
        ("2027-01-18", "2027-01-31"),
        ("2027-02-01", "2027-02-14"),
    ]
    assert pi["end_date"] == "2027-02-14"


@pytest.mark.asyncio
async def test_a_given_end_date_is_kept_even_when_it_differs(client):
    project = await _project(client, sprints_per_increment=2, sprint_length_weeks=2)
    pi = await _new_pi(client, project["system_id"], start_date="2027-01-04", end_date="2027-01-29")
    assert pi["end_date"] == "2027-01-29"
    assert (await _dates(client, pi["system_id"]))[-1] == ("2027-01-18", "2027-01-31")


@pytest.mark.asyncio
async def test_no_start_date_or_opting_out_leaves_the_sprints_undated(client):
    project = await _project(client, sprints_per_increment=2, sprint_length_weeks=2)
    undated = await _new_pi(client, project["system_id"])
    assert await _dates(client, undated["system_id"]) == [(None, None)] * 2
    opted_out = await _new_pi(
        client, project["system_id"], name="Q2", start_date="2027-01-04", generate_sprint_dates=False,
    )
    assert await _dates(client, opted_out["system_id"]) == [(None, None)] * 2
    assert opted_out["end_date"] is None


@pytest.mark.asyncio
async def test_an_added_sprint_follows_on_from_a_dated_last_sprint(client):
    project = await _project(client, sprints_per_increment=2, sprint_length_weeks=2)
    pi = await _new_pi(client, project["system_id"], start_date="2027-01-04")
    resp = await client.post(f"/api/v1/pis/{pi['system_id']}/sprints")
    assert resp.status_code == 201, resp.text
    assert (resp.json()["start_date"], resp.json()["end_date"]) == ("2027-02-01", "2027-02-14")


@pytest.mark.asyncio
async def test_an_added_sprint_stays_undated_after_an_undated_one_or_without_a_length(client):
    with_length = await _project(client, sprints_per_increment=1, sprint_length_weeks=2)
    pi = await _new_pi(client, with_length["system_id"])
    added = (await client.post(f"/api/v1/pis/{pi['system_id']}/sprints")).json()
    assert added["start_date"] is None

    without = await _project(client, "Plain", sprints_per_increment=1)
    pi = await _new_pi(client, without["system_id"], start_date="2027-01-04")
    sprint = (await client.get(f"/api/v1/pis/{pi['system_id']}/sprints")).json()[0]
    await client.patch(f"/api/v1/sprints/{sprint['system_id']}", json={"start_date": "2027-01-04", "end_date": "2027-01-15"})
    added = (await client.post(f"/api/v1/pis/{pi['system_id']}/sprints")).json()
    assert added["start_date"] is None


@pytest.mark.asyncio
async def test_changing_the_length_never_rewrites_existing_dates(client):
    project = await _project(client, sprints_per_increment=2, sprint_length_weeks=2)
    pi = await _new_pi(client, project["system_id"], start_date="2027-01-04")
    before = await _dates(client, pi["system_id"])
    resp = await client.patch(f"/api/v1/projects/{project['system_id']}", json={"sprint_length_weeks": 3})
    assert resp.json()["sprint_length_weeks"] == 3
    await client.patch(f"/api/v1/pis/{pi['system_id']}", json={"start_date": "2027-02-01"})
    assert await _dates(client, pi["system_id"]) == before


@pytest.mark.asyncio
async def test_the_length_can_be_cleared_and_is_kept_when_absent(client):
    project = await _project(client, sprint_length_weeks=2)
    pid = project["system_id"]
    kept = await client.patch(f"/api/v1/projects/{pid}", json={"name": "Renamed"})
    assert kept.json()["sprint_length_weeks"] == 2
    cleared = await client.patch(f"/api/v1/projects/{pid}", json={"sprint_length_weeks": None})
    assert cleared.json()["sprint_length_weeks"] is None


@pytest.mark.asyncio
@pytest.mark.parametrize("weeks", [0, 7])
async def test_a_length_outside_1_to_6_weeks_is_refused(client, weeks):
    resp = await client.post("/api/v1/projects/", json={"name": "Bad", "sprint_length_weeks": weeks})
    assert resp.status_code == 422
    project = await _project(client)
    resp = await client.patch(f"/api/v1/projects/{project['system_id']}", json={"sprint_length_weeks": weeks})
    assert resp.status_code == 422


@pytest.mark.asyncio
async def test_generated_dates_must_align_with_a_sibling_project(client):
    """Filled-in dates are dates like any other: §6.8 applies to them."""
    team = (await client.post(_TEAMS, json={"name": "Platform"})).json()
    portal = await _project(client, "Portal", sprints_per_increment=1)
    pi = await _new_pi(client, portal["system_id"], start_date="2027-01-04")
    sprint = (await client.get(f"/api/v1/pis/{pi['system_id']}/sprints")).json()[0]
    await client.patch(f"/api/v1/sprints/{sprint['system_id']}", json={"start_date": "2027-01-04", "end_date": "2027-01-15"})
    exchange = await _project(client, "Exchange", sprints_per_increment=1, sprint_length_weeks=2)
    for project in (portal, exchange):
        resp = await client.post(f"{_TEAMS}/{team['system_id']}/projects", json={"project_id": project["system_id"]})
        assert resp.status_code == 201, resp.text

    clash = await client.post(
        f"/api/v1/projects/{exchange['system_id']}/pis", json={"name": "Q1", "start_date": "2027-01-04"},
    )
    assert clash.status_code == 409, clash.text
    assert clash.json()["detail"]["error"] == "SPRINT_DATES_MISALIGNED"
    assert (await client.get(f"/api/v1/projects/{exchange['system_id']}/pis")).json() == []

    # Without the generated dates the PI is created, to be dated by hand.
    await _new_pi(client, exchange["system_id"], start_date="2027-01-04", generate_sprint_dates=False)


@pytest.mark.asyncio
async def test_export_import_and_restore_carry_the_length(client):
    project = await _project(client, sprint_length_weeks=3)
    pid = project["system_id"]
    export = (await client.get(f"/api/v1/projects/{pid}/export")).json()
    assert export["project"]["sprint_length_weeks"] == 3

    export["project"]["name"] = "Copy"
    imported = await client.post(
        "/api/v1/projects/import",
        files=[("file", ("p.json", json.dumps(export).encode(), "application/json"))],
    )
    assert imported.status_code == 201, imported.text
    assert imported.json()["sprint_length_weeks"] == 3

    del export["project"]["sprint_length_weeks"]
    export["project"]["name"] = "Old file"
    old = await client.post(
        "/api/v1/projects/import",
        files=[("file", ("p.json", json.dumps(export).encode(), "application/json"))],
    )
    assert old.json()["sprint_length_weeks"] is None

    snap = (await client.post(f"/api/v1/projects/{pid}/snapshots/", json={"name": "S"})).json()
    await client.patch(f"/api/v1/projects/{pid}", json={"sprint_length_weeks": None})
    restored = await client.post(f"/api/v1/projects/{pid}/snapshots/{snap['system_id']}/restore")
    assert restored.status_code == 200, restored.text
    assert restored.json()["sprint_length_weeks"] == 3
