"""Integration tests for project, PI, and sprint tools against a mock backend."""
import base64
import json
import httpx
import pytest

from mcp_server.tools.projects import (
    create_project,
    update_project,
    export_project,
    create_snapshot,
    restore_snapshot,
    create_pi,
    update_pi,
    update_sprint,
    add_sprint,
    export_pi_csv,
    export_pi_png,
    export_pi_dashboard,
    export_pi_report,
    export_snapshot_diff,
)

PROJECT_ID = "proj-uuid-1"
PI_ID = "pi-uuid-1"
SPRINT_ID = "sprint-uuid-1"
SNAPSHOT_ID = "snap-uuid-1"

PROJECT_RESP = {
    "system_id": PROJECT_ID,
    "name": "Alpha",
    "description": None,
    "effort_unit": "pts",
}

PI_RESP = {
    "system_id": PI_ID,
    "project_id": PROJECT_ID,
    "name": "PI-1",
    "description": None,
    "state": "draft",
    "start_date": None,
    "end_date": None,
}

SPRINT_RESP = {
    "system_id": SPRINT_ID,
    "pi_id": PI_ID,
    "sprint_index": 0,
    "available": 20,
    "start_date": None,
    "end_date": None,
}

EXPORT_RESP = {
    "version": "1.0",
    "exported_at": "2026-06-06T00:00:00Z",
    "project": {**PROJECT_RESP, "pis": []},
}

SNAPSHOT_RESP = {
    "system_id": SNAPSHOT_ID,
    "name": "Pre-refactor",
    "created_at": "2026-06-06T00:00:00Z",
    "created_by": "alice",
}


def _last_call_body(mock_backend, path_fragment: str, method: str | None = None) -> dict:
    matching = [c for c in mock_backend.calls if path_fragment in str(c.request.url)]
    if method:
        matching = [c for c in matching if c.request.method == method.upper()]
    assert matching, f"No {method or 'any'} calls matched path fragment '{path_fragment}'"
    return json.loads(matching[-1].request.content)


def _lock_mocks(mock_backend):
    mock_backend.post(f"/api/v1/projects/{PROJECT_ID}/edit-lock/acquire").mock(
        return_value=httpx.Response(200, json={})
    )
    mock_backend.post(f"/api/v1/projects/{PROJECT_ID}/edit-lock/release").mock(
        return_value=httpx.Response(200, json={})
    )


# ---------------------------------------------------------------------------
# create_project
# ---------------------------------------------------------------------------


async def test_create_project_minimal(mock_backend, mock_ctx, patch_get_http_request):
    mock_backend.post("/api/v1/projects/").mock(
        return_value=httpx.Response(201, json=PROJECT_RESP)
    )
    result = await create_project(name="Alpha", ctx=mock_ctx)
    assert result["system_id"] == PROJECT_ID
    body = _last_call_body(mock_backend, "/projects/")
    assert body["name"] == "Alpha"
    assert body.get("description") is None


async def test_create_project_with_description(mock_backend, mock_ctx, patch_get_http_request):
    mock_backend.post("/api/v1/projects/").mock(
        return_value=httpx.Response(201, json={**PROJECT_RESP, "description": "My project"})
    )
    result = await create_project(name="Alpha", description="My project", ctx=mock_ctx)
    assert result["description"] == "My project"
    body = _last_call_body(mock_backend, "/projects/")
    assert body["description"] == "My project"


# ---------------------------------------------------------------------------
# update_project
# ---------------------------------------------------------------------------


async def test_update_project_name_only(mock_backend, mock_ctx, patch_get_http_request):
    _lock_mocks(mock_backend)
    mock_backend.patch(f"/api/v1/projects/{PROJECT_ID}").mock(
        return_value=httpx.Response(200, json={**PROJECT_RESP, "name": "Beta"})
    )
    result = await update_project(project_id=PROJECT_ID, name="Beta", ctx=mock_ctx)
    assert result["name"] == "Beta"
    body = _last_call_body(mock_backend, f"/projects/{PROJECT_ID}", method="PATCH")
    assert body == {"name": "Beta"}


