from datetime import date
from typing import Annotated

from fastmcp import FastMCP, Context
from pydantic import Field

from mcp_server.backend import call_backend

read_mcp = FastMCP("read")

_UUID_RE = r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"


@read_mcp.tool()
async def list_projects(ctx: Context) -> dict:
    """
    List all projects.

    Call this first to discover available projects and get their system_id values,
    which are needed for all subsequent project-scoped calls.
    Returns a list of ProjectResponse objects with system_id, name, description,
    effort_unit, the sprint cadence (sprints_per_increment, sprint_length_weeks),
    what the project calls its increments (increment_term and increment_term_plural;
    null means "PI"/"PIs") and timestamps.
    """
    return await call_backend("GET", "/api/v1/projects/")


@read_mcp.tool()
async def get_project(
    project_id: Annotated[str, Field(description="Project system_id (UUID)")],
    ctx: Context,
) -> dict:
    """
    Get a single project by ID.

    Returns name, description, effort_unit, the sprint cadence
    (sprints_per_increment, sprint_length_weeks), what the project calls its
    increments (increment_term and increment_term_plural; null means "PI"/"PIs"
    — say that word to people, though the tools keep saying PI) and timestamps.
    Use list_projects first to find the correct project_id.
    """
    return await call_backend("GET", f"/api/v1/projects/{project_id}")


@read_mcp.tool()
async def list_pis(
    project_id: Annotated[str, Field(description="Project system_id (UUID)")],
    ctx: Context,
) -> dict:
    """
    List all PIs (Program Increments) for a project.

    Returns each PI with total_effort and total_available summaries, state
    (draft | in_progress | closed), date ranges, and iteration_path — the Azure
    DevOps iteration CSV import matches (null when not mapped). Use get_pi for detailed
    sprint-level breakdown of a single PI.
    """
    return await call_backend("GET", f"/api/v1/projects/{project_id}/pis")


@read_mcp.tool()
async def get_pi(
    pi_id: Annotated[str, Field(description="PI system_id (UUID)")],
    ctx: Context,
) -> dict:
    """
    Get a single PI with effort and Available summary.

    Returns state, dates, iteration_path (the Azure DevOps iteration CSV import
    matches; null when not mapped), total_effort (sum of all PBI efforts in this
    PI), and total_available (sum of sprint Available budgets).
    Use list_pis first to find the pi_id.
    """
    return await call_backend("GET", f"/api/v1/pis/{pi_id}")


@read_mcp.tool()
async def list_sprints(
    pi_id: Annotated[str, Field(description="PI system_id (UUID)")],
    ctx: Context,
) -> dict:
    """
    List all sprints in a PI with their effort totals and Available budget.

    Returns the PI's sprints (sprint_index 0 … n-1; a PI has 5 by default but may
    have more or fewer) each with available, current effort,
    optional date range, and iteration_path (the Azure DevOps iteration CSV
    import matches; null when not mapped). Use this to understand utilisation before
    assigning PBIs to sprints.

    On a project teams serve, `available` is the sum of what each team gives and
    `team_available` lists them: per team its name, Available, the effort of the
    items it owns in the sprint (`load`), and when it was last pushed.
    `unowned_load` is the effort of items no team owns.
    """
    return await call_backend("GET", f"/api/v1/pis/{pi_id}/sprints")


@read_mcp.tool()
async def list_swimlines(
    pi_id: Annotated[str, Field(description="PI system_id (UUID)")],
    ctx: Context,
) -> dict:
    """
    List all swimlines in a PI with effort per swimline.

    Swimlines are horizontal rows on the PI board, each representing a team or
    value stream. Returns system_id, name, order_index, effort, and available.
    Use get_edit_lock_status before creating or reordering swimlines.
    """
    return await call_backend("GET", f"/api/v1/pis/{pi_id}/swimlines")


