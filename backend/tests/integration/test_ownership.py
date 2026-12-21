"""Who owns an item: the form, the area path rules and the default team (ADR 0027).

One team per project here; two teams sharing a project are in
``test_several_teams.py``.
"""
from typing import Any

import pytest
from httpx import AsyncClient

_TEAMS = "/api/v1/teams"


async def _project(client: AsyncClient, name: str = "Portal") -> str:
    resp = await client.post("/api/v1/projects/", json={"name": name})
    assert resp.status_code == 201, resp.text
    return str(resp.json()["system_id"])


async def _team(client: AsyncClient, name: str = "Platform") -> str:
    resp = await client.post(_TEAMS, json={"name": name})
    assert resp.status_code == 201, resp.text
    return str(resp.json()["system_id"])


async def _assign(client: AsyncClient, team_id: str, project_id: str, **fields: Any) -> dict[str, Any]:
    resp = await client.post(
        f"{_TEAMS}/{team_id}/projects", json={"project_id": project_id, **fields}
    )
    assert resp.status_code == 201, resp.text
    return dict(resp.json())


async def _feature(client: AsyncClient, pid: str, title: str = "Auth", **fields: Any) -> dict[str, Any]:
    resp = await client.post(f"/api/v1/projects/{pid}/features", json={"title": title, **fields})
    assert resp.status_code == 201, resp.text
    return dict(resp.json())


async def _pbi(client: AsyncClient, pid: str, feature_id: str, **fields: Any) -> dict[str, Any]:
    resp = await client.post(
        f"/api/v1/projects/{pid}/pbis",
        json={"title": "Login", "parent_feature_system_id": feature_id, **fields},
    )
    assert resp.status_code == 201, resp.text
    return dict(resp.json())


def _row(n: int, item_type: str, title: str, **kw: Any) -> dict[str, Any]:
    if item_type == "feature":
        kw.setdefault("parent_id", 900)
    return {"row_number": n, "item_type": item_type, "title": title, **kw}


async def _import(
    client: AsyncClient, pid: str, rows: list[dict[str, Any]], *,
    area_path_column: bool = True, dry_run: bool = False,
) -> dict[str, Any]:
    resp = await client.post(
        f"/api/v1/projects/{pid}/import/csv" + ("?dry_run=true" if dry_run else ""),
        json={"rows": rows, "has_area_path_column": area_path_column},
    )
    assert resp.status_code == 200, resp.text
    return dict(resp.json())


async def _items(client: AsyncClient, pid: str) -> dict[int, dict[str, Any]]:
    features = (await client.get(f"/api/v1/projects/{pid}/features")).json()
    pbis = (await client.get(f"/api/v1/projects/{pid}/pbis")).json()
    return {item["id"]: item for item in [*features, *pbis] if item["id"] is not None}


@pytest.fixture
async def pid(client: AsyncClient) -> str:
    return await _project(client)


@pytest.fixture
async def team_id(client: AsyncClient) -> str:
    return await _team(client)


# ── the form ─────────────────────────────────────────────────────────────────


async def test_an_item_has_no_owner_until_one_is_chosen(client, pid):
    feature = await _feature(client, pid)
    pbi = await _pbi(client, pid, feature["system_id"])
    assert feature["team_id"] is None and feature["team_name"] is None
    assert pbi["team_id"] is None and pbi["team_name"] is None


async def test_an_owner_is_chosen_on_create_and_changed_on_update(client, pid, team_id):
    await _assign(client, team_id, pid)
    feature = await _feature(client, pid, team_id=team_id)
    assert feature["team_id"] == team_id
    assert feature["team_name"] == "Platform"
    pbi = await _pbi(client, pid, feature["system_id"], team_id=team_id)
    assert pbi["team_name"] == "Platform"

    cleared = await client.patch(f"/api/v1/pbis/{pbi['system_id']}", json={"team_id": None})
    assert cleared.status_code == 200
    assert cleared.json()["team_id"] is None
    cleared = await client.patch(f"/api/v1/features/{feature['system_id']}", json={"team_id": None})
    assert cleared.status_code == 200
    assert cleared.json()["team_id"] is None


async def test_an_update_that_does_not_mention_the_owner_keeps_it(client, pid, team_id):
    await _assign(client, team_id, pid)
    feature = await _feature(client, pid, team_id=team_id)
    renamed = await client.patch(f"/api/v1/features/{feature['system_id']}", json={"title": "Auth 2"})
    assert renamed.json()["team_id"] == team_id


