import base64
from typing import Annotated
from urllib.parse import urlencode

from fastmcp import FastMCP, Context
from pydantic import Field

from mcp_server.backend import call_backend, call_backend_raw
from mcp_server.lock import edit_lock

projects_mcp = FastMCP("projects")


@projects_mcp.tool()
async def create_project(
    name: Annotated[str, Field(max_length=255, description="Project name (max 255 chars, must be unique)")],
    ctx: Context,
    description: Annotated[
        str | None,
        Field(default=None, max_length=2000, description="Optional project description (max 2000 chars)"),
    ] = None,
) -> dict:
    """
    Create a new project.

    Projects are the top-level container. After creation, use create_pi to add
    Program Increments and list_features to manage the backlog.
    Returns the new ProjectResponse including system_id needed for all subsequent calls.
    Note: effort_unit defaults to 'pts' and sprints_per_increment to 5; both can be
    changed later with update_project.
    """
    return await call_backend(
                "POST",
        "/api/v1/projects/",
        json={"name": name, "description": description},
    )


@projects_mcp.tool()
async def update_project(
    project_id: Annotated[str, Field(description="Project system_id (UUID)")],
    ctx: Context,
    name: Annotated[
        str | None,
        Field(default=None, max_length=255, description="New project name (max 255 chars)"),
    ] = None,
    description: Annotated[
        str | None,
        Field(default=None, max_length=2000, description="New description (max 2000 chars)"),
    ] = None,
    effort_unit: Annotated[
        str | None,
        Field(default=None, max_length=20, description="Unit label for effort estimates, e.g. 'points', 'days', 'pts'"),
    ] = None,
    sprints_per_increment: Annotated[
        int | None,
        Field(
            default=None, ge=1, le=26,
            description=(
                "How many sprints each new PI of the project gets (1–26; 5 by default). "
                "Existing PIs keep their sprints."
            ),
        ),
    ] = None,
    sprint_length_weeks: Annotated[
        int | None,
        Field(
            default=None, ge=0, le=6,
            description=(
                "Sprint length in weeks (1–6), or 0 for none. With a length, a new PI with a "
                "start date gets its sprint dates filled in, and an added sprint follows on from "
                "the last. Dates already set are never rewritten."
            ),
        ),
    ] = None,
    increment_term: Annotated[
        str | None,
        Field(
            default=None, min_length=1, max_length=20,
            description=(
                "What the project calls one increment in the UI and exports, e.g. 'Quarter'. "
                "Give it with increment_term_plural. 'PI' goes back to the default. Display "
                "only: the tools keep saying PI."
            ),
        ),
    ] = None,
    increment_term_plural: Annotated[
        str | None,
        Field(default=None, min_length=1, max_length=20, description="The plural of increment_term, e.g. 'Quarters'."),
    ] = None,
) -> dict:
    """
    Update project metadata: name, description, effort unit, sprints per PI, sprint
    length and/or what the project calls its increments.

    Acquires the edit lock for the duration of the update.
    Only supply the fields you want to change — unset fields are left as-is.
    Returns the updated ProjectResponse.
    """
    body = {}
    if name is not None:
        body["name"] = name
    if description is not None:
        body["description"] = description
    if effort_unit is not None:
        body["effort_unit"] = effort_unit
    if sprints_per_increment is not None:
        body["sprints_per_increment"] = sprints_per_increment
    if sprint_length_weeks is not None:
        body["sprint_length_weeks"] = sprint_length_weeks or None
    if increment_term is not None or increment_term_plural is not None:
        # The backend refuses one form without the other; "PI" is stored as the default.
        default = increment_term == "PI"
        body["increment_term"] = None if default else increment_term
        body["increment_term_plural"] = None if default else increment_term_plural

    async with edit_lock(project_id):
        return await call_backend("PATCH", f"/api/v1/projects/{project_id}", json=body)