@read_mcp.tool()
async def list_states(
    project_id: Annotated[str, Field(description="Project system_id (UUID)")],
    ctx: Context,
) -> dict:
    """
    List the project's State Lists — the labels its work items can carry.

    Each project has three independent lists keyed by item_type: 'feature', 'story',
    and 'bug'. They start empty and are populated by CSV import (from the file's State
    column), from the States editor in the web UI, or with create_state. Returns
    system_id, item_type, value, position and category for every entry, ordered by
    item type then position.
    `category` is 'not_started', 'in_progress', 'done' or null (uncategorised). 'done'
    is what makes a story or bug count as completed for velocity; the others are
    informational. It is declared by the user, never inferred from the State's wording
    — a State named 'Done' may well be null. Change it with set_state_category.
    Call this before setting `state` on create_feature, update_feature, create_pbi, or
    update_pbi — those tools reject names that are not already in the matching list —
    and before rename_state, reorder_states or delete_state, which take system_ids.
    """
    return await call_backend("GET", f"/api/v1/projects/{project_id}/states/")


@read_mcp.tool()
async def list_features(
    project_id: Annotated[str, Field(description="Project system_id (UUID)")],
    ctx: Context,
) -> dict:
    """
    List all features for a project.

    Returns features from both the backlog (location='backlog') and those
    assigned to PIs (location='pi'). Each feature includes system_id, user_id
    (the business ID shown as [101] in the UI), title, effort, and PI/swimline
    assignment.
    """
    return await call_backend("GET", f"/api/v1/projects/{project_id}/features")


@read_mcp.tool()
async def get_feature(
    feature_id: Annotated[str, Field(description="Feature system_id (UUID)")],
    ctx: Context,
) -> dict:
    """
    Get a single feature with full detail.

    Returns title, user_id (the business ID), description, effort (sum of child
    PBI efforts), location, and PI/swimline assignment.
    Use list_features first to find the feature_id.
    """
    return await call_backend("GET", f"/api/v1/features/{feature_id}")


@read_mcp.tool()
async def list_pbis(
    project_id: Annotated[str, Field(description="Project system_id (UUID)")],
    ctx: Context,
    feature_id: Annotated[
        str | None,
        Field(default=None, description="Optional: filter PBIs by feature system_id (UUID)"),
    ] = None,
) -> dict:
    """
    List PBIs (Product Backlog Items) for a project.

    Pass feature_id to filter to a specific feature's PBIs.
    Returns sprint assignment, effort, group_id, and location for each PBI.
    Use this before propose_pbi_sprint_plan to understand current assignments.
    """
    params: dict = {}
    if feature_id:
        params["feature_id"] = feature_id
    return await call_backend(
         "GET", f"/api/v1/projects/{project_id}/pbis", params=params
    )


@read_mcp.tool()
async def list_groups(
    swimline_id: Annotated[str, Field(description="Swimline system_id (UUID)")],
    ctx: Context,
) -> dict:
    """
    List all groups in a swimline.

    Groups are containers for PBIs within a swimline, optionally assigned to a
    sprint. Returns system_id, name, feature_system_id, sprint_index, and
    order_index. Use list_swimlines first to obtain the swimline_id.
    """
    return await call_backend("GET", f"/api/v1/swimlines/{swimline_id}/groups")


@read_mcp.tool()
async def list_snapshots(
    project_id: Annotated[str, Field(description="Project system_id (UUID)")],
    ctx: Context,
) -> dict:
    """
    List available named snapshots for a project.

    Snapshots are point-in-time captures of a project's full state (PIs,
    features, PBIs, swimlines, sprints, groups), created via create_snapshot.
    Returns each snapshot's system_id, name, created_at, and created_by —
    the system_id can be passed to restore_snapshot to roll the project back
    to that captured state. `pi_plan_of` names the PI whose saved plan holds the
    snapshot (taken when the PI started, or by save_pi_plan); null otherwise.
    """
    # Trailing slash is required: this collection route is registered as
    # prefix="…/snapshots" + get("/"), so the canonical path ends in "/". Omitting
    # it triggers a 307 redirect that the httpx client does not follow.
    return await call_backend("GET", f"/api/v1/projects/{project_id}/snapshots/")


@read_mcp.tool()
async def diff_snapshot(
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
) -> dict:
    """
    Diff the current project state against a snapshot ("what changed since?").

    Compares the live plan to a baseline snapshot (the latest one unless you pass
    snapshot_id) and returns what was added, removed, and changed per entity type
    (features, pbis, pis, swimlines, sprints, groups, events), each 'changed' item
    listing the specific fields that moved (from → to). Also returns a 'summary'
    with counts and a total-effort delta, and a 'narrative' — a compact
    human-readable rundown suitable to show the user.

    Pass pi_id to focus on one PI; items pulled into or pushed out of that PI still
    appear. Read-only, no lock. Use list_snapshots to find snapshot_id values.
    Ideal at the end of a planning session: call this to review the delta, then
    create_snapshot to capture the new baseline.
    """
    params: dict = {}
    if snapshot_id:
        params["snapshot_id"] = snapshot_id
    if pi_id:
        params["pi_id"] = pi_id
    return await call_backend(
        "GET", f"/api/v1/projects/{project_id}/snapshots/diff", params=params
    )