async def test_a_team_that_does_not_serve_the_project_cannot_own_its_items(client, pid, team_id):
    resp = await client.post(
        f"/api/v1/projects/{pid}/features", json={"title": "Auth", "team_id": team_id}
    )
    assert resp.status_code == 422
    assert resp.json()["detail"]["error"] == "TEAM_NOT_ON_PROJECT"

    feature = await _feature(client, pid)
    resp = await client.post(
        f"/api/v1/projects/{pid}/pbis",
        json={"title": "Login", "parent_feature_system_id": feature["system_id"], "team_id": team_id},
    )
    assert resp.status_code == 422
    resp = await client.patch(f"/api/v1/features/{feature['system_id']}", json={"team_id": team_id})
    assert resp.status_code == 422


async def test_a_continuation_keeps_its_features_owner(client, pid, team_id):
    await _assign(client, team_id, pid)
    feature = await _feature(client, pid, team_id=team_id)
    one = await _pbi(client, pid, feature["system_id"])
    await _pbi(client, pid, feature["system_id"])
    first = (await client.post(f"/api/v1/projects/{pid}/pis", json={"name": "PI 1"})).json()
    second = (await client.post(f"/api/v1/projects/{pid}/pis", json={"name": "PI 2"})).json()
    lanes = [
        (await client.post(f"/api/v1/pis/{pi['system_id']}/swimlines", json={"name": "Lane"})).json()
        for pi in (first, second)
    ]
    moved = await client.patch(
        f"/api/v1/features/{feature['system_id']}",
        json={"swimlane_id": lanes[0]["system_id"], "pi_id": first["system_id"]},
    )
    assert moved.status_code == 200, moved.text
    split = await client.post(
        f"/api/v1/features/{feature['system_id']}/split",
        json={
            "target_pi_id": second["system_id"],
            "target_swimline_id": lanes[1]["system_id"],
            "pbi_ids": [one["system_id"]],
        },
    )
    assert split.status_code == 200, split.text
    assert split.json()["system_id"] != feature["system_id"]
    assert split.json()["team_id"] == team_id


# ── the assignment: area paths and the default team ──────────────────────────


async def test_the_first_team_of_a_project_is_its_default(client, pid, team_id):
    assignment = await _assign(client, team_id, pid)
    assert assignment["is_default"] is True
    assert assignment["area_paths"] == []
    teams = (await client.get(f"/api/v1/projects/{pid}/teams")).json()
    assert [(t["name"], t["is_default"]) for t in teams] == [("Platform", True)]