@projects_mcp.tool()
async def export_project(
    project_id: Annotated[str, Field(description="Project system_id (UUID)")],
    ctx: Context,
) -> dict:
    """
    Export the full project as a JSON snapshot.

    Returns a complete export payload (version, exported_at, project with all
    features, PBIs, PIs, swimlines, groups, and sprints).
    This is a read-only operation — no lock is acquired.
    The export format can be re-imported via the backend's import endpoint.
    """
    return await call_backend("GET", f"/api/v1/projects/{project_id}/export")


@projects_mcp.tool()
async def create_snapshot(
    project_id: Annotated[str, Field(description="Project system_id (UUID)")],
    name: Annotated[str, Field(max_length=255, description="User-given name for the snapshot (max 255 chars)")],
    ctx: Context,
) -> dict:
    """
    Capture the full current state of the project under a user-given name, for later restoration.

    Snapshots record everything (PIs, features, PBIs, swimlines, sprints, groups)
    as of the moment they're taken. Use list_snapshots to see existing snapshots
    and restore_snapshot to roll the project back to one of them.
    This does not change project structure — like export_project, no lock is acquired.
    Returns the new snapshot object (system_id, name, created_at, created_by).
    """
    # Trailing slash required: the route is prefix="…/snapshots" + post("/"), so the
    # canonical path ends in "/". Without it the backend 307-redirects the POST and
    # the non-redirect-following client silently drops the write (no snapshot created).
    return await call_backend(
        "POST", f"/api/v1/projects/{project_id}/snapshots/", json={"name": name}
    )


@projects_mcp.tool()
async def restore_snapshot(
    project_id: Annotated[str, Field(description="Project system_id (UUID)")],
    snapshot_id: Annotated[str, Field(description="Snapshot system_id (UUID) — use list_snapshots to find it")],
    ctx: Context,
) -> dict:
    """
    Restore the project to a previously captured snapshot — a heavyweight, destructive operation.

    ⚠️ This OVERWRITES all current PIs, features, PBIs, swimlines, sprints, and
    groups with the data captured in the target snapshot. Anything created or
    changed since that snapshot was taken will be wiped from the project.
    Reassurance: a safety snapshot of the current state is automatically created
    first, so the operation itself is recoverable — you can restore_snapshot back
    to that safety snapshot if needed.
    Acquires the edit lock for the duration of the operation (it rebuilds the
    entire project).
    Returns the updated project object (same shape as update_project/export_project).
    """
    async with edit_lock(project_id):
        return await call_backend(
            "POST", f"/api/v1/projects/{project_id}/snapshots/{snapshot_id}/restore"
        )


@projects_mcp.tool()
async def create_pi(
    project_id: Annotated[str, Field(description="Project system_id (UUID)")],
    name: Annotated[str, Field(max_length=100, description="PI name (max 100 chars)")],
    ctx: Context,
    description: Annotated[
        str | None,
        Field(default=None, max_length=500, description="Optional PI description (max 500 chars)"),
    ] = None,
    state: Annotated[
        str,
        Field(
            default="draft",
            description="Initial PI state: 'draft' (default), 'in_progress', or 'closed'. Only one PI can be 'in_progress' at a time.",
        ),
    ] = "draft",
    start_date: Annotated[
        str | None,
        Field(default=None, description="Start date in ISO 8601 format YYYY-MM-DD"),
    ] = None,
    end_date: Annotated[
        str | None,
        Field(default=None, description="End date in ISO 8601 format YYYY-MM-DD"),
    ] = None,
    iteration_path: Annotated[
        str | None,
        Field(
            default=None,
            max_length=255,
            description=(
                "The Azure DevOps iteration this PI is, e.g. 'Project\\PI 08'. CSV import places "
                "items whose Iteration Path matches it. Unique across the project's PIs and "
                "sprints (409 ITERATION_PATH_TAKEN otherwise)."
            ),
        ),
    ] = None,
    sprint_count: Annotated[
        int | None,
        Field(
            default=None, ge=1, le=26,
            description="How many sprints the PI gets (1–26). Omit to use the project's sprints_per_increment.",
        ),
    ] = None,
    generate_sprint_dates: Annotated[
        bool,
        Field(
            default=True,
            description=(
                "Fill in the sprints' dates from start_date and the project's sprint_length_weeks "
                "(back to back; a blank end_date becomes the last sprint's end). Ignored when "
                "either is missing. Set false to date the sprints by hand."
            ),
        ),
    ] = True,
) -> dict:
    """
    Create a new PI (Program Increment) within a project.

    Automatically creates the PI's sprints — sprint_count of them, or the project's
    sprints_per_increment (5 unless changed) — as sprint_index 0 … n-1 with zero Available.
    When the project has a sprint length and start_date is given, the sprints come dated
    (see generate_sprint_dates); a team serving another project may then refuse the
    dates (409 SPRINT_DATES_MISALIGNED).
    Use update_sprint afterwards to set Available, dates and iteration paths on each sprint.
    Only one PI can be in 'in_progress' state at a time — attempting to create
    a second active PI returns a 409 error.
    Acquires the edit lock for the duration of the operation.
    Returns the new PIResponse including system_id and effort/Available totals.
    """
    body: dict = {"name": name, "state": state}
    if description is not None:
        body["description"] = description
    if start_date is not None:
        body["start_date"] = start_date
    if end_date is not None:
        body["end_date"] = end_date
    if iteration_path is not None:
        body["iteration_path"] = iteration_path
    if sprint_count is not None:
        body["sprint_count"] = sprint_count
    if not generate_sprint_dates:
        body["generate_sprint_dates"] = False

    async with edit_lock(project_id):
        return await call_backend(
             "POST", f"/api/v1/projects/{project_id}/pis", json=body
        )


