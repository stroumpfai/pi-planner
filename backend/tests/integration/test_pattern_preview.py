"""Previewing a working-pattern change before making it (teams.md §3.3, ADR 0019).

The preview is only worth having if it agrees with the write: it must refuse what
the write refuses, write nothing itself, and show the sprint figures the Capacity
view will show afterwards.
"""
import pytest

_TEAMS = "/api/v1/teams"
_NO_FRIDAY = {"fri_am": False, "fri_pm": False}


def _members_url(team_id: str) -> str:
    return f"{_TEAMS}/{team_id}/members"


async def _versions(client, team_id: str, member_id: str) -> list[dict]:
    resp = await client.get(f"{_members_url(team_id)}/{member_id}/working-days")
    assert resp.status_code == 200, resp.text
    return resp.json()


async def _add_version(client, team_id: str, member_id: str, **fields) -> dict:
    resp = await client.post(f"{_members_url(team_id)}/{member_id}/working-days", json=fields)
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _preview(client, team_id: str, member_id: str, **change):
    return await client.post(f"{_members_url(team_id)}/{member_id}/working-days/preview", json=change)


async def _team_with_a_sprint(client, team) -> None:
    """The team serves one project whose only dated sprint is Mon 7 – Fri 11 Sep 2026."""
    project = (await client.post("/api/v1/projects/", json={"name": "ISK"})).json()
    pi = (
        await client.post(
            f"/api/v1/projects/{project['system_id']}/pis",
            json={"name": "PI 7", "start_date": "2026-09-07"},
        )
    ).json()
    sprints = (await client.get(f"/api/v1/pis/{pi['system_id']}/sprints")).json()
    first = next(s for s in sprints if s["sprint_index"] == 0)
    await client.patch(
        f"/api/v1/sprints/{first['system_id']}",
        json={"start_date": "2026-09-07", "end_date": "2026-09-11"},
    )
    resp = await client.post(
        f"{_TEAMS}/{team['system_id']}/projects", json={"project_id": project["system_id"]}
    )
    assert resp.status_code == 201, resp.text


@pytest.fixture
async def team(client) -> dict:
    resp = await client.post(_TEAMS, json={"name": "Platform"})
    assert resp.status_code == 201
    return resp.json()


@pytest.fixture
async def anna(client, team) -> dict:
    resp = await client.post(
        _members_url(team["system_id"]),
        json={"name": "Anna", "pattern": {"effective_from": "2026-01-01"}},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def test_previewing_a_new_version_shows_the_sprint_it_moves(client, team, anna):
    await _team_with_a_sprint(client, team)
    resp = await _preview(
        client, team["system_id"], anna["system_id"],
        action="add", effective_from="2026-09-01", **_NO_FRIDAY,
    )
    assert resp.status_code == 200, resp.text
    preview = resp.json()
    assert preview["changes_anything"] is True
    assert (preview["affected_from"], preview["affected_to"]) == ("2026-09-01", None)
    assert preview["has_calendar"] is True
    [sprint] = preview["sprints"]
    assert sprint["label"] == "PI 7.1"
    assert sprint["pi_state"] == "draft"
    assert (sprint["before_pd"], sprint["after_pd"]) == (pytest.approx(5.0), pytest.approx(4.0))
    # A preview writes nothing.
    assert len(await _versions(client, team["system_id"], anna["system_id"])) == 1


async def test_previewing_a_delete_hands_the_days_back(client, team, anna):
    await _team_with_a_sprint(client, team)
    second = await _add_version(
        client, team["system_id"], anna["system_id"], effective_from="2026-09-01", **_NO_FRIDAY
    )
    resp = await _preview(
        client, team["system_id"], anna["system_id"], action="delete", version_id=second["system_id"]
    )
    preview = resp.json()
    [sprint] = preview["sprints"]
    assert (sprint["before_pd"], sprint["after_pd"]) == (pytest.approx(4.0), pytest.approx(5.0))
    assert (preview["affected_from"], preview["affected_to"]) == ("2026-09-01", None)


async def test_previewing_a_redate_bounds_the_days_between(client, team, anna):
    second = await _add_version(
        client, team["system_id"], anna["system_id"], effective_from="2026-09-01", **_NO_FRIDAY
    )
    preview = (
        await _preview(
            client, team["system_id"], anna["system_id"],
            action="redate", version_id=second["system_id"], effective_from="2026-10-01",
        )
    ).json()
    assert (preview["affected_from"], preview["affected_to"]) == ("2026-09-01", "2026-09-30")
    # No project, so no sprint calendar to show it against.
    assert preview["has_calendar"] is False
    assert preview["sprints"] == []


async def test_a_repeated_version_is_flagged_and_deleting_it_changes_nothing(client, team, anna):
    await _team_with_a_sprint(client, team)
    repeat = await _add_version(client, team["system_id"], anna["system_id"], effective_from="2026-09-01")

    versions = await _versions(client, team["system_id"], anna["system_id"])
    assert [v["same_as_previous"] for v in versions] == [False, True]

    preview = (
        await _preview(
            client, team["system_id"], anna["system_id"], action="delete", version_id=repeat["system_id"]
        )
    ).json()
    assert preview["changes_anything"] is False
    assert preview["sprints"] == []


async def test_previewing_an_add_on_a_taken_date_names_the_version_replaced(client, team, anna):
    first = anna["effective_version"]
    preview = (
        await _preview(
            client, team["system_id"], anna["system_id"],
            action="add", effective_from=first["effective_from"], hours_per_day=6.0,
        )
    ).json()
    assert preview["replaces_version_id"] == first["system_id"]
    # The earliest version reaches back without limit, so the change does too.
    assert preview["affected_from"] is None


async def test_a_preview_refuses_what_the_write_would_refuse(client, team, anna):
    first = anna["effective_version"]
    second = await _add_version(client, team["system_id"], anna["system_id"], effective_from="2026-09-01")

    resp = await _preview(
        client, team["system_id"], anna["system_id"], action="delete", version_id=first["system_id"]
    )
    assert resp.status_code == 409
    assert resp.json()["detail"]["error"] == "EARLIEST_VERSION_NOT_DELETABLE"

    resp = await _preview(
        client, team["system_id"], anna["system_id"],
        action="redate", version_id=second["system_id"], effective_from=first["effective_from"],
    )
    assert resp.status_code == 409
    assert resp.json()["detail"]["error"] == "PATTERN_VERSION_DATE_TAKEN"

    resp = await _preview(client, team["system_id"], anna["system_id"], action="delete", version_id="nope")
    assert resp.status_code == 404