@read_mcp.tool()
async def list_pi_events(
    pi_id: Annotated[str, Field(description="PI system_id (UUID)")],
    ctx: Context,
) -> dict:
    """
    List all events (milestone markers) for a PI, ordered by event_date ascending.

    Returns each event's system_id, name, event_date, color, description (notes, or
    null), and timestamps. Use the system_id with update_pi_event or delete_pi_event.
    Colours: 'blue', 'green', 'orange', 'red', 'purple', 'gray'.
    """
    return await call_backend("GET", f"/api/v1/pis/{pi_id}/events")


@read_mcp.tool()
async def get_edit_lock_status(
    project_id: Annotated[str, Field(description="Project system_id (UUID)")],
    ctx: Context,
) -> dict:
    """
    Check the current edit lock state for a project.

    Returns is_locked (bool), locked_by_username, locked_at, and expires_at.
    Returns {"is_locked": false} when no lock is held.
    Call this before any write tool if you want to check availability first,
    especially before starting a compound workflow that will hold the lock for
    multiple operations.
    """
    return await call_backend("GET", f"/api/v1/projects/{project_id}/edit-lock")


# --- Teams -----------------------------------------------------------------
# Teams are a top-level container like projects, so they are addressed by
# system_id, not by name: list_teams is the one call that discovers them, exactly
# as list_projects does. (Name resolution — resolve_state_id in states.py — is for
# records *inside* a container the agent has already identified.)


@read_mcp.tool()
async def list_project_teams(
    project_id: Annotated[str, Field(description="Project system_id (UUID)")],
    ctx: Context,
) -> dict:
    """
    List the teams serving a project.

    Several teams can serve one project. Returns {"items": [...]}, each with team_id, name,
    the period it serves the project (active_from / active_to), is_default (the
    team owning every item nothing else claims), area_paths (an item whose Area
    Path is one of them, or below one, belongs to that team) and
    available_source. Use the team_id as the owner of a feature or PBI
    (create_feature, update_pbi …) and to set a team's Available on a sprint.
    """
    return await call_backend("GET", f"/api/v1/projects/{project_id}/teams")


@read_mcp.tool()
async def list_teams(ctx: Context) -> dict:
    """
    List all teams.

    Call this first to discover teams and their system_id values, which every
    other team call needs. Returns each team with name, description,
    normal_day_hours (the divisor turning hours into person-days), member_count,
    project_ids (the projects this team serves), project_shares, member_loads
    (each counting member's summed share across the projects that count them —
    over 100 means that person is over-allocated; also in days_per_week against
    contracted_days, with remaining_days = what the member's fixed shares leave),
    project_share_days for shares entered in days, remaining_project_id (the
    project taking whatever the others leave, if any), and timestamps.
    Teams are not planning items: there is no user-facing id beside system_id.
    """
    return await call_backend("GET", "/api/v1/teams")


@read_mcp.tool()
async def get_team(
    team_id: Annotated[str, Field(description="Team system_id (UUID) — from list_teams")],
    ctx: Context,
) -> dict:
    """
    Get a single team by ID.

    Returns name, description, normal_day_hours, member_count, project_ids and
    timestamps. Use list_teams first to find the team_id.
    """
    return await call_backend("GET", f"/api/v1/teams/{team_id}")