@projects_mcp.tool()
async def save_pi_plan(
    pi_id: Annotated[str, Field(description="PI system_id (UUID)")],
    project_id: Annotated[str, Field(description="Project system_id (UUID) — needed to acquire the edit lock")],
    ctx: Context,
) -> dict:
    """
    Save a running PI's plan again: "Save plan again" in the PI forecast modal.

    The plan is saved automatically when the PI starts (update_pi state
    'in_progress'). Call this only to re-plan mid-PI: it replaces the saved plan
    — the effort placed per sprint and each team's share, available PD and
    forecast — with the board as it is now, and replaces the plan's project
    snapshot. Only the latest save is kept, with its date and author; there is
    no history. Refused with 409 PI_NOT_STARTED for a draft (its plan is saved
    when it starts) and PI_CLOSED for a closed PI.
    Acquires the edit lock for the duration of the save.
    Returns the PI forecast, same shape as get_pi_forecast, with the new baseline.
    """
    async with edit_lock(project_id):
        return await call_backend("POST", f"/api/v1/pis/{pi_id}/plan-baseline")


@projects_mcp.tool()
async def update_pi(
    pi_id: Annotated[str, Field(description="PI system_id (UUID)")],
    project_id: Annotated[str, Field(description="Project system_id (UUID) — needed to acquire the edit lock")],
    ctx: Context,
    name: Annotated[
        str | None,
        Field(default=None, max_length=100, description="New PI name (max 100 chars)"),
    ] = None,
    description: Annotated[
        str | None,
        Field(default=None, max_length=500, description="New description (max 500 chars)"),
    ] = None,
    state: Annotated[
        str | None,
        Field(
            default=None,
            description="New state: 'draft', 'in_progress', or 'closed'. Closed PIs become read-only.",
        ),
    ] = None,
    start_date: Annotated[
        str | None,
        Field(default=None, description="Start date in ISO 8601 format YYYY-MM-DD"),
    ] = None,
    end_date: Annotated[
        str | None,
        Field(default=None, description="End date in ISO 8601 format YYYY-MM-DD"),
    ] = None,
    iteration_path: Annotated[
        str | None,
        Field(
            default=None,
            max_length=255,
            description=(
                "The Azure DevOps iteration this PI is, e.g. 'Project\\PI 08'. CSV import places "
                "items whose Iteration Path matches it. Unique across the project's PIs and "
                "sprints (409 ITERATION_PATH_TAKEN otherwise). Pass '' to clear."
            ),
        ),
    ] = None,
) -> dict:
    """
    Update PI fields or transition its state.

    Supply only the fields you want to change. State transitions:
    - draft → in_progress: starts the PI (only one can be active at a time), and
      saves its plan: the effort placed per sprint and the team's forecast, with a
      project snapshot of the items (see get_pi_forecast, save_pi_plan)
    - in_progress → closed: closes the PI (makes it read-only permanently)
    - closed → any: not allowed (closed PIs are immutable)
    Acquires the edit lock for the duration of the update.
    Returns the updated PIResponse.
    """
    body: dict = {}
    if name is not None:
        body["name"] = name
    if description is not None:
        body["description"] = description
    if state is not None:
        body["state"] = state
    if start_date is not None:
        body["start_date"] = start_date
    if end_date is not None:
        body["end_date"] = end_date
    if iteration_path is not None:
        body["iteration_path"] = iteration_path

    async with edit_lock(project_id):
        return await call_backend("PATCH", f"/api/v1/pis/{pi_id}", json=body)


