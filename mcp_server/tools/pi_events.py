from typing import Annotated, Literal

from fastmcp import FastMCP, Context
from pydantic import Field

from mcp_server.backend import call_backend
from mcp_server.lock import edit_lock

pi_events_mcp = FastMCP("pi_events")

_UUID_RE = r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"

# Must match backend/app/models/pi_event.py PIEventColor (checked by test_contract.py).
_EventColor = Literal["blue", "green", "orange", "red", "purple", "gray"]


@pi_events_mcp.tool()
async def create_pi_event(
    pi_id: Annotated[str, Field(pattern=_UUID_RE, description="PI system_id (UUID)")],
    project_id: Annotated[str, Field(pattern=_UUID_RE, description="Project system_id (UUID) — needed to acquire the edit lock")],
    name: Annotated[str, Field(max_length=100, description="Event name (max 100 chars)")],
    event_date: Annotated[str, Field(description="Event date in ISO 8601 format YYYY-MM-DD")],
    ctx: Context,
    color: Annotated[
        _EventColor,
        Field(description="Marker colour: 'blue' (default), 'green', 'orange', 'red', 'purple' or 'gray'. "
                          "Colours carry no fixed meaning; follow the team's existing events."),
    ] = "blue",
    description: Annotated[
        str | None,
        Field(default=None, max_length=500, description="Optional notes shown when hovering the event (max 500 chars)"),
    ] = None,
) -> dict:
    """
    Create a PI event (milestone marker) visible on the PI board.

    Events are date-anchored markers on the board's Timeline, with a dashed line down the lanes.
    Typical uses: mark a release date, a go/no-go decision, a pilot deployment, or any deadline.
    Returns a PIEventResponse including system_id needed for update_pi_event / delete_pi_event.
    Acquires the edit lock for the duration of the operation.
    """
    body: dict = {"name": name, "event_date": event_date, "color": color}
    if description is not None:
        body["description"] = description
    async with edit_lock(project_id):
        return await call_backend(
            "POST",
            f"/api/v1/pis/{pi_id}/events",
            json=body,
        )


@pi_events_mcp.tool()
async def update_pi_event(
    event_id: Annotated[str, Field(pattern=_UUID_RE, description="PI event system_id (UUID)")],
    pi_id: Annotated[str, Field(pattern=_UUID_RE, description="PI system_id (UUID)")],
    project_id: Annotated[str, Field(pattern=_UUID_RE, description="Project system_id (UUID) — needed to acquire the edit lock")],
    ctx: Context,
    name: Annotated[
        str | None,
        Field(default=None, max_length=100, description="New event name (max 100 chars)"),
    ] = None,
    event_date: Annotated[
        str | None,
        Field(default=None, description="New event date in ISO 8601 format YYYY-MM-DD"),
    ] = None,
    color: Annotated[
        _EventColor | None,
        Field(default=None, description="New marker colour"),
    ] = None,
    description: Annotated[
        str | None,
        Field(default=None, max_length=500, description="New notes (max 500 chars); an empty string clears them"),
    ] = None,
) -> dict:
    """
    Update a PI event's name, date, colour and/or notes.

    Supply only the fields you want to change — unset fields are left as-is.
    Use list_pi_events (read module) to find the event_id.
    Acquires the edit lock for the duration of the update.
    Returns the updated PIEventResponse.
    """
    body: dict = {}
    if name is not None:
        body["name"] = name
    if event_date is not None:
        body["event_date"] = event_date
    if color is not None:
        body["color"] = color
    if description is not None:
        body["description"] = description

    async with edit_lock(project_id):
        return await call_backend(
            "PATCH",
            f"/api/v1/pis/{pi_id}/events/{event_id}",
            json=body,
        )


@pi_events_mcp.tool()
async def delete_pi_event(
    event_id: Annotated[str, Field(pattern=_UUID_RE, description="PI event system_id (UUID)")],
    pi_id: Annotated[str, Field(pattern=_UUID_RE, description="PI system_id (UUID)")],
    project_id: Annotated[str, Field(pattern=_UUID_RE, description="Project system_id (UUID) — needed to acquire the edit lock")],
    ctx: Context,
) -> dict:
    """
    Permanently delete a PI event.

    This operation is irreversible. Use list_pi_events (read module) to find the event_id.
    Acquires the edit lock for the duration of the operation.
    Returns {} on success.
    """
    async with edit_lock(project_id):
        return await call_backend(
            "DELETE",
            f"/api/v1/pis/{pi_id}/events/{event_id}",
        )