@read_mcp.tool()
async def list_members(
    team_id: Annotated[str, Field(description="Team system_id (UUID) — from list_teams")],
    ctx: Context,
    as_of: Annotated[
        str | None,
        Field(
            default=None,
            description=(
                "Show each member's working pattern as it stands on this date "
                "(YYYY-MM-DD). Defaults to today."
            ),
        ),
    ] = None,
) -> dict:
    """
    List a team's members, with the working pattern in force on a given date.

    Members are the people capacity is computed from. Each carries name, role and
    organisation (free text, never computed on), active_from / active_to (their
    membership window — half-days outside it count for nothing), order_index,
    counts_towards_capacity (false for someone tracked for their absences only —
    their capacity is shown but never totalled or pushed), and:

    - effective_version: the working pattern in force on `as_of` — 14 half-day
      booleans (mon_am … sun_pm), hours_per_day, focus, and the effective_from
      date it started applying from.
    - version_dates: every date this member's contract changed on.
    - absence_count / meeting_count: what deleting them would take with them.

    A member always has at least one version, and the earliest extends backwards
    without limit, so every date resolves. Pass `as_of` to see a past or future
    contract — the same member reads differently before and after a change.
    Use the `name` values here for the member_name argument of the write tools.
    """
    params = {"as_of": as_of} if as_of else None
    return await call_backend("GET", f"/api/v1/teams/{team_id}/members", params=params)


@read_mcp.tool()
async def list_absences(
    team_id: Annotated[str, Field(description="Team system_id (UUID) — from list_teams")],
    ctx: Context,
    date_from: Annotated[
        str | None,
        Field(
            default=None,
            description=(
                "Expand occurrences from this date (YYYY-MM-DD). Defaults to the start "
                "of the current month."
            ),
        ),
    ] = None,
    date_to: Annotated[
        str | None,
        Field(
            default=None,
            description="Expand occurrences up to this date (YYYY-MM-DD). Defaults to a year out.",
        ),
    ] = None,
    member_id: Annotated[
        str | None, Field(default=None, description="Only this member's absences")
    ] = None,
) -> dict:
    """
    List a team's absences, with the days each one actually covers.

    Every rule the team holds is returned; only the **occurrences** are windowed.
    A rule with no occurrence in the window still appears with an empty
    `occurrences` list — it exists, it is simply not in view.

    Each absence carries its schedule rule (kind, dates, weekday, halves,
    interval_weeks), a plain-language `summary` of it, the expanded occurrences
    inside the window, and the `etag` a write must quote.

    Absences reduce contracted half-days before focus. Overlaps count **once**,
    and an absence on a half-day the member does not work has no effect. There is
    no absence category, and `label` is never interpreted.
    Recurring entries have no per-occurrence exceptions: an occurrence you see
    here can only be removed by changing or deleting the whole series.
    """
    params = {}
    if date_from:
        params["from"] = date_from
    if date_to:
        params["to"] = date_to
    if member_id:
        params["member_id"] = member_id
    return await call_backend("GET", f"/api/v1/teams/{team_id}/absences", params=params or None)


@read_mcp.tool()
async def list_meetings(
    team_id: Annotated[str, Field(description="Team system_id (UUID) — from list_teams")],
    ctx: Context,
    date_from: Annotated[
        str | None,
        Field(
            default=None,
            description=(
                "Expand occurrences from this date (YYYY-MM-DD). Defaults to the start "
                "of the current month."
            ),
        ),
    ] = None,
    date_to: Annotated[
        str | None,
        Field(
            default=None,
            description="Expand occurrences up to this date (YYYY-MM-DD). Defaults to a year out.",
        ),
    ] = None,
) -> dict:
    """
    List a team's meetings, with who attends and the days each one falls on.

    A meeting is **one row with an attendee set**, and a recurring one is one row
    rather than one per occurrence — a daily stand-up is one weekly rule per
    weekday. Every rule the team holds is returned; only the **occurrences** are
    windowed, so a meeting outside the window still appears with an empty
    `occurrences` list.

    Each meeting carries its schedule rule (kind, dates, weekday, interval_weeks,
    and for sprint-relative rules sprint_day / sprint_offset / skip_sprint_days),
    with `skipped` listing the occurrences a sprint-change skip dropped,
    a plain-language `summary`, the `half` an occurrence starts in,
    `duration_minutes`, `member_ids` for the attendees, `order_index` (the team's
    own column order in the Meetings view), and the `etag` a write must quote.

    What a meeting costs is not simply its length: it consumes from the half it
    starts in, spills into the rest of that day, and stops at the hours that
    survived absences. Meetings are subtracted **before** focus.
    """
    params = {}
    if date_from:
        params["from"] = date_from
    if date_to:
        params["to"] = date_to
    return await call_backend("GET", f"/api/v1/teams/{team_id}/meetings", params=params or None)