@projects_mcp.tool()
async def update_sprint(
    sprint_id: Annotated[str, Field(description="Sprint system_id (UUID)")],
    project_id: Annotated[str, Field(description="Project system_id (UUID) — needed to acquire the edit lock")],
    ctx: Context,
    available: Annotated[
        int | None,
        Field(default=None, ge=0, description="Sprint Available budget in effort units (0 or more)"),
    ] = None,
    start_date: Annotated[
        str | None,
        Field(default=None, description="Sprint start date in ISO 8601 format YYYY-MM-DD"),
    ] = None,
    end_date: Annotated[
        str | None,
        Field(default=None, description="Sprint end date in ISO 8601 format YYYY-MM-DD"),
    ] = None,
    capacity: Annotated[
        int | None,
        Field(default=None, ge=0, description="DEPRECATED alias of 'available'; use 'available'"),
    ] = None,
    team_id: Annotated[
        str | None,
        Field(
            default=None,
            description=(
                "Team system_id (from list_project_teams) whose Available this sets. Needed "
                "when several teams serve the project; with one team or none, leave it out."
            ),
        ),
    ] = None,
    iteration_path: Annotated[
        str | None,
        Field(
            default=None,
            max_length=255,
            description=(
                "The Azure DevOps iteration this sprint is, e.g. 'Project\\PI 08\\Sprint 1'. CSV "
                "import places stories whose Iteration Path matches it in this sprint. Unique "
                "across the project's PIs and sprints (409 ITERATION_PATH_TAKEN otherwise). "
                "Pass '' to clear."
            ),
        ),
    ] = None,
) -> dict:
    """
    Set the Available budget, dates and/or iteration path on a sprint.

    Use list_sprints to find sprint system_ids within a PI.
    Available is a whole number of the project's effort unit and may be 0 —
    a sprint spanning a shutdown genuinely has no budget.
    Supply only the fields you want to change.
    Acquires the edit lock for the duration of the update.
    Returns the updated SprintResponse including current effort and Available.

    **Available may be read-only.** If a team serves this project with a
    conversion factor, Available is derived and writing it here returns 409
    AVAILABLE_IS_DERIVED — change it with push_team_capacity instead, or the next
    push silently reverts what you wrote. Dates stay writable either way, though a
    date breaking sprint alignment with another project the same team serves is
    refused with 409 SPRINT_DATES_MISALIGNED.

    **Available is per team.** On a project several teams serve, each gives the
    sprint its own Available and the sprint's is their sum: pass team_id to say
    whose you are setting (409 AVAILABLE_IS_PER_TEAM without it). A team whose
    Available is derived refuses as above; the others stay writable.

    'capacity' is a deprecated alias of 'available', kept for one release so calls
    written before the rename keep working. Prefer 'available'.
    """
    body: dict = {}
    if available is None:
        available = capacity
    if available is not None:
        body["available"] = available
    if start_date is not None:
        body["start_date"] = start_date
    if end_date is not None:
        body["end_date"] = end_date
    if iteration_path is not None:
        body["iteration_path"] = iteration_path

    async with edit_lock(project_id):
        if team_id is None or "available" not in body:
            return await call_backend("PATCH", f"/api/v1/sprints/{sprint_id}", json=body)
        # A team's Available has its own endpoint; dates and the path go first, so a
        # refused date leaves the budget untouched.
        team_available = {"available": body.pop("available")}
        if body:
            await call_backend("PATCH", f"/api/v1/sprints/{sprint_id}", json=body)
        return await call_backend(
            "PUT", f"/api/v1/sprints/{sprint_id}/team-available/{team_id}", json=team_available
        )


