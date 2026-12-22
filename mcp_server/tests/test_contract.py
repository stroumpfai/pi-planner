"""
Contract tests: verify all expected tools are registered with correct schemas.
Tests each sub-server independently (no auth required) and the mounted server structure.
"""
import pytest

from mcp_server.tools.read import read_mcp
from mcp_server.tools.projects import projects_mcp
from mcp_server.tools.swimlines import swimlines_mcp
from mcp_server.tools.features import features_mcp
from mcp_server.tools.groups import groups_mcp
from mcp_server.tools.workflows import workflows_mcp
from mcp_server.tools.pi_events import pi_events_mcp
from mcp_server.tools.states import states_mcp
from mcp_server.tools.teams import teams_mcp
from mcp_server.tools.holidays import holidays_mcp
from mcp_server.server import mcp


# ---------------------------------------------------------------------------
# Expected tool names per sub-server (the bare function names, not prefixed)
# ---------------------------------------------------------------------------

EXPECTED_READ_TOOLS = {
    "list_projects",
    "get_project",
    "list_pis",
    "get_pi",
    "list_sprints",
    "list_swimlines",
    "list_features",
    "get_feature",
    "list_pbis",
    "list_groups",
    "list_snapshots",
    "list_pi_events",
    "get_edit_lock_status",
    "list_teams",
    "list_project_teams",
    "get_team",
    "list_absences",
    "list_meetings",
    "list_members",
    "get_team_capacity",
    "preview_team_capacity",
    "get_team_achievement",
    "get_pi_forecast",
    "list_holiday_calendars",
    "get_holiday_calendar",
    "list_team_holidays",
}

EXPECTED_PROJECTS_TOOLS = {
    "create_project",
    "update_project",
    "export_project",
    "create_snapshot",
    "restore_snapshot",
    "export_pi_csv",
    "export_pi_png",
    "create_pi",
    "update_pi",
    "save_pi_plan",
    "update_sprint",
    # Append only: no remove_sprint, a sprint holds placed groups (ADR 0021).
    "add_sprint",
}

EXPECTED_PI_EVENTS_TOOLS = {
    "create_pi_event",
    "update_pi_event",
    "delete_pi_event",
}

EXPECTED_SWIMLINES_TOOLS = {
    "create_swimline",
    "update_swimline",
    "reorder_swimlines",
}

EXPECTED_FEATURES_TOOLS = {
    "create_feature",
    "update_feature",
    "move_feature",
    "split_feature",
    "cancel_continuation",
    "preview_carry_feature",
    "carry_feature_to_pi",
    "create_pbi",
    "update_pbi",
    "place_pbi_in_sprint",
    "remove_pbi_from_sprint",
    "delete_pbi",
}

EXPECTED_GROUPS_TOOLS = {
    "create_group",
    "update_group",
    "delete_group",
}

EXPECTED_STATES_TOOLS = {
    "create_state",
    "rename_state",
    "set_state_category",
    "reorder_states",
    "delete_state",
}

# Teams: create and update only. There is no delete_team — containers are not
# deletable by agents (teams.md §8.2.6), the same line that withholds
# delete_project and delete_pi.
EXPECTED_TEAMS_TOOLS = {
    "create_team",
    "update_team",
    "export_team",
    "create_member",
    "update_member",
    "add_pattern_version",
    "update_pattern_version",
    "delete_pattern_version",
    "preview_pattern_change",
    "assign_project",
    "update_assignment",
    "add_allocation_version",
    "update_allocation_version",
    "delete_allocation_version",
    "preview_allocation_change",
    "change_assignment_period",
    "end_and_continue",
    "create_absence",
    "update_absence",
    "delete_absence",
    "bulk_create_absences",
    "preview_bulk_absences",
    "import_absence_ics",
    "create_meeting",
    "update_meeting",
    "delete_meeting",
    "bulk_create_meetings",
    # The one team tool that writes project data, and so the one that takes the
    # edit lock (§8.2, WP-7H).
    "push_team_capacity",
}

# Holiday calendars: a calendar is a container other teams depend on, so there is
# no delete_holiday_calendar (teams.md §8.2.6); a single entry is a leaf, so
# delete_holiday_entry is here (public-holidays.md §9.3).
EXPECTED_HOLIDAYS_TOOLS = {
    "create_holiday_calendar",
    "update_holiday_calendar",
    "create_holiday_entry",
    "update_holiday_entry",
    "delete_holiday_entry",
    "replace_holiday_entries",
    "import_holiday_ics",
    "enable_team_calendar",
    "disable_team_calendar",
    "set_holiday_exception",
}