async def test_update_project_all_fields(mock_backend, mock_ctx, patch_get_http_request):
    _lock_mocks(mock_backend)
    mock_backend.patch(f"/api/v1/projects/{PROJECT_ID}").mock(
        return_value=httpx.Response(200, json={**PROJECT_RESP, "name": "Beta", "description": "desc", "effort_unit": "days"})
    )
    result = await update_project(
        project_id=PROJECT_ID, name="Beta", description="desc", effort_unit="days", ctx=mock_ctx
    )
    assert result["effort_unit"] == "days"
    body = _last_call_body(mock_backend, f"/projects/{PROJECT_ID}", method="PATCH")
    assert body == {"name": "Beta", "description": "desc", "effort_unit": "days"}


async def test_update_project_sets_sprints_per_increment(mock_backend, mock_ctx, patch_get_http_request):
    _lock_mocks(mock_backend)
    mock_backend.patch(f"/api/v1/projects/{PROJECT_ID}").mock(
        return_value=httpx.Response(200, json={**PROJECT_RESP, "sprints_per_increment": 6})
    )
    await update_project(project_id=PROJECT_ID, sprints_per_increment=6, ctx=mock_ctx)
    body = _last_call_body(mock_backend, f"/projects/{PROJECT_ID}", method="PATCH")
    assert body == {"sprints_per_increment": 6}


async def test_update_project_sets_the_increment_term_and_pi_resets_it(mock_backend, mock_ctx, patch_get_http_request):
    _lock_mocks(mock_backend)
    mock_backend.patch(f"/api/v1/projects/{PROJECT_ID}").mock(return_value=httpx.Response(200, json=PROJECT_RESP))
    await update_project(project_id=PROJECT_ID, increment_term="Quarter", increment_term_plural="Quarters", ctx=mock_ctx)
    assert _last_call_body(mock_backend, f"/projects/{PROJECT_ID}", method="PATCH") == {
        "increment_term": "Quarter", "increment_term_plural": "Quarters",
    }
    await update_project(project_id=PROJECT_ID, increment_term="PI", increment_term_plural="PIs", ctx=mock_ctx)
    assert _last_call_body(mock_backend, f"/projects/{PROJECT_ID}", method="PATCH") == {
        "increment_term": None, "increment_term_plural": None,
    }


async def test_update_project_sets_and_clears_the_sprint_length(mock_backend, mock_ctx, patch_get_http_request):
    _lock_mocks(mock_backend)
    mock_backend.patch(f"/api/v1/projects/{PROJECT_ID}").mock(
        return_value=httpx.Response(200, json=PROJECT_RESP)
    )
    await update_project(project_id=PROJECT_ID, sprint_length_weeks=2, ctx=mock_ctx)
    assert _last_call_body(mock_backend, f"/projects/{PROJECT_ID}", method="PATCH") == {"sprint_length_weeks": 2}
    # 0 means "no length": the backend clears it on an explicit null.
    await update_project(project_id=PROJECT_ID, sprint_length_weeks=0, ctx=mock_ctx)
    assert _last_call_body(mock_backend, f"/projects/{PROJECT_ID}", method="PATCH") == {"sprint_length_weeks": None}


async def test_update_project_omits_none_fields(mock_backend, mock_ctx, patch_get_http_request):
    _lock_mocks(mock_backend)
    mock_backend.patch(f"/api/v1/projects/{PROJECT_ID}").mock(
        return_value=httpx.Response(200, json=PROJECT_RESP)
    )
    await update_project(project_id=PROJECT_ID, ctx=mock_ctx)
    body = _last_call_body(mock_backend, f"/projects/{PROJECT_ID}", method="PATCH")
    assert body == {}


# ---------------------------------------------------------------------------
# export_project
# ---------------------------------------------------------------------------


async def test_export_project(mock_backend, mock_ctx, patch_get_http_request):
    mock_backend.get(f"/api/v1/projects/{PROJECT_ID}/export").mock(
        return_value=httpx.Response(200, json=EXPORT_RESP)
    )
    result = await export_project(project_id=PROJECT_ID, ctx=mock_ctx)
    assert result["version"] == "1.0"
    assert result["project"]["system_id"] == PROJECT_ID


# ---------------------------------------------------------------------------
# create_snapshot
# ---------------------------------------------------------------------------