@projects_mcp.tool()
async def add_sprint(
    project_id: Annotated[str, Field(description="Project system_id (UUID) — needed to acquire the edit lock")],
    pi_id: Annotated[str, Field(description="PI system_id (UUID) to add a sprint to")],
    ctx: Context,
) -> dict:
    """
    Append one sprint after the PI's last: the next sprint_index, no iteration
    path, 0 Available. Dated only when the project has a sprint_length_weeks and
    the last sprint has an end date: it then follows on from it. Set the rest
    afterwards with update_sprint.

    Allowed on a draft or in-progress PI, refused on a closed one (403), and past
    26 sprints (422 SPRINT_LIMIT). There is deliberately no tool to remove a
    sprint: a sprint holds placed groups, so taking one away is a human act in
    the web UI, previewed there (ADR 0021).
    Acquires the edit lock. Returns the new SprintResponse.
    """
    async with edit_lock(project_id):
        return await call_backend("POST", f"/api/v1/pis/{pi_id}/sprints")


@projects_mcp.tool()
async def export_pi_csv(
    pi_id: Annotated[str, Field(description="PI system_id (UUID)")],
    ctx: Context,
) -> dict:
    """
    Export a PI's PBIs as a CSV list.

    Returns the CSV content as a plain text string in {"csv": "..."}.
    Columns: pbi_id, pbi_name, pbi_url, feature_id, feature_name, feature_url,
    pi_name, sprint_number, swimlane_name. The two url columns hold work-item
    deep links and are only populated when the project has both a URL and a
    work-item path template configured.
    This is a read-only operation — no lock is acquired.
    Use list_pis first to find the pi_id.
    """
    r = await call_backend_raw("GET", f"/api/v1/pis/{pi_id}/export/csv")
    return {"csv": r.text}


