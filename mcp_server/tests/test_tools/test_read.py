"""Integration tests for read tools against a mock backend."""
import httpx
import pytest

from mcp_server.tools.read import (
    list_projects,
    get_project,
    list_pis,
    get_pi,
    list_sprints,
    list_swimlines,
    list_features,
    get_feature,
    list_pbis,
    list_groups,
    list_snapshots,
    diff_snapshot,
    get_edit_lock_status,
    list_pi_events,
)


PROJECT_ID = "proj-uuid-1"
PI_ID = "pi-uuid-1"
SWIMLINE_ID = "sl-uuid-1"
FEATURE_ID = "feat-uuid-1"


async def test_list_projects_returns_data(mock_backend, mock_ctx, patch_get_http_request):
    mock_backend.get("/api/v1/projects/").mock(
        return_value=httpx.Response(200, json=[{"system_id": PROJECT_ID, "name": "Alpha"}])
    )
    result = await list_projects(ctx=mock_ctx)
    assert result["items"][0]["system_id"] == PROJECT_ID


async def test_get_project_calls_correct_path(mock_backend, mock_ctx, patch_get_http_request):
    mock_backend.get(f"/api/v1/projects/{PROJECT_ID}").mock(
        return_value=httpx.Response(200, json={"system_id": PROJECT_ID, "name": "Alpha"})
    )
    result = await get_project(project_id=PROJECT_ID, ctx=mock_ctx)
    assert result["name"] == "Alpha"


# The cadence a project plans by, and what it calls its increments (plan-test-cadence.md M3).
CADENCE = {
    "sprints_per_increment": 6,
    "sprint_length_weeks": 2,
    "increment_term": "Quarter",
    "increment_term_plural": "Quarters",
}


async def test_list_projects_and_get_project_carry_the_cadence(mock_backend, mock_ctx, patch_get_http_request):
    project = {"system_id": PROJECT_ID, "name": "Alpha", **CADENCE}
    mock_backend.get("/api/v1/projects/").mock(return_value=httpx.Response(200, json=[project]))
    mock_backend.get(f"/api/v1/projects/{PROJECT_ID}").mock(return_value=httpx.Response(200, json=project))

    [listed] = (await list_projects(ctx=mock_ctx))["items"]
    got = await get_project(project_id=PROJECT_ID, ctx=mock_ctx)
    for result in (listed, got):
        assert {key: result[key] for key in CADENCE} == CADENCE


async def test_the_project_tools_tell_the_agent_to_say_the_projects_word():
    for tool in (list_projects, get_project):
        doc = tool.__doc__ or ""
        for key in CADENCE:
            assert key in doc, (tool.__name__, key)
        assert '"PI"/"PIs"' in doc


async def test_list_pis_calls_correct_path(mock_backend, mock_ctx, patch_get_http_request):
    mock_backend.get(f"/api/v1/projects/{PROJECT_ID}/pis").mock(
        return_value=httpx.Response(200, json=[{"system_id": PI_ID}])
    )
    result = await list_pis(project_id=PROJECT_ID, ctx=mock_ctx)
    assert result["items"][0]["system_id"] == PI_ID


async def test_get_pi_calls_correct_path(mock_backend, mock_ctx, patch_get_http_request):
    mock_backend.get(f"/api/v1/pis/{PI_ID}").mock(
        return_value=httpx.Response(200, json={"system_id": PI_ID, "state": "draft"})
    )
    result = await get_pi(pi_id=PI_ID, ctx=mock_ctx)
    assert result["state"] == "draft"


async def test_list_sprints_calls_correct_path(mock_backend, mock_ctx, patch_get_http_request):
    mock_backend.get(f"/api/v1/pis/{PI_ID}/sprints").mock(
        return_value=httpx.Response(200, json=[{"sprint_index": 0}])
    )
    result = await list_sprints(pi_id=PI_ID, ctx=mock_ctx)
    assert result["items"][0]["sprint_index"] == 0