async def test_create_snapshot(mock_backend, mock_ctx, patch_get_http_request):
    mock_backend.post(f"/api/v1/projects/{PROJECT_ID}/snapshots/").mock(
        return_value=httpx.Response(201, json=SNAPSHOT_RESP)
    )
    result = await create_snapshot(project_id=PROJECT_ID, name="Pre-refactor", ctx=mock_ctx)
    assert result["system_id"] == SNAPSHOT_ID
    assert result["name"] == "Pre-refactor"
    body = _last_call_body(mock_backend, f"/projects/{PROJECT_ID}/snapshots", method="POST")
    assert body == {"name": "Pre-refactor"}
    # Canonical (trailing-slash) path — otherwise the POST 307-redirects and the write is dropped.
    assert str(mock_backend.calls.last.request.url).endswith("/snapshots/")


async def test_create_snapshot_does_not_acquire_lock(mock_backend, mock_ctx, patch_get_http_request):
    mock_backend.post(f"/api/v1/projects/{PROJECT_ID}/snapshots/").mock(
        return_value=httpx.Response(201, json=SNAPSHOT_RESP)
    )
    await create_snapshot(project_id=PROJECT_ID, name="Pre-refactor", ctx=mock_ctx)
    lock_calls = [c for c in mock_backend.calls if "edit-lock" in str(c.request.url)]
    assert lock_calls == []


# ---------------------------------------------------------------------------
# restore_snapshot
# ---------------------------------------------------------------------------


async def test_restore_snapshot(mock_backend, mock_ctx, patch_get_http_request):
    _lock_mocks(mock_backend)
    mock_backend.post(
        f"/api/v1/projects/{PROJECT_ID}/snapshots/{SNAPSHOT_ID}/restore"
    ).mock(return_value=httpx.Response(200, json=PROJECT_RESP))
    result = await restore_snapshot(project_id=PROJECT_ID, snapshot_id=SNAPSHOT_ID, ctx=mock_ctx)
    assert result["system_id"] == PROJECT_ID
    restore_calls = [
        c for c in mock_backend.calls
        if f"/snapshots/{SNAPSHOT_ID}/restore" in str(c.request.url)
    ]
    assert len(restore_calls) == 1
    assert restore_calls[0].request.method == "POST"


async def test_restore_snapshot_acquires_and_releases_lock(mock_backend, mock_ctx, patch_get_http_request):
    _lock_mocks(mock_backend)
    mock_backend.post(
        f"/api/v1/projects/{PROJECT_ID}/snapshots/{SNAPSHOT_ID}/restore"
    ).mock(return_value=httpx.Response(200, json=PROJECT_RESP))
    await restore_snapshot(project_id=PROJECT_ID, snapshot_id=SNAPSHOT_ID, ctx=mock_ctx)
    acquire_calls = [c for c in mock_backend.calls if "edit-lock/acquire" in str(c.request.url)]
    release_calls = [c for c in mock_backend.calls if "edit-lock/release" in str(c.request.url)]
    assert len(acquire_calls) == 1
    assert len(release_calls) == 1


# ---------------------------------------------------------------------------
# create_pi
# ---------------------------------------------------------------------------


async def test_create_pi_minimal(mock_backend, mock_ctx, patch_get_http_request):
    _lock_mocks(mock_backend)
    mock_backend.post(f"/api/v1/projects/{PROJECT_ID}/pis").mock(
        return_value=httpx.Response(201, json=PI_RESP)
    )
    result = await create_pi(project_id=PROJECT_ID, name="PI-1", ctx=mock_ctx)
    assert result["system_id"] == PI_ID
    body = _last_call_body(mock_backend, "/pis")
    assert body["name"] == "PI-1"
    assert body["state"] == "draft"
    assert "start_date" not in body
    assert "end_date" not in body
    assert "sprint_count" not in body  # the backend takes the project's setting


async def test_create_pi_with_dates_and_state(mock_backend, mock_ctx, patch_get_http_request):
    _lock_mocks(mock_backend)
    mock_backend.post(f"/api/v1/projects/{PROJECT_ID}/pis").mock(
        return_value=httpx.Response(201, json={**PI_RESP, "state": "in_progress", "start_date": "2026-01-01", "end_date": "2026-03-31"})
    )
    result = await create_pi(
        project_id=PROJECT_ID,
        name="PI-1",
        state="in_progress",
        start_date="2026-01-01",
        end_date="2026-03-31",
        ctx=mock_ctx,
    )
    assert result["state"] == "in_progress"
    body = _last_call_body(mock_backend, "/pis")
    assert body["start_date"] == "2026-01-01"
    assert body["end_date"] == "2026-03-31"