@projects_mcp.tool()
async def export_pi_png(
    pi_id: Annotated[str, Field(description="PI system_id (UUID)")],
    ctx: Context,
    layout: Annotated[str, Field(default="roadmap", description="'roadmap' (swimlane bars), 'list' (PBIs per sprint), 'heatmap' (team × sprint Available grid), 'composition' (team × sprint PBI/bug counts), or 'forecast' (the PI forecast modal's chart and table)")] = "roadmap",
    show_pi_effort: Annotated[bool, Field(default=False, description="Show total effort/Available in the PI title")] = False,
    show_sprint_effort: Annotated[bool, Field(default=False, description="Show effort, Available and ratio bar in each sprint header")] = False,
    show_swimlane_effort: Annotated[bool, Field(default=False, description="Show effort value inside each swimlane bar")] = False,
    show_events: Annotated[bool, Field(default=False, description="Show the timeline band under the sprint header: each PI event at its date, and the holidays that cost the team time (roadmap and list layouts)")] = False,
    show_event_lines: Annotated[bool, Field(default=True, description="With show_events: draw a dashed line from each event down the chart")] = True,
    swimlane_text_center: Annotated[bool, Field(default=False, description="Center swimlane labels inside bars (default: left-aligned)")] = False,
    show_export_date: Annotated[bool, Field(default=False, description="Show export date in the bottom-right corner")] = False,
    split_by_swimline: Annotated[bool, Field(default=False, description="Group each sprint's PBIs under their swimline (list layout)")] = False,
    show_id: Annotated[bool, Field(default=False, description="Prefix each PBI with its [ID] (list layout)")] = False,
    show_forecast_summary: Annotated[bool, Field(default=False, description="Add the summary panel beside the chart: the team, PI forecast, planned, room left and basis (forecast layout)")] = False,
    show_provenance: Annotated[bool, Field(default=True, description="Name each block's source on its header: live, saved when and by whom, last CSV import (forecast layout)")] = True,
) -> dict:
    """
    Export a PI as a PNG image (base64-encoded).

    Returns {"png_base64": "<base64 string>"} — decode and save as a .png file to view.
    The `layout` selects the view: 'roadmap' shows swimlane bars across sprints, 'list'
    lists each sprint's PBIs, 'heatmap' renders a team × sprint grid coloured by Available
    utilization (green/amber/red) — the fastest way to spot over-committed teams — and
    'composition' shows a team × sprint grid of PBI and bug counts (with per-team and
    per-sprint totals), and 'forecast' shows the PI forecast against the plan and what was
    done, sprint by sprint — the same figures as get_pi_forecast, as a chart over a table.
    The forecast needs no swimlanes, so it renders for a PI still being planned.
    Display options default to off, except show_event_lines and show_provenance — enable
    what you need. A layout ignores the options it does not use.
    This is a read-only operation — no lock is acquired.
    Use list_pis first to find the pi_id.
    """
    params = urlencode({
        "layout": layout,
        "show_pi_effort": str(show_pi_effort).lower(),
        "show_sprint_effort": str(show_sprint_effort).lower(),
        "show_swimlane_effort": str(show_swimlane_effort).lower(),
        "show_events": str(show_events).lower(),
        "show_event_lines": str(show_event_lines).lower(),
        "swimlane_text_center": str(swimlane_text_center).lower(),
        "show_export_date": str(show_export_date).lower(),
        "split_by_swimline": str(split_by_swimline).lower(),
        "show_id": str(show_id).lower(),
        "show_forecast_summary": str(show_forecast_summary).lower(),
        "show_provenance": str(show_provenance).lower(),
    })
    r = await call_backend_raw("GET", f"/api/v1/pis/{pi_id}/export/png?{params}")
    return {"png_base64": base64.b64encode(r.content).decode()}


@projects_mcp.tool()
async def export_pi_report(
    pi_id: Annotated[str, Field(description="PI system_id (UUID)")],
    ctx: Context,
    report_type: Annotated[str, Field(default="readiness", description="'readiness' (data-quality checks), 'readout' (planning summary), 'breakdown' (sprint -> feature -> PBI/bug tree), or 'team' (the serving team's members, working days and absences)")] = "readiness",
    fmt: Annotated[str, Field(default="markdown", description="'markdown' or 'pdf'")] = "markdown",
    show_ids: Annotated[bool, Field(default=True, description="Include [user_id] prefixes on item names (ignored by 'team')")] = True,
    show_states: Annotated[bool, Field(default=True, description="Breakdown report only: show each item's State")] = True,
    include_unplaced: Annotated[bool, Field(default=True, description="Breakdown report only: include items not placed in a sprint")] = True,
) -> dict:
    """
    Export a management report for a PI.

    Four report types:
    - 'readiness': a data-quality checklist (unestimated PBIs, over-capacity sprints,
      features with no PBIs, unplaced PBIs, orphaned items, duplicate/invalid user IDs).
    - 'readout': an end-of-planning summary (dates, per-team committed load, sprint
      Available, over-capacity warnings, and the milestone timeline).
    - 'breakdown': a hierarchical listing of the PI's contents — one section per sprint
      (with its dates), then each feature, then a table of its PBIs and bugs. The
      show_ids and show_states flags add or remove the ID and State columns; when
      include_unplaced is true a trailing "Not placed in a sprint" section lists items
      and features that have no sprint.
    - 'team': the people delivering the PI — the team assigned to the PI's project,
      over the PI's sprints. A roster (role, organisation, active dates, whether they
      count towards capacity, h/day, focus), each member's working days, and absences:
      per sprint "absent / working" days, then each member's absences. Leave is shown
      only as "Absent" — absence labels are never included — while public holidays from
      the team's enabled calendars show their name. A project with no team gets a
      one-line report saying so.

    For fmt='markdown' returns {"report_markdown": "..."} (ready to read/paste).
    For fmt='pdf' returns {"pdf_base64": "<base64 string>"} — decode and save as a .pdf.
    This is a read-only operation — no lock is acquired. Use list_pis first to find the pi_id.
    """
    params = urlencode({
        "report_type": report_type,
        "fmt": fmt,
        "show_ids": str(show_ids).lower(),
        "show_states": str(show_states).lower(),
        "include_unplaced": str(include_unplaced).lower(),
    })
    r = await call_backend_raw("GET", f"/api/v1/pis/{pi_id}/report?{params}")
    if fmt == "pdf":
        return {"pdf_base64": base64.b64encode(r.content).decode()}
    return {"report_markdown": r.text}