async def test_list_swimlines_calls_correct_path(mock_backend, mock_ctx, patch_get_http_request):
    mock_backend.get(f"/api/v1/pis/{PI_ID}/swimlines").mock(
        return_value=httpx.Response(200, json=[{"system_id": SWIMLINE_ID}])
    )
    result = await list_swimlines(pi_id=PI_ID, ctx=mock_ctx)
    assert result["items"][0]["system_id"] == SWIMLINE_ID


async def test_list_features_calls_correct_path(mock_backend, mock_ctx, patch_get_http_request):
    mock_backend.get(f"/api/v1/projects/{PROJECT_ID}/features").mock(
        return_value=httpx.Response(200, json=[{"system_id": FEATURE_ID}])
    )
    result = await list_features(project_id=PROJECT_ID, ctx=mock_ctx)
    assert result["items"][0]["system_id"] == FEATURE_ID


async def test_get_feature_calls_correct_path(mock_backend, mock_ctx, patch_get_http_request):
    mock_backend.get(f"/api/v1/features/{FEATURE_ID}").mock(
        return_value=httpx.Response(200, json={"system_id": FEATURE_ID, "title": "Auth"})
    )
    result = await get_feature(feature_id=FEATURE_ID, ctx=mock_ctx)
    assert result["title"] == "Auth"


async def test_list_pbis_without_filter(mock_backend, mock_ctx, patch_get_http_request):
    mock_backend.get(f"/api/v1/projects/{PROJECT_ID}/pbis").mock(
        return_value=httpx.Response(200, json=[])
    )
    result = await list_pbis(project_id=PROJECT_ID, ctx=mock_ctx)
    assert result == {"items": []}


async def test_list_pbis_with_feature_filter(mock_backend, mock_ctx, patch_get_http_request):
    route = mock_backend.get(f"/api/v1/projects/{PROJECT_ID}/pbis").mock(
        return_value=httpx.Response(200, json=[{"feature_id": FEATURE_ID}])
    )
    result = await list_pbis(project_id=PROJECT_ID, feature_id=FEATURE_ID, ctx=mock_ctx)
    assert result["items"][0]["feature_id"] == FEATURE_ID
    # Verify query param was sent
    assert "feature_id" in str(route.calls.last.request.url)


async def test_list_groups_calls_correct_path(mock_backend, mock_ctx, patch_get_http_request):
    mock_backend.get(f"/api/v1/swimlines/{SWIMLINE_ID}/groups").mock(
        return_value=httpx.Response(200, json=[])
    )
    result = await list_groups(swimline_id=SWIMLINE_ID, ctx=mock_ctx)
    assert result == {"items": []}


async def test_list_snapshots_calls_correct_path(mock_backend, mock_ctx, patch_get_http_request):
    # The collection route is registered with a trailing slash (prefix + get("/")),
    # so the tool must request the canonical slash path — otherwise the backend
    # 307-redirects and the non-redirect-following client gets an empty body.
    route = mock_backend.get(f"/api/v1/projects/{PROJECT_ID}/snapshots/").mock(
        return_value=httpx.Response(
            200,
            json=[
                {
                    "system_id": "snap-uuid-1",
                    "name": "Pre-refactor",
                    "created_at": "2026-06-06T00:00:00Z",
                    "created_by": "alice",
                }
            ],
        )
    )
    result = await list_snapshots(project_id=PROJECT_ID, ctx=mock_ctx)
    assert result["items"][0]["system_id"] == "snap-uuid-1"
    assert result["items"][0]["name"] == "Pre-refactor"
    assert str(route.calls.last.request.url).endswith("/snapshots/")


async def test_diff_snapshot_latest_whole_project(mock_backend, mock_ctx, patch_get_http_request):
    route = mock_backend.get(f"/api/v1/projects/{PROJECT_ID}/snapshots/diff").mock(
        return_value=httpx.Response(200, json={"narrative": "No changes.", "summary": {}})
    )
    result = await diff_snapshot(project_id=PROJECT_ID, ctx=mock_ctx)
    assert result["narrative"] == "No changes."
    # No snapshot_id / pi_id → no query params sent
    assert "snapshot_id" not in str(route.calls.last.request.url)
    assert "pi_id" not in str(route.calls.last.request.url)