# ---------------------------------------------------------------------------
# update_pi
# ---------------------------------------------------------------------------


async def test_update_pi_state_transition(mock_backend, mock_ctx, patch_get_http_request):
    _lock_mocks(mock_backend)
    mock_backend.patch(f"/api/v1/pis/{PI_ID}").mock(
        return_value=httpx.Response(200, json={**PI_RESP, "state": "in_progress"})
    )
    result = await update_pi(pi_id=PI_ID, project_id=PROJECT_ID, state="in_progress", ctx=mock_ctx)
    assert result["state"] == "in_progress"
    body = _last_call_body(mock_backend, f"/pis/{PI_ID}")
    assert body == {"state": "in_progress"}


async def test_update_pi_omits_none_fields(mock_backend, mock_ctx, patch_get_http_request):
    _lock_mocks(mock_backend)
    mock_backend.patch(f"/api/v1/pis/{PI_ID}").mock(
        return_value=httpx.Response(200, json=PI_RESP)
    )
    await update_pi(pi_id=PI_ID, project_id=PROJECT_ID, ctx=mock_ctx)
    body = _last_call_body(mock_backend, f"/pis/{PI_ID}")
    assert body == {}


async def test_update_pi_sets_and_clears_iteration_path(mock_backend, mock_ctx, patch_get_http_request):
    _lock_mocks(mock_backend)
    route = mock_backend.patch(f"/api/v1/pis/{PI_ID}").mock(
        return_value=httpx.Response(200, json={**PI_RESP, "iteration_path": "Planner\\PI 08"})
    )
    await update_pi(pi_id=PI_ID, project_id=PROJECT_ID, iteration_path="Planner\\PI 08", ctx=mock_ctx)
    assert json.loads(route.calls[-1].request.content) == {"iteration_path": "Planner\\PI 08"}
    # '' reaches the backend, which reads a blank as "clear".
    await update_pi(pi_id=PI_ID, project_id=PROJECT_ID, iteration_path="", ctx=mock_ctx)
    assert json.loads(route.calls[-1].request.content) == {"iteration_path": ""}


async def test_create_pi_passes_iteration_path(mock_backend, mock_ctx, patch_get_http_request):
    _lock_mocks(mock_backend)
    mock_backend.post(f"/api/v1/projects/{PROJECT_ID}/pis").mock(
        return_value=httpx.Response(201, json=PI_RESP)
    )
    await create_pi(project_id=PROJECT_ID, name="PI-1", iteration_path="Planner\\PI 08", ctx=mock_ctx)
    body = _last_call_body(mock_backend, "/pis")
    assert body["iteration_path"] == "Planner\\PI 08"


async def test_create_pi_passes_sprint_count(mock_backend, mock_ctx, patch_get_http_request):
    _lock_mocks(mock_backend)
    mock_backend.post(f"/api/v1/projects/{PROJECT_ID}/pis").mock(
        return_value=httpx.Response(201, json={**PI_RESP, "sprint_count": 13})
    )
    await create_pi(project_id=PROJECT_ID, name="Semester", sprint_count=13, ctx=mock_ctx)
    assert _last_call_body(mock_backend, "/pis")["sprint_count"] == 13


async def test_create_pi_sends_generate_sprint_dates_only_to_opt_out(mock_backend, mock_ctx, patch_get_http_request):
    _lock_mocks(mock_backend)
    mock_backend.post(f"/api/v1/projects/{PROJECT_ID}/pis").mock(return_value=httpx.Response(201, json=PI_RESP))
    await create_pi(project_id=PROJECT_ID, name="Q1", ctx=mock_ctx)
    assert "generate_sprint_dates" not in _last_call_body(mock_backend, "/pis")
    await create_pi(project_id=PROJECT_ID, name="Q1", generate_sprint_dates=False, ctx=mock_ctx)
    assert _last_call_body(mock_backend, "/pis")["generate_sprint_dates"] is False


# ---------------------------------------------------------------------------
# add_sprint
# ---------------------------------------------------------------------------