async def test_a_first_team_can_decline_the_default_and_take_it_later(client, pid, team_id):
    assignment = await _assign(client, team_id, pid, is_default=False)
    assert assignment["is_default"] is False
    resp = await client.patch(
        f"{_TEAMS}/{team_id}/projects/{pid}", json={"is_default": True},
        headers={"If-Match": assignment["etag"]},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["is_default"] is True


async def test_area_paths_are_stored_trimmed_and_once_each(client, pid, team_id):
    assignment = await _assign(
        client, team_id, pid,
        area_paths=[" Planner \\ Team A ", "planner\\team a", "Planner\\Shared"],
    )
    assert assignment["area_paths"] == ["Planner\\Shared", "Planner\\Team A"]
    teams = (await client.get(f"/api/v1/projects/{pid}/teams")).json()
    assert teams[0]["area_paths"] == ["Planner\\Shared", "Planner\\Team A"]


async def test_the_project_teams_of_an_unknown_project_are_not_found(client):
    assert (await client.get("/api/v1/projects/nope/teams")).status_code == 404


# ── the rules ────────────────────────────────────────────────────────────────


def _tree() -> list[dict[str, Any]]:
    return [
        _row(2, "feature", "Auth", user_id=101, area_path="Planner\\Team A"),
        _row(3, "story", "Login", user_id=201, parent_id=101, area_path="Planner\\Team A\\Web"),
        _row(4, "story", "Audit", user_id=202, parent_id=101, area_path="Planner\\Team B"),
        _row(5, "story", "Docs", user_id=203, parent_id=101),
    ]


async def test_the_import_gives_each_item_the_team_its_area_path_names(client, pid, team_id):
    await _assign(client, team_id, pid, area_paths=["Planner\\Team A"])
    result = await _import(client, pid, _tree())

    items = await _items(client, pid)
    assert items[101]["team_id"] == team_id
    assert items[201]["team_id"] == team_id
    assert items[202]["team_id"] is None
    assert items[203]["team_id"] is None
    assert result["ownership"] == {
        "teams": [{"team_id": team_id, "team_name": "Platform", "items": 2}],
        "unmatched_area_paths": [{"path": "Planner\\Team B", "rows": 1}],
        "rows_without_area_path": 1,
        "owners_changed": 2,
    }


async def test_a_dry_run_reports_the_ownership_and_changes_nothing(client, pid, team_id):
    await _assign(client, team_id, pid, area_paths=["Planner\\Team A"])
    result = await _import(client, pid, _tree(), dry_run=True)
    assert result["ownership"]["owners_changed"] == 2
    assert await _items(client, pid) == {}


async def test_a_file_without_the_area_path_column_changes_no_owner(client, pid, team_id):
    await _assign(client, team_id, pid, area_paths=["Planner\\Team A"])
    await _import(client, pid, _tree())
    result = await _import(client, pid, _tree(), area_path_column=False)
    assert result["ownership"] is None
    assert (await _items(client, pid))[201]["team_id"] == team_id


async def test_a_project_without_a_team_reports_no_ownership(client, pid):
    result = await _import(client, pid, _tree())
    assert result["ownership"] is None


async def test_a_project_whose_teams_list_no_area_paths_reports_no_ownership(client, pid, team_id):
    await _assign(client, team_id, pid)
    result = await _import(client, pid, _tree())
    assert result["ownership"] is None


async def test_blanking_an_area_path_takes_the_team_its_rule_gave(client, pid, team_id):
    await _assign(client, team_id, pid, area_paths=["Planner\\Team A"])
    await _import(client, pid, _tree())
    rows = _tree()
    rows[1]["area_path"] = ""
    result = await _import(client, pid, rows)
    items = await _items(client, pid)
    assert items[201]["area_path"] is None and items[201]["team_id"] is None
    assert items[101]["team_id"] == team_id
    assert result["ownership"]["owners_changed"] == 1


async def test_the_import_wins_over_an_owner_chosen_by_hand(client, pid, team_id):
    await _assign(client, team_id, pid, area_paths=["Planner\\Team A"])
    await _import(client, pid, [
        _row(2, "feature", "Auth", user_id=101),
        _row(3, "story", "Login", user_id=201, parent_id=101),
    ])
    items = await _items(client, pid)
    set_by_hand = await client.patch(
        f"/api/v1/pbis/{items[201]['system_id']}", json={"team_id": team_id}
    )
    assert set_by_hand.status_code == 200

    # The story now has an area path no rule covers: it loses the hand-set team.
    await _import(client, pid, [
        _row(2, "feature", "Auth", user_id=101),
        _row(3, "story", "Login", user_id=201, parent_id=101, area_path="Planner\\Team B"),
    ])
    assert (await _items(client, pid))[201]["team_id"] is None


async def test_an_item_with_an_area_path_refuses_an_owner_from_the_form(client, pid, team_id):
    await _assign(client, team_id, pid)
    await _import(client, pid, _tree())
    items = await _items(client, pid)
    for kind, item in (("features", items[101]), ("pbis", items[202])):
        resp = await client.patch(f"/api/v1/{kind}/{item['system_id']}", json={"team_id": team_id})
        assert resp.status_code == 409, resp.text
        assert resp.json()["detail"]["error"] == "OWNER_FROM_AREA_PATH"
        # Sending the owner it already has is not a change.
        same = await client.patch(f"/api/v1/{kind}/{item['system_id']}", json={"team_id": None})
        assert same.status_code == 200


async def test_editing_the_rules_moves_the_items_and_previews_it_first(client, pid, team_id):
    assignment = await _assign(client, team_id, pid)
    await _import(client, pid, _tree())

    preview = await client.post(
        f"{_TEAMS}/{team_id}/projects/{pid}/ownership/preview",
        json={"area_paths": ["Planner"]},
    )
    assert preview.status_code == 200, preview.text
    assert preview.json() == {
        "moves": [{
            "from_team_id": None, "from_team_name": None,
            "to_team_id": team_id, "to_team_name": "Platform",
            "features": 1, "stories": 2,
        }],
        "default_team_before": "Platform",
        "default_team_after": "Platform",
        "unowned_stories": 3,
    }
    assert (await _items(client, pid))[201]["team_id"] is None

    resp = await client.patch(
        f"{_TEAMS}/{team_id}/projects/{pid}", json={"area_paths": ["Planner"]},
        headers={"If-Match": assignment["etag"]},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["area_paths"] == ["Planner"]
    items = await _items(client, pid)
    assert [items[i]["team_id"] for i in (101, 201, 202, 203)] == [team_id, team_id, team_id, None]

    # Removing the rules takes the owners back.
    resp = await client.patch(
        f"{_TEAMS}/{team_id}/projects/{pid}", json={"area_paths": []},
        headers={"If-Match": resp.json()["etag"]},
    )
    assert resp.status_code == 200
    assert (await _items(client, pid))[201]["team_id"] is None


async def test_the_preview_works_before_the_team_is_assigned(client, pid, team_id):
    await _import(client, pid, _tree())
    preview = await client.post(
        f"{_TEAMS}/{team_id}/projects/{pid}/ownership/preview",
        json={"area_paths": ["Planner\\Team A"]},
    )
    assert preview.status_code == 200, preview.text
    body = preview.json()
    assert body["moves"][0]["features"] == 1 and body["moves"][0]["stories"] == 1
    assert body["default_team_before"] is None
    assert body["default_team_after"] == "Platform"


async def test_the_preview_of_dropping_the_default_names_what_loses_its_team(client, pid, team_id):
    await _assign(client, team_id, pid)
    feature = await _feature(client, pid)
    await _pbi(client, pid, feature["system_id"])
    preview = await client.post(
        f"{_TEAMS}/{team_id}/projects/{pid}/ownership/preview", json={"is_default": False}
    )
    assert preview.json()["default_team_before"] == "Platform"
    assert preview.json()["default_team_after"] is None
    assert preview.json()["unowned_stories"] == 1


async def test_unassigning_clears_the_team_from_the_projects_items(client, pid, team_id):
    assignment = await _assign(client, team_id, pid, area_paths=["Planner\\Team A"])
    await _import(client, pid, _tree())
    by_hand = await _feature(client, pid, "Manual", team_id=team_id)

    preview = await client.post(
        f"{_TEAMS}/{team_id}/projects/{pid}/ownership/preview", json={"unassign": True}
    )
    assert preview.json()["moves"] == [{
        "from_team_id": team_id, "from_team_name": "Platform",
        "to_team_id": None, "to_team_name": None,
        "features": 2, "stories": 1,
    }]
    assert preview.json()["default_team_after"] is None

    etag = (await client.get(f"{_TEAMS}/{team_id}/projects")).json()[0]["etag"]
    assert etag  # the import does not touch the assignment
    resp = await client.delete(
        f"{_TEAMS}/{team_id}/projects/{pid}", headers={"If-Match": assignment["etag"]}
    )
    assert resp.status_code == 204, resp.text
    items = await _items(client, pid)
    assert items[101]["team_id"] is None and items[201]["team_id"] is None
    manual = (await client.get(f"/api/v1/features/{by_hand['system_id']}")).json()
    assert manual["team_id"] is None
    assert (await client.get(f"/api/v1/projects/{pid}/teams")).json() == []


# ── snapshots and project export ─────────────────────────────────────────────


async def test_a_restore_keeps_owners_whose_team_still_serves_the_project(client, pid, team_id):
    assignment = await _assign(client, team_id, pid)
    feature = await _feature(client, pid, team_id=team_id)
    snapshot = (await client.post(f"/api/v1/projects/{pid}/snapshots/", json={"name": "Before"})).json()

    restored = await client.post(f"/api/v1/projects/{pid}/snapshots/{snapshot['system_id']}/restore")
    assert restored.status_code == 200, restored.text
    assert restored.json()["restore_notes"] == []
    assert (await client.get(f"/api/v1/features/{feature['system_id']}")).json()["team_id"] == team_id

    resp = await client.delete(
        f"{_TEAMS}/{team_id}/projects/{pid}", headers={"If-Match": assignment["etag"]}
    )
    assert resp.status_code == 204
    restored = await client.post(f"/api/v1/projects/{pid}/snapshots/{snapshot['system_id']}/restore")
    assert restored.status_code == 200, restored.text
    assert restored.json()["restore_notes"] == [
        "1 item belonged to a team that no longer serves this project and came back without a team."
    ]
    assert (await client.get(f"/api/v1/features/{feature['system_id']}")).json()["team_id"] is None


async def test_a_restore_applies_todays_area_path_rules(client, pid, team_id):
    assignment = await _assign(client, team_id, pid)
    await _import(client, pid, _tree())
    snapshot = (await client.post(f"/api/v1/projects/{pid}/snapshots/", json={"name": "No rules"})).json()
    resp = await client.patch(
        f"{_TEAMS}/{team_id}/projects/{pid}", json={"area_paths": ["Planner\\Team A"]},
        headers={"If-Match": assignment["etag"]},
    )
    assert resp.status_code == 200

    restored = await client.post(f"/api/v1/projects/{pid}/snapshots/{snapshot['system_id']}/restore")
    assert restored.status_code == 200, restored.text
    assert (await _items(client, pid))[201]["team_id"] == team_id


async def test_an_imported_project_arrives_without_owners(client, pid, team_id):
    await _assign(client, team_id, pid)
    await _feature(client, pid, team_id=team_id)
    exported = await client.get(f"/api/v1/projects/{pid}/export")
    assert exported.status_code == 200
    assert exported.json()["project"]["features"][0]["team_id"] == team_id

    imported = await client.post(
        "/api/v1/projects/import",
        files={"file": ("portal.json", exported.content, "application/json")},
    )
    assert imported.status_code == 201, imported.text
    assert any("without a team" in note for note in imported.json()["import_notes"])
    features = (await client.get(f"/api/v1/projects/{imported.json()['system_id']}/features")).json()
    assert features[0]["team_id"] is None