EXPECTED_WORKFLOWS_TOOLS = {
    "bulk_create_features",
    "bulk_create_pbis",
    "plan_pi_backlog",
    "set_sprint_capacities",
    "propose_pbi_sprint_plan",
    "apply_pbi_sprint_plan",
    "summarize_project",
}


async def _tool_names(server) -> set[str]:
    """Extract registered tool names from a FastMCP server."""
    return {t.name for t in await server.list_tools()}


async def _get_tool_schema(server, tool_name: str) -> dict:
    tools = await server.list_tools()
    for t in tools:
        if t.name == tool_name:
            return t.parameters
    raise AssertionError(f"Tool '{tool_name}' not found")


@pytest.mark.asyncio
async def test_read_tools_all_registered():
    names = await _tool_names(read_mcp)
    missing = EXPECTED_READ_TOOLS - names
    assert not missing, f"Missing read tools: {missing}"


@pytest.mark.asyncio
async def test_projects_tools_all_registered():
    names = await _tool_names(projects_mcp)
    missing = EXPECTED_PROJECTS_TOOLS - names
    assert not missing, f"Missing projects tools: {missing}"


@pytest.mark.asyncio
async def test_swimlines_tools_all_registered():
    names = await _tool_names(swimlines_mcp)
    missing = EXPECTED_SWIMLINES_TOOLS - names
    assert not missing, f"Missing swimline tools: {missing}"


@pytest.mark.asyncio
async def test_features_tools_all_registered():
    names = await _tool_names(features_mcp)
    missing = EXPECTED_FEATURES_TOOLS - names
    assert not missing, f"Missing feature tools: {missing}"


@pytest.mark.asyncio
async def test_groups_tools_all_registered():
    names = await _tool_names(groups_mcp)
    missing = EXPECTED_GROUPS_TOOLS - names
    assert not missing, f"Missing group tools: {missing}"


@pytest.mark.asyncio
async def test_workflows_tools_all_registered():
    names = await _tool_names(workflows_mcp)
    missing = EXPECTED_WORKFLOWS_TOOLS - names
    assert not missing, f"Missing workflow tools: {missing}"


@pytest.mark.asyncio
async def test_pi_events_tools_all_registered():
    names = await _tool_names(pi_events_mcp)
    missing = EXPECTED_PI_EVENTS_TOOLS - names
    assert not missing, f"Missing pi_events tools: {missing}"


@pytest.mark.asyncio
async def test_states_tools_all_registered():
    names = await _tool_names(states_mcp)
    missing = EXPECTED_STATES_TOOLS - names
    assert not missing, f"Missing states tools: {missing}"


@pytest.mark.asyncio
async def test_teams_tools_all_registered():
    names = await _tool_names(teams_mcp)
    assert names == EXPECTED_TEAMS_TOOLS, f"teams tools drifted: {names}"


@pytest.mark.asyncio
async def test_teams_module_exposes_no_delete():
    """No delete_team, and no delete flag hiding inside update_team (§8.2.6).

    `delete_absence`, `delete_meeting`, `delete_pattern_version` and
    `delete_allocation_version` are the exceptions the spec names, and they prove
    the rule rather than breaking it: leaf records are deletable by an agent,
    containers — team, member, project assignment — are not. The pattern
    version joined them with ADR 0019, the allocation version with ADR 0020.
    """
    names = await _tool_names(teams_mcp)
    assert {n for n in names if n.startswith("delete")} == {
        "delete_absence", "delete_meeting", "delete_pattern_version", "delete_allocation_version"
    }
    schema = await _get_tool_schema(teams_mcp, "update_team")
    assert "delete" not in schema.get("properties", {})


@pytest.mark.asyncio
async def test_total_tool_count():
    all_names = set()
    for server in (read_mcp, projects_mcp, swimlines_mcp, features_mcp, groups_mcp, workflows_mcp, pi_events_mcp, states_mcp, teams_mcp, holidays_mcp):
        all_names |= await _tool_names(server)
    assert len(all_names) >= 50, f"Expected at least 50 tools, found {len(all_names)}: {all_names}"


@pytest.mark.asyncio
async def test_only_leaves_can_be_deleted_by_an_agent():
    """The whole delete surface of MCP, pinned (spec/teams.md §8.2.6).

    Leaves an agent can retype in one call are deletable; containers are not.
    delete_feature (its stories, cards and continuations) and delete_swimline
    (every feature on the lane goes back to the backlog) were withdrawn for that.
    """
    names: set[str] = set()
    for server in (read_mcp, projects_mcp, swimlines_mcp, features_mcp, groups_mcp, workflows_mcp, pi_events_mcp, states_mcp, teams_mcp, holidays_mcp):
        names |= await _tool_names(server)
    deletes = {n for n in names if n.startswith("delete_")}
    assert len([n for n in await _tool_names(mcp) if "delete_" in n]) == len(deletes)
    assert deletes == {
        "delete_pi_event", "delete_group", "delete_pbi", "delete_state",
        "delete_absence", "delete_meeting", "delete_pattern_version", "delete_allocation_version",
        "delete_holiday_entry",
    }