async def test_add_sprint_appends_under_the_lock(mock_backend, mock_ctx, patch_get_http_request):
    _lock_mocks(mock_backend)
    route = mock_backend.post(f"/api/v1/pis/{PI_ID}/sprints").mock(
        return_value=httpx.Response(201, json={"system_id": "s-6", "pi_id": PI_ID, "sprint_index": 5})
    )
    result = await add_sprint(project_id=PROJECT_ID, pi_id=PI_ID, ctx=mock_ctx)
    assert result["sprint_index"] == 5
    assert route.called
    paths = [c.request.url.path for c in mock_backend.calls]
    assert paths == [
        f"/api/v1/projects/{PROJECT_ID}/edit-lock/acquire",
        f"/api/v1/pis/{PI_ID}/sprints",
        f"/api/v1/projects/{PROJECT_ID}/edit-lock/release",
    ]


# ---------------------------------------------------------------------------
# update_sprint
# ---------------------------------------------------------------------------


async def test_update_sprint_available(mock_backend, mock_ctx, patch_get_http_request):
    _lock_mocks(mock_backend)
    mock_backend.patch(f"/api/v1/sprints/{SPRINT_ID}").mock(
        return_value=httpx.Response(200, json=SPRINT_RESP)
    )
    result = await update_sprint(sprint_id=SPRINT_ID, project_id=PROJECT_ID, available=20, ctx=mock_ctx)
    assert result["available"] == 20
    body = _last_call_body(mock_backend, f"/sprints/{SPRINT_ID}")
    assert body == {"available": 20}


async def test_update_sprint_iteration_path(mock_backend, mock_ctx, patch_get_http_request):
    _lock_mocks(mock_backend)
    mock_backend.patch(f"/api/v1/sprints/{SPRINT_ID}").mock(
        return_value=httpx.Response(200, json=SPRINT_RESP)
    )
    await update_sprint(
        sprint_id=SPRINT_ID, project_id=PROJECT_ID,
        iteration_path="Planner\\PI 08\\Sprint 1", ctx=mock_ctx,
    )
    body = _last_call_body(mock_backend, f"/sprints/{SPRINT_ID}")
    assert body == {"iteration_path": "Planner\\PI 08\\Sprint 1"}


async def test_update_sprint_accepts_deprecated_capacity_alias(mock_backend, mock_ctx, patch_get_http_request):
    """Calls written before the capacity -> available rename still reach the backend."""
    _lock_mocks(mock_backend)
    mock_backend.patch(f"/api/v1/sprints/{SPRINT_ID}").mock(
        return_value=httpx.Response(200, json=SPRINT_RESP)
    )
    await update_sprint(sprint_id=SPRINT_ID, project_id=PROJECT_ID, capacity=20, ctx=mock_ctx)
    body = _last_call_body(mock_backend, f"/sprints/{SPRINT_ID}")
    assert body == {"available": 20}


async def test_update_sprint_available_accepts_zero(mock_backend, mock_ctx, patch_get_http_request):
    _lock_mocks(mock_backend)
    mock_backend.patch(f"/api/v1/sprints/{SPRINT_ID}").mock(
        return_value=httpx.Response(200, json={**SPRINT_RESP, "available": 0})
    )
    await update_sprint(sprint_id=SPRINT_ID, project_id=PROJECT_ID, available=0, ctx=mock_ctx)
    body = _last_call_body(mock_backend, f"/sprints/{SPRINT_ID}")
    assert body == {"available": 0}


async def test_update_sprint_all_fields(mock_backend, mock_ctx, patch_get_http_request):
    _lock_mocks(mock_backend)
    mock_backend.patch(f"/api/v1/sprints/{SPRINT_ID}").mock(
        return_value=httpx.Response(200, json={**SPRINT_RESP, "start_date": "2026-01-06", "end_date": "2026-01-19"})
    )
    result = await update_sprint(
        sprint_id=SPRINT_ID,
        project_id=PROJECT_ID,
        available=20,
        start_date="2026-01-06",
        end_date="2026-01-19",
        ctx=mock_ctx,
    )
    assert result["start_date"] == "2026-01-06"
    body = _last_call_body(mock_backend, f"/sprints/{SPRINT_ID}")
    assert body == {"available": 20, "start_date": "2026-01-06", "end_date": "2026-01-19"}


# ---------------------------------------------------------------------------
# export_pi_csv
# ---------------------------------------------------------------------------