@read_mcp.tool()
async def get_team_capacity(
    team_id: Annotated[str, Field(description="Team system_id (UUID) — from list_teams")],
    ctx: Context,
    date_from: Annotated[
        str | None,
        Field(default=None, description="Only sprints ending on or after this date (YYYY-MM-DD)"),
    ] = None,
    date_to: Annotated[
        str | None,
        Field(default=None, description="Only sprints starting on or before this date (YYYY-MM-DD)"),
    ] = None,
) -> dict:
    """
    Compute a team's capacity per member, per sprint.

    The sprint calendar is made of the sprints of the projects the team serves
    at each date (aligned across projects served together). A team serving no
    project has no calendar and returns no sprints rather than inventing months;
    `unserved` lists spans inside the calendar where it serves no project.

    Per project: `coverage` per sprint is "full", "part" (served for only some
    of its days — the figure counts those) or "none" (not fed by the team then;
    PD null). An allocation can change on a date, and `allocation_counts` says
    how many versions a sprint's figure is made of. The share fields describe the
    allocation in force today; `shares_shown` lists the shares the returned
    sprints are counted with (each from the first returned day it holds) —
    quote those when describing the figures, not today's.

    Each cell is the chain from spec §5.4 in order: contracted half-days →
    absences → meetings → focus → ÷ normal_day_hours. A person-day is the team's
    normal_day_hours of work for everyone, never the member's own day, so a
    6 h/day part-timer's full day is 0.75 PD.
    A sprint missing either date returns **null**, not 0 — unknown and empty are
    different, and a zero would read as a team that does no work.
    `present_days` answers a different question from `person_days`: someone can be
    around for 9 days and contribute 6.3 PD.
    `absent_half_days` counts every contracted half-day removed, public holidays
    included; `holiday_half_days` (and `holiday_hours`) is the part the team's
    enabled holiday calendars removed. Where a holiday and leave overlap, the half
    counts once, as holiday.
    A member row with counts_towards_capacity=false is someone tracked for their
    absences only: their cells are computed, but the team row and every project
    row leave them out.

    Also returns one row per served project with the share-adjusted PD, the value
    in that project's own effort unit, and — for `factor` projects — the integer a
    push would write. A project row with all_members=false counts only the members
    whose system_id is in its member_ids (match them against the member rows): its
    PD is theirs × the share, not the team's. A share is share_pct, or share_days
    (days a week of each member's own contract) when set; member_shares lists
    members with a share of their own. A row with remaining=true takes what the
    team's other projects leave of each member, and its share is not read.
    Reading this changes nothing:
    capacity reaches a project only through an explicit push.
    """
    params = {}
    if date_from:
        params["from"] = date_from
    if date_to:
        params["to"] = date_to
    return await call_backend("GET", f"/api/v1/teams/{team_id}/capacity", params=params or None)