@pytest.mark.asyncio
async def test_an_agent_can_add_a_sprint_but_never_remove_one():
    """A sprint holds placed groups, so it is a container: removing one is a human
    act in the web UI, behind its preview (ADR 0021, plan-sprint-cadence.md D3).
    remove_pbi_from_sprint is the one "remove" near a sprint, and it removes a story."""
    names: set[str] = set()
    for server in (read_mcp, projects_mcp, swimlines_mcp, features_mcp, groups_mcp, workflows_mcp, pi_events_mcp, states_mcp, teams_mcp, holidays_mcp):
        names |= await _tool_names(server)
    assert "add_sprint" in names
    takes_away = {n for n in names if "sprint" in n and n.startswith(("delete", "remove", "drop"))}
    assert takes_away == {"remove_pbi_from_sprint"}


@pytest.mark.asyncio
async def test_main_server_mounts_all_groups():
    """Verify the main server exposes tools from every sub-server (prefixed)."""
    all_tools = await _tool_names(mcp)
    prefixes = {name.split("_")[0] for name in all_tools if "_" in name}
    for expected_prefix in ("read", "projects", "swimlines", "features", "groups", "workflows", "pi", "states", "teams", "holidays"):
        assert expected_prefix in prefixes, (
            f"Mount prefix '{expected_prefix}' not found in main server tools. "
            f"Found prefixes: {prefixes}"
        )


# ---------------------------------------------------------------------------
# Schema constraint tests — verify Annotated Field constraints are present
# ---------------------------------------------------------------------------

@pytest.mark.asyncio
async def test_create_feature_title_max_length():
    schema = await _get_tool_schema(features_mcp, "create_feature")
    props = schema.get("properties", {})
    assert "title" in props
    assert props["title"].get("maxLength") == 255


@pytest.mark.asyncio
async def test_create_feature_user_id_bounds():
    schema = await _get_tool_schema(features_mcp, "create_feature")
    props = schema.get("properties", {})
    user_id_schema = props.get("user_id", {})
    schema_str = str(user_id_schema)
    assert "999999" in schema_str, f"user_id le=999999 constraint missing: {user_id_schema}"


def _assert_sprint_index_has_no_upper_bound(sprint_schema: dict) -> None:
    """A PI has as many sprints as it has rows, so only the backend knows the last
    index: the tool keeps ge=0 and leaves the rest to SPRINT_NOT_IN_PI."""
    schema_str = str(sprint_schema)
    assert "'minimum': 0" in schema_str, f"sprint_index ge=0 missing: {sprint_schema}"
    assert "maximum" not in schema_str, f"sprint_index must not cap the index: {sprint_schema}"


@pytest.mark.asyncio
async def test_place_pbi_sprint_index_bounds():
    schema = await _get_tool_schema(features_mcp, "place_pbi_in_sprint")
    _assert_sprint_index_has_no_upper_bound(schema.get("properties", {}).get("sprint_index", {}))


@pytest.mark.asyncio
async def test_create_swimline_name_max_length():
    schema = await _get_tool_schema(swimlines_mcp, "create_swimline")
    props = schema.get("properties", {})
    assert props["name"].get("maxLength") == 100


@pytest.mark.asyncio
async def test_create_group_sprint_index_bounds():
    schema = await _get_tool_schema(groups_mcp, "create_group")
    _assert_sprint_index_has_no_upper_bound(schema.get("properties", {}).get("sprint_index", {}))


@pytest.mark.asyncio
async def test_create_group_needs_at_least_one_pbi():
    """A group is never created empty: pbi_ids is required and non-empty."""
    schema = await _get_tool_schema(groups_mcp, "create_group")
    assert "pbi_ids" in schema.get("required", [])
    assert schema["properties"]["pbi_ids"].get("minItems") == 1


@pytest.mark.asyncio
async def test_set_sprint_capacities_length_constraint():
    schema = await _get_tool_schema(workflows_mcp, "set_sprint_capacities")
    props = schema.get("properties", {})
    cap_schema = props.get("capacities", {})
    # One value per sprint: 1 to 26, the bounds of a PI's sprint count. The exact
    # length is checked against list_sprints before the lock is taken.
    assert cap_schema.get("minItems") == 1, cap_schema
    assert cap_schema.get("maxItems") == 26, cap_schema


