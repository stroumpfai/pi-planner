"""Tests for get_pi_forecast and save_pi_plan, the MCP side of the PI forecast
modal (spec/pi-plan-baseline.md, Part 2 step 5)."""
import httpx
import pytest
from fastmcp.exceptions import ValidationError as FastMCPValidationError

from mcp_server.tools.projects import save_pi_plan
from mcp_server.tools.read import get_pi_forecast, read_mcp

PI_ID = "5a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8d"
PROJECT_ID = "0b1c2d3e-4f50-4617-8293-a4b5c6d7e8f9"

FORECAST = {
    "pi_id": PI_ID,
    "project_id": PROJECT_ID,
    "pi_state": "in_progress",
    "effort_unit": "SP",
    "last_csv_import_at": "2026-12-08T14:32:00Z",
    "sprints": [
        {"sprint_id": "s1", "sprint_number": 1, "label": "Sprint 1",
         "start_date": "2026-11-02", "end_date": "2026-11-13", "status": "closed"},
        {"sprint_id": "s2", "sprint_number": 2, "label": "Sprint 2",
         "start_date": "2026-11-16", "end_date": "2026-11-27", "status": "running"},
    ],
    "plan": [38.0, None],
    "achieved": [{"achieved": 35.0, "committed": 28.0, "uncommitted": 7.0}, None],
    "teams": [],
    "baseline": None,
}


async def test_get_pi_forecast_returns_the_payload(mock_backend, mock_ctx, patch_get_http_request):
    mock_backend.get(f"/api/v1/pis/{PI_ID}/forecast").mock(
        return_value=httpx.Response(200, json=FORECAST)
    )
    result = await get_pi_forecast(pi_id=PI_ID, ctx=mock_ctx)

    assert result == FORECAST
    # Nulls pass through as nulls: unknown is not zero.
    assert result["plan"][1] is None and result["achieved"][1] is None
    # A read: one GET, no edit lock.
    assert [c.request.method for c in mock_backend.calls] == ["GET"]


async def test_get_pi_forecast_rejects_a_malformed_pi_id(mock_backend, mock_ctx, patch_get_http_request):
    with pytest.raises(FastMCPValidationError, match="pi_id"):
        await read_mcp.call_tool("get_pi_forecast", {"pi_id": "../teams"})
    assert not mock_backend.calls


async def test_save_pi_plan_saves_under_the_edit_lock(mock_backend, mock_ctx, patch_get_http_request):
    acquire = mock_backend.post(f"/api/v1/projects/{PROJECT_ID}/edit-lock/acquire").mock(
        return_value=httpx.Response(200, json={})
    )
    release = mock_backend.post(f"/api/v1/projects/{PROJECT_ID}/edit-lock/release").mock(
        return_value=httpx.Response(200, json={})
    )
    saved = {**FORECAST, "baseline": {"trigger": "resaved", "plan": [38.0, None], "teams": []}}
    save = mock_backend.post(f"/api/v1/pis/{PI_ID}/plan-baseline").mock(
        return_value=httpx.Response(200, json=saved)
    )

    result = await save_pi_plan(pi_id=PI_ID, project_id=PROJECT_ID, ctx=mock_ctx)

    assert result["baseline"]["trigger"] == "resaved"
    assert acquire.called and save.called and release.called
    paths = [c.request.url.path for c in mock_backend.calls]
    assert paths.index(f"/api/v1/pis/{PI_ID}/plan-baseline") < paths.index(
        f"/api/v1/projects/{PROJECT_ID}/edit-lock/release"
    )