async def test_diff_snapshot_passes_snapshot_and_pi(mock_backend, mock_ctx, patch_get_http_request):
    route = mock_backend.get(f"/api/v1/projects/{PROJECT_ID}/snapshots/diff").mock(
        return_value=httpx.Response(200, json={"narrative": "…"})
    )
    await diff_snapshot(
        project_id=PROJECT_ID, snapshot_id="snap-9", pi_id=PI_ID, ctx=mock_ctx
    )
    url = str(route.calls.last.request.url)
    assert "snapshot_id=snap-9" in url
    assert f"pi_id={PI_ID}" in url


async def test_list_pi_events_calls_correct_path(mock_backend, mock_ctx, patch_get_http_request):
    mock_backend.get(f"/api/v1/pis/{PI_ID}/events").mock(
        return_value=httpx.Response(
            200,
            json=[
                {
                    "system_id": "event-uuid-1",
                    "pi_id": PI_ID,
                    "name": "Release v2.0",
                    "event_date": "2026-06-15",
                    "color": "green",
                    "description": None,
                    "created_at": "2026-06-01T00:00:00Z",
                    "modified_at": "2026-06-01T00:00:00Z",
                }
            ],
        )
    )
    result = await list_pi_events(pi_id=PI_ID, ctx=mock_ctx)
    assert result["items"][0]["system_id"] == "event-uuid-1"
    assert result["items"][0]["color"] == "green"


async def test_list_pi_events_empty(mock_backend, mock_ctx, patch_get_http_request):
    mock_backend.get(f"/api/v1/pis/{PI_ID}/events").mock(
        return_value=httpx.Response(200, json=[])
    )
    result = await list_pi_events(pi_id=PI_ID, ctx=mock_ctx)
    assert result == {"items": []}


async def test_list_pi_events_does_not_acquire_lock(mock_backend, mock_ctx, patch_get_http_request):
    mock_backend.get(f"/api/v1/pis/{PI_ID}/events").mock(
        return_value=httpx.Response(200, json=[])
    )
    await list_pi_events(pi_id=PI_ID, ctx=mock_ctx)
    lock_calls = [c for c in mock_backend.calls if "edit-lock" in str(c.request.url)]
    assert lock_calls == []


async def test_get_edit_lock_status_no_lock(mock_backend, mock_ctx, patch_get_http_request):
    mock_backend.get(f"/api/v1/projects/{PROJECT_ID}/edit-lock").mock(
        return_value=httpx.Response(200, json={"is_locked": False})
    )
    result = await get_edit_lock_status(project_id=PROJECT_ID, ctx=mock_ctx)
    assert result["is_locked"] is False


async def test_get_edit_lock_status_locked(mock_backend, mock_ctx, patch_get_http_request):
    mock_backend.get(f"/api/v1/projects/{PROJECT_ID}/edit-lock").mock(
        return_value=httpx.Response(
            200,
            json={
                "is_locked": True,
                "locked_by_username": "alice",
                "expires_at": "2026-06-01T12:00:00Z",
            },
        )
    )
    result = await get_edit_lock_status(project_id=PROJECT_ID, ctx=mock_ctx)
    assert result["is_locked"] is True
    assert result["locked_by_username"] == "alice"


async def test_list_project_teams(mock_backend, mock_ctx, patch_get_http_request):
    from mcp_server.tools.read import list_project_teams

    mock_backend.get(f"/api/v1/projects/{PROJECT_ID}/teams").mock(
        return_value=httpx.Response(200, json=[{"team_id": "t1", "name": "Alpha", "is_default": True}])
    )
    result = await list_project_teams(project_id=PROJECT_ID, ctx=mock_ctx)
    assert result["items"][0]["name"] == "Alpha"