async def test_export_pi_csv_returns_text(mock_backend, mock_ctx, patch_get_http_request):
    csv_text = "id,title,effort\n101,Auth,5\n102,Login,3\n"
    mock_backend.get(f"/api/v1/pis/{PI_ID}/export/csv").mock(
        return_value=httpx.Response(200, text=csv_text, headers={"content-type": "text/csv"})
    )
    result = await export_pi_csv(pi_id=PI_ID, ctx=mock_ctx)
    assert result["csv"] == csv_text


async def test_export_pi_csv_does_not_acquire_lock(mock_backend, mock_ctx, patch_get_http_request):
    mock_backend.get(f"/api/v1/pis/{PI_ID}/export/csv").mock(
        return_value=httpx.Response(200, text="id,title\n", headers={"content-type": "text/csv"})
    )
    await export_pi_csv(pi_id=PI_ID, ctx=mock_ctx)
    lock_calls = [c for c in mock_backend.calls if "edit-lock" in str(c.request.url)]
    assert lock_calls == []


# ---------------------------------------------------------------------------
# export_pi_png
# ---------------------------------------------------------------------------


async def test_export_pi_png_returns_base64(mock_backend, mock_ctx, patch_get_http_request):
    png_bytes = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR"  # realistic PNG header prefix
    mock_backend.get(f"/api/v1/pis/{PI_ID}/export/png").mock(
        return_value=httpx.Response(200, content=png_bytes, headers={"content-type": "image/png"})
    )
    result = await export_pi_png(pi_id=PI_ID, ctx=mock_ctx)
    assert result["png_base64"] == base64.b64encode(png_bytes).decode()


async def test_export_pi_png_does_not_acquire_lock(mock_backend, mock_ctx, patch_get_http_request):
    png_bytes = b"\x89PNG\r\n\x1a\n"
    mock_backend.get(f"/api/v1/pis/{PI_ID}/export/png").mock(
        return_value=httpx.Response(200, content=png_bytes, headers={"content-type": "image/png"})
    )
    await export_pi_png(pi_id=PI_ID, ctx=mock_ctx)
    lock_calls = [c for c in mock_backend.calls if "edit-lock" in str(c.request.url)]
    assert lock_calls == []


async def test_export_pi_png_defaults_all_options_false(mock_backend, mock_ctx, patch_get_http_request):
    mock_backend.get(f"/api/v1/pis/{PI_ID}/export/png").mock(
        return_value=httpx.Response(200, content=b"\x89PNG", headers={"content-type": "image/png"})
    )
    await export_pi_png(pi_id=PI_ID, ctx=mock_ctx)
    params = mock_backend.calls.last.request.url.params
    assert params["layout"] == "roadmap"
    for name in (
        "show_pi_effort",
        "show_sprint_effort",
        "show_swimlane_effort",
        "show_events",
        "swimlane_text_center",
        "show_export_date",
        "split_by_swimline",
        "show_id",
        "show_forecast_summary",
    ):
        assert params[name] == "false"
    # Lines are on by default, so turning the timeline on brings them, as on the board.
    assert params["show_event_lines"] == "true"
    # The forecast names each block's source unless asked not to.
    assert params["show_provenance"] == "true"


async def test_export_pi_png_passes_the_forecast_options(mock_backend, mock_ctx, patch_get_http_request):
    mock_backend.get(f"/api/v1/pis/{PI_ID}/export/png").mock(
        return_value=httpx.Response(200, content=b"\x89PNG", headers={"content-type": "image/png"})
    )
    await export_pi_png(pi_id=PI_ID, ctx=mock_ctx, layout="forecast",
                        show_forecast_summary=True, show_provenance=False)
    params = mock_backend.calls.last.request.url.params
    assert params["layout"] == "forecast"
    assert params["show_forecast_summary"] == "true"
    assert params["show_provenance"] == "false"


async def test_export_pi_png_encodes_heatmap_layout(mock_backend, mock_ctx, patch_get_http_request):
    mock_backend.get(f"/api/v1/pis/{PI_ID}/export/png").mock(
        return_value=httpx.Response(200, content=b"\x89PNG", headers={"content-type": "image/png"})
    )
    await export_pi_png(pi_id=PI_ID, ctx=mock_ctx, layout="heatmap")
    params = mock_backend.calls.last.request.url.params
    assert params["layout"] == "heatmap"