@read_mcp.tool()
async def preview_team_capacity(
    team_id: Annotated[str, Field(description="Team system_id (UUID) — from list_teams")],
    project_id: Annotated[str, Field(description="Project system_id (UUID) this team serves")],
    ctx: Context,
    date_from: Annotated[
        str | None,
        Field(default=None, description="Only sprints ending on or after this date (YYYY-MM-DD)"),
    ] = None,
    date_to: Annotated[
        str | None,
        Field(default=None, description="Only sprints starting on or before this date (YYYY-MM-DD)"),
    ] = None,
) -> dict:
    """
    Show what pushing this team's capacity would write into one project's sprints.

    The review step of the update flow. Nothing is written — the push itself is a
    separate, explicit act — but this is the same computation the push runs, over
    **this project's own sprint calendar**, so the rows name the sprints that
    would actually change. (The Capacity view counts in the team calendar
    instead; the two agree where alignment holds.) Sprints outside the period
    the team serves the project are not listed — a push leaves them alone — and
    a sprint the period ends inside counts its served days only (coverage "part").
    Only sprints of a `draft` or `in_progress` PI appear: a closed PI keeps the
    numbers it was closed with, so listing it would invite the question of why it
    did not move.

    Per sprint it returns the label, the dates, the Available this team gives the
    sprint now (other teams serving the project have their own), the value the team's capacity produces (PD → the project's unit), and the
    integer that value rounds to — half-up, per sprint independently, which is the
    single rounding in the whole chain.
    `proposed_available` is null for a sprint without both dates, and the whole
    preview is empty of proposals when the project's available_source is `manual`:
    nothing is meant to flow into a manual project. Switch it to `factor` with
    update_assignment first, and set units_per_pd — a wrong factor shows up here
    as visibly wrong integers, which is the point of previewing.

    Reads the project rather than the team, so it needs edit rights on it and
    fails with 409 while another user holds its edit lock.
    """
    params = {}
    if date_from:
        params["from"] = date_from
    if date_to:
        params["to"] = date_to
    params["team_id"] = team_id
    preview = await call_backend(
        "GET",
        f"/api/v1/projects/{project_id}/team-capacity/preview",
        params=params,
    )

    if preview["team_id"] != team_id:
        raise ValueError(
            f"Project {project_id} is served by team {preview['team_name']} "
            f"({preview['team_id']}), not by team {team_id}. "
            "Assign it with assign_project first."
        )

    return {
        "team_id": preview["team_id"],
        "team_name": preview["team_name"],
        "project_id": preview["project_id"],
        "project_name": preview["project_name"],
        "effort_unit": preview["effort_unit"],
        "share_pct": preview["share_pct"],
        "share_days": preview.get("share_days"),
        "remaining": preview.get("remaining", False),
        "all_members": preview.get("all_members", True),
        "member_names": preview.get("member_names", []),
        "available_source": preview["available_source"],
        "units_per_pd": preview["units_per_pd"],
        "changed_count": preview["changed_count"],
        "total_delta": preview["total_delta"],
        "sprints": [
            {
                "sprint_id": row["sprint_id"],
                "label": row["label"],
                "pi_name": row["pi_name"],
                "pi_state": row["pi_state"],
                "start_date": row["start_date"],
                "end_date": row["end_date"],
                "current_available": row["current_available"],
                "team_person_days": row["team_person_days"],
                "share_adjusted_person_days": row["share_adjusted_person_days"],
                "in_project_units": row["in_project_units"],
                "proposed_available": row["proposed_available"],
                "delta": row["delta"],
            }
            for row in preview["sprints"]
        ],
    }


@read_mcp.tool()
async def get_team_achievement(
    team_id: Annotated[
        str, Field(pattern=_UUID_RE, description="Team system_id (UUID) — from list_teams")
    ],
    ctx: Context,
    date_from: Annotated[
        date | None,
        Field(default=None, description="Only sprints ending on or after this date (YYYY-MM-DD)"),
    ] = None,
    date_to: Annotated[
        date | None,
        Field(default=None, description="Only sprints starting on or before this date (YYYY-MM-DD)"),
    ] = None,
) -> dict:
    """
    Report what a team achieved, per served project, per sprint — "how did we do".

    The counterpart of get_team_capacity: the same team, the same sprint columns
    (the team calendar), and every per-sprint list is positional over
    `sprints`. Reading this changes nothing.

    Per project, in the project's own effort unit:
    - `effort`: points of the stories and bugs placed in the project's sprint on
      the column's dates, whatever their State. What the plan said. It splits
      into `committed` (stories flagged Committed; bugs never are) and
      `uncommitted` (the rest).
    - `achieved`: points whose `completed_on` falls in the column's dates. What
      happened: the sprint's velocity.
    - `pd_given`: PD of the members the project counts, each × their share.
    - The forecast, averaged over the team's last `forecast_sprints` sprints
      (a team setting, 1-12): `avg_capacity` (PD), `avg_velocity` (over the
      `measured` sprints only: ended, with achieved above 0; otherwise the
      previous sprint's average carries), `planning_factor` = avg_velocity ÷
      avg_capacity in units per PD, and `predicted_velocity` = pd_given × the
      previous sprint's planning_factor. A date window never changes them.
    Team row, in PD: `available_pd` (the Capacity view's total), `effort_pd` and
    `achieved_pd` (Σ effort or achieved ÷ units_per_pd), `realised_of_effort` =
    achieved_pd ÷ effort_pd (how much of the plan got done) and `realised` =
    achieved_pd ÷ available_pd (the measured velocity over the typed factor).

    **Null means unknown, never zero**: an undated sprint, an item type whose
    State list has no done-category State (named in
    `item_types_without_done_state`), no project sprint on the column's dates
    (effort and its split only), or 0 PD given. Do not report a null as 0.
    A project with `in_pd_total` false (a `manual` assignment, whose factor is an
    unset default) keeps its own rows but is excluded from the team PD total.

    Footers per project: `outside_calendar_points` (completed in no sprint) and
    `done_undated_count` (in a done State with no completion date — counted
    nowhere). A completion date is recorded when an item enters a done-category
    State, or comes from a CSV Closed Date; set categories with set_state_category.
    """
    params = {}
    if date_from:
        params["from"] = date_from.isoformat()
    if date_to:
        params["to"] = date_to.isoformat()
    return await call_backend(
        "GET", f"/api/v1/teams/{team_id}/achievement", params=params or None
    )