# ---------------------------------------------------------------------------
# projects_mcp schema constraints
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_create_project_name_max_length():
    schema = await _get_tool_schema(projects_mcp, "create_project")
    props = schema.get("properties", {})
    assert props["name"].get("maxLength") == 255


@pytest.mark.asyncio
async def test_update_project_effort_unit_max_length():
    schema = await _get_tool_schema(projects_mcp, "update_project")
    props = schema.get("properties", {})
    effort_unit = props.get("effort_unit", {})
    # Optional str|None is wrapped in anyOf — find the string variant
    any_of = effort_unit.get("anyOf", [])
    max_lengths = [s.get("maxLength") for s in any_of if "maxLength" in s]
    assert 20 in max_lengths, f"effort_unit maxLength=20 not found: {effort_unit}"


@pytest.mark.asyncio
async def test_create_pi_name_max_length():
    schema = await _get_tool_schema(projects_mcp, "create_pi")
    props = schema.get("properties", {})
    assert props["name"].get("maxLength") == 100


@pytest.mark.asyncio
async def test_update_sprint_available_ge_zero():
    schema = await _get_tool_schema(projects_mcp, "update_sprint")
    props = schema.get("properties", {})
    avail_schema = props.get("available", {})
    schema_str = str(avail_schema)
    # Pydantic emits ge=0 as minimum: 0 — Available of 0 is legitimate (teams.md 6.2)
    assert "0" in schema_str, f"available ge=0 constraint missing: {avail_schema}"


@pytest.mark.asyncio
@pytest.mark.parametrize("tool", ["create_pi", "update_pi", "update_sprint"])
async def test_iteration_path_is_exposed_with_backend_max_length(tool):
    """CSV import matches these paths; an agent must be able to set them (ADR 0007)."""
    schema = await _get_tool_schema(projects_mcp, tool)
    any_of = schema["properties"]["iteration_path"].get("anyOf", [])
    assert 255 in [s.get("maxLength") for s in any_of]


@pytest.mark.asyncio
async def test_update_sprint_keeps_deprecated_capacity_alias():
    """Agent calls written before the rename must keep working for one release."""
    schema = await _get_tool_schema(projects_mcp, "update_sprint")
    assert "capacity" in schema.get("properties", {})


# ---------------------------------------------------------------------------
# teams_mcp schema constraints
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_create_team_name_max_length():
    schema = await _get_tool_schema(teams_mcp, "create_team")
    assert schema.get("properties", {})["name"].get("maxLength") == 100


@pytest.mark.asyncio
async def test_create_team_normal_day_hours_bounds():
    schema = await _get_tool_schema(teams_mcp, "create_team")
    hours = schema.get("properties", {}).get("normal_day_hours", {})
    schema_str = str(hours)
    assert "1.0" in schema_str or "1" in schema_str, f"ge=1.0 missing: {hours}"
    assert "24" in schema_str, f"le=24.0 missing: {hours}"


@pytest.mark.asyncio
async def test_holidays_tools_all_registered():
    names = await _tool_names(holidays_mcp)
    assert names == EXPECTED_HOLIDAYS_TOOLS, f"holidays tools drifted: {names}"
    assert "delete_holiday_calendar" not in names


@pytest.mark.asyncio
async def test_team_tools_accept_only_the_palette_colours():
    # Must match backend/app/schemas/team.py TeamColor, in order.
    palette = [
        "indigo", "teal", "pink", "ochre", "sky", "violet", "olive", "rose",
        "green", "orange", "wine", "slate",
    ]
    for tool in ("create_team", "update_team"):
        schema = await _get_tool_schema(teams_mcp, tool)
        enums = [branch["enum"] for branch in schema["properties"]["color"]["anyOf"] if "enum" in branch]
        assert enums == [palette], tool


def _color_enums(schema: dict) -> list[list[str]]:
    color = schema["properties"]["color"]
    branches = color.get("anyOf", [color])
    return [branch["enum"] for branch in branches if "enum" in branch]


@pytest.mark.asyncio
async def test_pi_event_tools_accept_only_the_event_colours():
    # Must match backend/app/models/pi_event.py PIEventColor, in order.
    palette = ["blue", "green", "orange", "red", "purple", "gray"]
    for tool in ("create_pi_event", "update_pi_event"):
        schema = await _get_tool_schema(pi_events_mcp, tool)
        assert _color_enums(schema) == [palette], tool


def test_the_server_tells_agents_a_project_may_rename_its_increments():
    """D6: the tools say PI, people may say Quarter. Agents are told which to use where."""
    from mcp_server.server import mcp

    assert mcp.instructions is not None
    assert "increment_term" in mcp.instructions and "still say PI" in mcp.instructions