async def test_export_pi_png_encodes_composition_layout(mock_backend, mock_ctx, patch_get_http_request):
    mock_backend.get(f"/api/v1/pis/{PI_ID}/export/png").mock(
        return_value=httpx.Response(200, content=b"\x89PNG", headers={"content-type": "image/png"})
    )
    await export_pi_png(pi_id=PI_ID, ctx=mock_ctx, layout="composition")
    params = mock_backend.calls.last.request.url.params
    assert params["layout"] == "composition"


async def test_export_pi_png_encodes_selected_options(mock_backend, mock_ctx, patch_get_http_request):
    mock_backend.get(f"/api/v1/pis/{PI_ID}/export/png").mock(
        return_value=httpx.Response(200, content=b"\x89PNG", headers={"content-type": "image/png"})
    )
    await export_pi_png(
        pi_id=PI_ID,
        ctx=mock_ctx,
        show_pi_effort=True,
        show_sprint_effort=True,
        show_swimlane_effort=True,
        show_events=True,
        swimlane_text_center=True,
        show_export_date=True,
    )
    params = mock_backend.calls.last.request.url.params
    assert params["show_pi_effort"] == "true"
    assert params["show_sprint_effort"] == "true"
    assert params["show_swimlane_effort"] == "true"
    assert params["show_events"] == "true"
    assert params["swimlane_text_center"] == "true"
    assert params["show_export_date"] == "true"


async def test_export_pi_png_can_leave_out_event_lines(mock_backend, mock_ctx, patch_get_http_request):
    mock_backend.get(f"/api/v1/pis/{PI_ID}/export/png").mock(
        return_value=httpx.Response(200, content=b"\x89PNG", headers={"content-type": "image/png"})
    )
    await export_pi_png(pi_id=PI_ID, ctx=mock_ctx, show_events=True, show_event_lines=False)
    params = mock_backend.calls.last.request.url.params
    assert params["show_events"] == "true"
    assert params["show_event_lines"] == "false"


# ---------------------------------------------------------------------------
# export_pi_dashboard
# ---------------------------------------------------------------------------

async def test_export_pi_report_team_markdown(mock_backend, mock_ctx, patch_get_http_request):
    route = mock_backend.get(f"/api/v1/pis/{PI_ID}/report").mock(
        return_value=httpx.Response(200, text="# Team Report — PI", headers={"content-type": "text/markdown"})
    )
    result = await export_pi_report(pi_id=PI_ID, ctx=mock_ctx, report_type="team")
    assert result == {"report_markdown": "# Team Report — PI"}
    params = route.calls.last.request.url.params
    assert params["report_type"] == "team"
    assert params["fmt"] == "markdown"


async def test_export_pi_report_team_pdf(mock_backend, mock_ctx, patch_get_http_request):
    pdf = b"%PDF-1.4 team"
    route = mock_backend.get(f"/api/v1/pis/{PI_ID}/report").mock(
        return_value=httpx.Response(200, content=pdf, headers={"content-type": "application/pdf"})
    )
    result = await export_pi_report(pi_id=PI_ID, ctx=mock_ctx, report_type="team", fmt="pdf")
    assert result == {"pdf_base64": base64.b64encode(pdf).decode()}
    assert route.calls.last.request.url.params["fmt"] == "pdf"
    lock_calls = [c for c in mock_backend.calls if "edit-lock" in str(c.request.url)]
    assert lock_calls == []


_DASH_HTML = "<!doctype html><html><body>dashboard</body></html>"


async def test_export_pi_dashboard_returns_html(mock_backend, mock_ctx, patch_get_http_request):
    mock_backend.get(f"/api/v1/pis/{PI_ID}/export/html").mock(
        return_value=httpx.Response(200, text=_DASH_HTML, headers={"content-type": "text/html"})
    )
    result = await export_pi_dashboard(pi_id=PI_ID, ctx=mock_ctx)
    assert result == {"html": _DASH_HTML}


async def test_export_pi_dashboard_defaults(mock_backend, mock_ctx, patch_get_http_request):
    mock_backend.get(f"/api/v1/pis/{PI_ID}/export/html").mock(
        return_value=httpx.Response(200, text=_DASH_HTML, headers={"content-type": "text/html"})
    )
    await export_pi_dashboard(pi_id=PI_ID, ctx=mock_ctx)
    params = mock_backend.calls.last.request.url.params
    assert params["refresh_seconds"] == "0"  # static snapshot by default for MCP clients
    assert params["show_ids"] == "false"