@read_mcp.tool()
async def get_pi_forecast(
    pi_id: Annotated[str, Field(pattern=_UUID_RE, description="PI system_id (UUID) — from list_pis")],
    ctx: Context,
) -> dict:
    """
    Report one PI's forecast against its plan, sprint by sprint — "can we make it,
    and did we". What the PI forecast modal shows. Reading this changes nothing.

    Every per-sprint list is positional over `sprints`; each sprint has a
    `status`: `closed` (its last day is past), `running` or `future`. Figures are
    in the project's `effort_unit`, PD in person-days.
    - `plan`: effort of the stories and bugs placed in each sprint, live. Null
      where nothing is placed.
    - `achieved`: per closed sprint, `achieved` (completed inside the sprint's
      dates), split into `committed` (stories flagged Committed) and
      `uncommitted`. Null for a sprint that is not closed.
    - `teams`: per team serving the project (one at most today), `live` figures
      per sprint — `share_pct` (or `share_days`, or `remaining`), `available_pd`,
      `forecast` (predicted velocity) — and the `basis` the next forecast stands
      on (`avg_capacity`, `avg_velocity`, `planning_factor` over the team's
      `forecast_sprints`). Empty when no team serves the project.
    - `baseline`: the plan saved when the PI started, or saved again since
      (`trigger`: `pi_started` | `resaved`; `saved_at`, `saved_by`), with its
      `plan` and each team's saved share, available PD and forecast. Null when
      the PI was never saved. Only the latest save is kept.
    - `last_csv_import_at`: when the project's last CSV import was applied — how
      current the achieved figures are.

    Load = plan ÷ saved forecast. **Null means unknown, never zero**: do not
    report a null as 0.
    """
    return await call_backend("GET", f"/api/v1/pis/{pi_id}/forecast")


# ── Shared holiday calendars (spec/public-holidays.md §9.3) ──────────────────


@read_mcp.tool()
async def list_holiday_calendars(ctx: Context) -> dict:
    """
    List the shared holiday calendars, with how many holidays each holds, the
    years they span, and the teams that have each one enabled.

    A calendar belongs to no team; teams enable the calendars whose holidays they
    observe, and those holidays remove capacity like absences do.
    """
    return await call_backend("GET", "/api/v1/holiday-calendars")


@read_mcp.tool()
async def get_holiday_calendar(
    calendar: Annotated[str, Field(description="Holiday calendar name, as list_holiday_calendars reports it")],
    ctx: Context,
    year: Annotated[int | None, Field(default=None, description="Only holidays touching this year")] = None,
) -> dict:
    """
    One holiday calendar with its holidays (each a dated range with halves),
    their `etag`, and the days anyone works them (`exception_days`).

    An unknown name is rejected with the list of calendars that exist.
    """
    from mcp_server.tools.holidays import resolve_calendar

    current = await resolve_calendar(calendar)
    params = {"year": year} if year is not None else None
    return await call_backend("GET", f"/api/v1/holiday-calendars/{current['system_id']}", params=params)


@read_mcp.tool()
async def list_team_holidays(
    team_id: Annotated[str, Field(description="Team system_id (UUID) — from list_teams")],
    ctx: Context,
    date_from: Annotated[str | None, Field(default=None, description="From this date (YYYY-MM-DD)")] = None,
    date_to: Annotated[str | None, Field(default=None, description="Up to this date (YYYY-MM-DD)")] = None,
) -> dict:
    """
    The public holidays a team observes in a window: the entries of its enabled
    calendars, each with the days and halves it covers and the members who work
    it (exceptions). `enabled_calendar_ids` lists the calendars switched on.
    """
    params = {}
    if date_from:
        params["from"] = date_from
    if date_to:
        params["to"] = date_to
    return await call_backend("GET", f"/api/v1/teams/{team_id}/holidays", params=params or None)