@projects_mcp.tool()
async def export_pi_dashboard(
    pi_id: Annotated[str, Field(description="PI system_id (UUID)")],
    ctx: Context,
    refresh_seconds: Annotated[int, Field(default=0, ge=0, le=3600, description="Auto-refresh interval in seconds when the page is opened in a browser; 0 disables it")] = 0,
    show_ids: Annotated[bool, Field(default=False, description="Include [user_id] prefixes on item names")] = False,
) -> dict:
    """
    Export a live, self-contained HTML dashboard for a PI.

    Bundles the glanceable planning views into one page: Available gauges per sprint,
    the Available-vs-load heatmap (team × sprint, coloured green/amber/red), the
    backlog-composition grid (PBI/bug counts per team × sprint), and a milestone
    timeline. The HTML inlines all CSS/JS and makes no external calls, so it can be
    saved and opened directly or embedded anywhere.

    Returns {"html": "<!doctype html>..."}. `refresh_seconds` only matters when the
    page is opened in a browser (it re-fetches itself on that interval); leave it 0
    for a static snapshot. This is a read-only operation — no lock is acquired.
    Use list_pis first to find the pi_id. See also the dashboard://pi/{pi_id} resource.
    """
    params = urlencode({
        "refresh_seconds": refresh_seconds,
        "show_ids": str(show_ids).lower(),
    })
    r = await call_backend_raw("GET", f"/api/v1/pis/{pi_id}/export/html?{params}")
    return {"html": r.text}


@projects_mcp.tool()
async def export_snapshot_diff(
    project_id: Annotated[str, Field(description="Project system_id (UUID)")],
    ctx: Context,
    snapshot_id: Annotated[
        str | None,
        Field(default=None, description="Snapshot system_id to compare against; omit for the latest snapshot"),
    ] = None,
    pi_id: Annotated[
        str | None,
        Field(default=None, description="Optional: scope the diff to a single PI (system_id)"),
    ] = None,
    refresh_seconds: Annotated[int, Field(default=0, ge=0, le=3600, description="Auto-refresh interval in seconds when the page is opened in a browser; 0 disables it")] = 0,
) -> dict:
    """
    Export a self-contained HTML page of the snapshot diff (twin of diff_snapshot).

    Renders the same delta that diff_snapshot returns as JSON — added/removed/changed
    per entity type with field-level from → to deltas and an effort headline — as a
    single page with all CSS/JS inlined and no external calls, so it can be saved and
    opened directly. Compares against the latest snapshot unless snapshot_id is given;
    pass pi_id to scope to one PI.

    Returns {"html": "<!doctype html>..."}. `refresh_seconds` only matters in a
    browser. Read-only — no lock. See also the snapshot-diff://project/{project_id}
    resource for the latest whole-project diff.
    """
    params: dict = {"refresh_seconds": refresh_seconds}
    if snapshot_id:
        params["snapshot_id"] = snapshot_id
    if pi_id:
        params["pi_id"] = pi_id
    r = await call_backend_raw(
        "GET", f"/api/v1/projects/{project_id}/snapshots/diff/html?{urlencode(params)}"
    )
    return {"html": r.text}