async def test_export_pi_dashboard_encodes_options(mock_backend, mock_ctx, patch_get_http_request):
    mock_backend.get(f"/api/v1/pis/{PI_ID}/export/html").mock(
        return_value=httpx.Response(200, text=_DASH_HTML, headers={"content-type": "text/html"})
    )
    await export_pi_dashboard(pi_id=PI_ID, ctx=mock_ctx, refresh_seconds=30, show_ids=True)
    params = mock_backend.calls.last.request.url.params
    assert params["refresh_seconds"] == "30"
    assert params["show_ids"] == "true"


async def test_export_pi_dashboard_does_not_acquire_lock(mock_backend, mock_ctx, patch_get_http_request):
    mock_backend.get(f"/api/v1/pis/{PI_ID}/export/html").mock(
        return_value=httpx.Response(200, text=_DASH_HTML, headers={"content-type": "text/html"})
    )
    await export_pi_dashboard(pi_id=PI_ID, ctx=mock_ctx)
    lock_calls = [c for c in mock_backend.calls if "edit-lock" in str(c.request.url)]
    assert lock_calls == []


# ---------------------------------------------------------------------------
# export_snapshot_diff
# ---------------------------------------------------------------------------

_DIFF_HTML = "<!doctype html><html><body>diff</body></html>"


async def test_export_snapshot_diff_returns_html(mock_backend, mock_ctx, patch_get_http_request):
    mock_backend.get(f"/api/v1/projects/{PROJECT_ID}/snapshots/diff/html").mock(
        return_value=httpx.Response(200, text=_DIFF_HTML, headers={"content-type": "text/html"})
    )
    result = await export_snapshot_diff(project_id=PROJECT_ID, ctx=mock_ctx)
    assert result == {"html": _DIFF_HTML}
    params = mock_backend.calls.last.request.url.params
    assert params["refresh_seconds"] == "0"


async def test_export_snapshot_diff_passes_snapshot_and_pi(mock_backend, mock_ctx, patch_get_http_request):
    route = mock_backend.get(f"/api/v1/projects/{PROJECT_ID}/snapshots/diff/html").mock(
        return_value=httpx.Response(200, text=_DIFF_HTML, headers={"content-type": "text/html"})
    )
    await export_snapshot_diff(
        project_id=PROJECT_ID, snapshot_id="snap-9", pi_id=PI_ID, ctx=mock_ctx
    )
    url = str(route.calls.last.request.url)
    assert "snapshot_id=snap-9" in url
    assert f"pi_id={PI_ID}" in url


async def test_export_snapshot_diff_does_not_acquire_lock(mock_backend, mock_ctx, patch_get_http_request):
    mock_backend.get(f"/api/v1/projects/{PROJECT_ID}/snapshots/diff/html").mock(
        return_value=httpx.Response(200, text=_DIFF_HTML, headers={"content-type": "text/html"})
    )
    await export_snapshot_diff(project_id=PROJECT_ID, ctx=mock_ctx)
    lock_calls = [c for c in mock_backend.calls if "edit-lock" in str(c.request.url)]
    assert lock_calls == []


async def test_update_sprint_sets_one_teams_available(mock_backend, mock_ctx, patch_get_http_request):
    _lock_mocks(mock_backend)
    dates = mock_backend.patch(f"/api/v1/sprints/{SPRINT_ID}").mock(
        return_value=httpx.Response(200, json=SPRINT_RESP)
    )
    put = mock_backend.put(f"/api/v1/sprints/{SPRINT_ID}/team-available/00000000-0000-0000-0000-0000000000aa").mock(
        return_value=httpx.Response(200, json=SPRINT_RESP)
    )
    await update_sprint(
        sprint_id=SPRINT_ID,
        project_id=PROJECT_ID,
        available=12,
        start_date="2026-01-05",
        team_id="00000000-0000-0000-0000-0000000000aa",
        ctx=mock_ctx,
    )
    assert json.loads(dates.calls.last.request.content) == {"start_date": "2026-01-05"}
    assert json.loads(put.calls.last.request.content) == {"available": 12}
