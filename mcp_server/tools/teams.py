"""Team write tools (spec/teams.md §8.2).

Three things here deliberately break the pattern every other write module in this
package follows. Each looks like an omission unless you read the spec.

**1. No `edit_lock()` wrapper — with exactly one exception.** Every other write
tool wraps its call in `async with edit_lock(project_id)`. Team writes take no
lock: they live at `/api/v1/teams/…`, carry no `project_id`, and are outside the
single-writer lock *by construction* (§4.1) — `require_edit_lock` on the backend
resolves nothing for these paths. The context manager is not merely unnecessary
here, it is unusable: there is no project to lock. Concurrency is `If-Match`, per
row (§4.2), handled below.

The exception is `push_team_capacity`, at the bottom of this file. It is the one
team tool that writes **project** data — sprint Available — so it is an ordinary
project write wearing a team's name, and acquiring the lock is what makes an
agent's push atomic against a human editor.

**2. No `delete_team`.** Deletions in this app are permanent, and what an agent may
delete is drawn where the codebase already draws it: leaf records yes, top-level
containers no. There is no `delete_project` and no `delete_pi` either, though both
exist over REST. Deleting a team destroys every member, pattern version, absence
and meeting behind it — that stays a human act through the UI (§8.2.6). Nor does
`update_team` take a `delete` flag; the door is closed, not moved.

**3. Teams are addressed by `system_id`, not by name.** `states.py` resolves State
*names* because an agent knows a State as "In Progress" and the id is an
implementation detail of a list nested inside a project it already identified. A
team is the top-level container itself: `list_teams` is the single call that
discovers them, exactly as `list_projects` discovers projects, and `get_project` /
`update_project` take an id. WP-3F introduces `resolve_member_id(team_id, name)`
for members — records *inside* a team — which is the right level for name
resolution. If this is ever revisited, an unknown team name must be rejected with
the list of teams that exist, never created implicitly (the ADR-0003 rule).
"""

import json
from datetime import date, timedelta
from typing import Annotated, Literal

from fastmcp import Context, FastMCP
from pydantic import BaseModel, Field, model_validator

from mcp_server.backend import MCPBackendError, call_backend, call_backend_raw
from mcp_server.lock import edit_lock

# The backend's palette (backend/app/schemas/team.py, TeamColor). Repeated here
# because this service never imports the app; test_contract pins the two together.
TeamColor = Literal[
    "indigo", "teal", "pink", "ochre", "sky", "violet", "olive", "rose",
    "green", "orange", "wine", "slate",
]
_COLOR_FIELD = Field(
    default=None,
    description=(
        "The team's colour on the home page (its pill on project cards and the tint "
        "of its card). One of the palette keys. Omit on create to get the least-used colour."
    ),
)

teams_mcp = FastMCP("teams")

_UUID_RE = r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"


async def read_team_with_etag(team_id: str) -> tuple[dict, str]:
    """Read a team and return it with the `ETag` the backend stamped on the read.

    The tag is taken from the **response header**, never rebuilt from
    `modified_at`: the backend's format (`etag_for` in
    `app/services/concurrency.py`) is its business, and a client that reconstructs
    it silently starts failing the day that format changes.

    `call_backend` discards headers, so this uses `call_backend_raw` — which
    applies the same auth headers and the same error classification.
    """
    response = await call_backend_raw("GET", f"/api/v1/teams/{team_id}")
    etag = response.headers.get("ETag", "")
    if not etag:
        raise MCPBackendError(
            428,
            "IF_MATCH_REQUIRED",
            f"Team {team_id} was read without an ETag, so this write cannot be made "
            "safely. Try again shortly.",
        )
    return response.json(), etag


@teams_mcp.tool()
async def create_team(
    name: Annotated[str, Field(max_length=100, description="Team name (max 100 chars, unique)")],
    ctx: Context,
    description: Annotated[
        str | None,
        Field(default=None, max_length=2000, description="What this team is for (max 2000 chars)"),
    ] = None,
    normal_day_hours: Annotated[
        float | None,
        Field(
            default=None,
            ge=1.0,
            le=24.0,
            description=(
                "Hours in a normal working day for this team — the divisor turning hours "
                "into person-days. Defaults to 8.0; set 7.5 for a 37.5 h week."
            ),
        ),
    ] = None,
    color: Annotated[TeamColor | None, _COLOR_FIELD] = None,
) -> dict:
    """
    Create a team.

    A team is the container for members, working-day patterns, absences and
    meetings — the inputs sprint capacity is computed from. It carries no
    project_id: teams are shared across projects, and a project is assigned to a
    team separately.
    Names are unique across the instance; a duplicate is refused with
    TEAM_NAME_TAKEN rather than returning the existing team. An instance holds at
    most 50 teams (TEAM_LIMIT_REACHED). Call list_teams first to see what exists.
    Takes no edit lock — team writes are outside the single-writer lock.
    There is no delete_team: removing a team is a human act in the web UI.
    Returns the new TeamResponse including system_id.
    """
    body: dict = {"name": name}
    if description is not None:
        body["description"] = description
    if normal_day_hours is not None:
        body["normal_day_hours"] = normal_day_hours
    if color is not None:
        body["color"] = color
    # No If-Match on a create — a create cannot clobber (§4.2).
    return await call_backend("POST", "/api/v1/teams", json=body)


@teams_mcp.tool()
async def update_team(
    team_id: Annotated[str, Field(pattern=_UUID_RE, description="Team system_id (UUID) — from list_teams")],
    ctx: Context,
    name: Annotated[
        str | None,
        Field(default=None, max_length=100, description="New team name (max 100 chars, unique)"),
    ] = None,
    description: Annotated[
        str | None,
        Field(default=None, max_length=2000, description="New description (max 2000 chars)"),
    ] = None,
    normal_day_hours: Annotated[
        float | None,
        Field(
            default=None,
            ge=1.0,
            le=24.0,
            description="New hours-per-normal-day divisor (1.0–24.0)",
        ),
    ] = None,
    color: Annotated[TeamColor | None, _COLOR_FIELD] = None,
    forecast_sprints: Annotated[
        int | None,
        Field(
            default=None,
            ge=1,
            le=12,
            description="Sprints the Achievement forecast averages over (1–12; a new team has 5)",
        ),
    ] = None,
) -> dict:
    """
    Update a team's name, description, hours-per-normal-day, colour and/or
    forecast window.

    Only supply the fields you want to change — unset fields are left as-is.

    **How this handles concurrency.** The backend refuses a team PATCH that does
    not quote the row's current ETag in If-Match, and you have no way to carry an
    ETag between tool calls — so this tool reads the team and writes it inside one
    call, using the ETag from that read. The window is narrow rather than absent:
    a change a human makes in the milliseconds between this tool's own read and
    its write will be overwritten. That is the honest trade for a usable tool, and
    it is far better than the alternative it replaces — every write blindly
    clobbering whatever it never read.
    A STALE failure is retried once from a fresh read; a second one is returned to
    you rather than looped, and means someone is editing this team right now.
    Re-read it with get_team, see what changed, and reapply your change if it
    still makes sense.

    Renaming onto a name another team already holds is refused with
    TEAM_NAME_TAKEN. Changing normal_day_hours re-scales every person-day figure
    this team produces; it does not change anyone's hours. Changing
    forecast_sprints changes the averages, planning factor and predicted
    velocity that get_team_achievement reports; nothing stored moves.
    Takes no edit lock — team writes are outside the single-writer lock.
    Returns the updated TeamResponse.
    """
    body: dict = {}
    if name is not None:
        body["name"] = name
    if description is not None:
        body["description"] = description
    if normal_day_hours is not None:
        body["normal_day_hours"] = normal_day_hours
    if color is not None:
        body["color"] = color
    if forecast_sprints is not None:
        body["forecast_sprints"] = forecast_sprints

    async def attempt() -> dict:
        _team, etag = await read_team_with_etag(team_id)
        return await call_backend(
            "PATCH",
            f"/api/v1/teams/{team_id}",
            json=body,
            headers={"If-Match": etag},
        )

    try:
        return await attempt()
    except MCPBackendError as exc:
        if exc.code != "STALE":
            raise
        # Someone wrote the row between our read and our write. Re-read once and
        # reapply; a second STALE is handed to the agent rather than looped —
        # at that point a human is actively editing and should be left alone.
        return await attempt()


@teams_mcp.tool()
async def export_team(
    team_id: Annotated[str, Field(pattern=_UUID_RE, description="Team system_id (UUID) — from list_teams")],
    ctx: Context,
) -> dict:
    """
    Export a team as a JSON snapshot.

    Returns a complete export payload (version, exported_at, team with all
    members, pattern versions, absences, and meetings). Deliberately excludes
    which projects the team serves — that assignment references project ids
    that may not exist wherever this file is later imported, and is
    re-established separately with assign_project.
    This is a read-only operation — no lock is acquired.
    The export format can be re-imported via the backend's import endpoint
    (POST /api/v1/teams/import), which always creates a new team.
    """
    return await call_backend("GET", f"/api/v1/teams/{team_id}/export")


# ── Members ───────────────────────────────────────────────────────────────────
#
# Members are addressed **by name**, unlike the team itself: an agent knows a
# person as "Marta", and the id is an implementation detail of a list nested
# inside a team it has already identified. This follows the `resolve_state_id`
# precedent in `states.py`, including its rule — an unrecognised name is
# **rejected with the list of members who do exist**, never created implicitly.
# Creating a person is at least as deliberate an act as creating State
# vocabulary (ADR-0003), which is why `create_member` is its own tool and why
# there is no `delete_member` (§8.2.4, §8.2.6).

#: The 14 half-day slots, in week order. Agents may name a whole day ("mon") or
#: one half of it ("mon_am").
_HALF_DAYS: tuple[str, ...] = tuple(
    f"{day}_{half}"
    for day in ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
    for half in ("am", "pm")
)
_DAYS: tuple[str, ...] = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")


def _half_days_from(working_days: list[str]) -> dict[str, bool]:
    """Turn ``["mon", "tue_am"]`` into the 14 booleans the API stores.

    Anything not named is off. A whole-day token switches both halves on, which
    is what makes the common contract one short list rather than ten flags.
    """
    slots = {slot: False for slot in _HALF_DAYS}
    for raw in working_days:
        token = raw.strip().lower().replace("-", "_")
        if token in slots:
            slots[token] = True
        elif token in _DAYS:
            slots[f"{token}_am"] = True
            slots[f"{token}_pm"] = True
        else:
            raise ValueError(
                f"{raw!r} is not a working-day slot. Use a day (mon, tue, … sun) for "
                "the whole day, or a half-day (mon_am, fri_pm)."
            )
    return slots


def _new_version_body(
    current: dict,
    working_days: list[str] | None,
    hours_per_day: float | None,
    focus: float | None,
    note: str | None,
) -> dict:
    """A whole pattern: what the agent named, the rest carried over from *current*."""
    body: dict = {}
    if working_days is not None:
        body.update(_half_days_from(working_days))
    else:
        body.update({slot: bool(current.get(slot, False)) for slot in _HALF_DAYS})
    body["hours_per_day"] = hours_per_day if hours_per_day is not None else current.get("hours_per_day", 8.0)
    body["focus"] = focus if focus is not None else current.get("focus", 1.0)
    if note is not None:
        body["note"] = note
    return body


async def _version_on(team_id: str, member: dict, effective_from: str) -> dict:
    """The member's version starting on *effective_from*, read now for its ETag.

    Agents name a version by its date, never by id: a date is what a human says
    ("the September change") and is unique per member. An unknown date raises
    with the dates that do exist.
    """
    versions = (
        await call_backend("GET", f"/api/v1/teams/{team_id}/members/{member['system_id']}/working-days")
    ).get("items", [])
    found = next((v for v in versions if v["effective_from"] == effective_from), None)
    if found is None:
        dates = ", ".join(v["effective_from"] for v in versions)
        raise ValueError(
            f"{member['name']} has no working-pattern version starting on {effective_from}. "
            f"Their versions start on: {dates}."
        )
    return dict(found)


async def _members_of(team_id: str, as_of: str | None = None) -> list[dict]:
    params = {"as_of": as_of} if as_of else None
    response = await call_backend("GET", f"/api/v1/teams/{team_id}/members", params=params)
    members: list[dict] = response.get("items", [])
    return members


async def _find_member(team_id: str, name: str, as_of: str | None = None) -> dict:
    """The member row for *name*, or a ValueError naming everyone who does exist."""
    members = await _members_of(team_id, as_of)
    wanted = name.strip().lower()
    for member in members:
        if str(member["name"]).strip().lower() == wanted:
            return member

    existing = ", ".join(repr(m["name"]) for m in members) or "(this team has no members)"
    raise ValueError(
        f"No member named {name!r} on this team. Members: {existing}. "
        "To add them, call create_member deliberately — no other tool creates a person."
    )


async def resolve_members(
    team_id: str, member_names: list[str], all_members: bool
) -> list[str]:
    """The ids an absence or a meeting applies to (§8.2.4).

    ``all_members`` is an explicit flag rather than a magic name because "add
    Christmas for everyone" and "everyone attends the stand-up" are one call each,
    and because a list the agent assembled from an earlier ``list_members`` goes
    stale the moment somebody joins. It **wins over** ``member_names``: an agent
    that says both means everyone, and silently intersecting the two would be a
    rule nobody could predict.

    Named members are resolved one by one, so an unknown name raises with the list
    of members who do exist — never created implicitly.
    """
    if all_members:
        return [str(member["system_id"]) for member in await _members_of(team_id)]
    return [await resolve_member_id(team_id, name) for name in member_names]


async def resolve_member_id(team_id: str, name: str) -> str:
    """Map a member's name to their system_id within one team.

    Raises ValueError when the name is not on the team, listing who is. Mirrors
    `resolve_state_id`: an unknown name is far more likely a typo than an intent
    to hire (§8.2.4).
    """
    return str((await _find_member(team_id, name))["system_id"])


@teams_mcp.tool()
async def create_member(
    team_id: Annotated[str, Field(pattern=_UUID_RE, description="Team system_id (UUID) — from list_teams")],
    name: Annotated[str, Field(max_length=100, description="The person's name (unique per team)")],
    ctx: Context,
    role: Annotated[
        str | None,
        Field(default=None, max_length=50, description="Free text, e.g. Dev, Test, PO, SW-Arch — descriptive only"),
    ] = None,
    organisation: Annotated[
        str | None,
        Field(default=None, max_length=50, description="Free text, e.g. the department they come from"),
    ] = None,
    active_from: Annotated[
        str | None,
        Field(default=None, description="First day on the team (YYYY-MM-DD). Blank means always."),
    ] = None,
    active_to: Annotated[
        str | None,
        Field(default=None, description="Last day on the team (YYYY-MM-DD). Blank means open-ended."),
    ] = None,
    counts_towards_capacity: Annotated[
        bool | None,
        Field(
            default=None,
            description=(
                "False for someone tracked for their absences only — a PO, SM or "
                "stakeholder who brings no development capacity. Defaults to true."
            ),
        ),
    ] = None,
    working_days: Annotated[
        list[str] | None,
        Field(
            default=None,
            description=(
                "Half-days this person is contracted for: whole days ('mon') or halves "
                "('fri_am'). Anything unnamed is off. Defaults to Mon–Fri, both halves."
            ),
        ),
    ] = None,
    hours_per_day: Annotated[
        float | None,
        Field(default=None, ge=1.0, le=12.0, description="Hours in one full contracted day (default 8.0)"),
    ] = None,
    focus: Annotated[
        float | None,
        Field(
            default=None,
            ge=0.1,
            le=1.0,
            description="Share of contracted time available for planned work, in steps of 0.05 (default 1.0)",
        ),
    ] = None,
    effective_from: Annotated[
        str | None,
        Field(
            default=None,
            description=(
                "Date this first working pattern starts applying (YYYY-MM-DD). "
                "Defaults to active_from, or today."
            ),
        ),
    ] = None,
    note: Annotated[
        str | None,
        Field(default=None, max_length=100, description="Note on this pattern version, e.g. '80% from July'"),
    ] = None,
) -> dict:
    """
    Add a person to a team, with their first working pattern.

    The two are created together and cannot be separated: a member with no
    pattern has no contracted half-days, which computes as zero capacity and
    reads as a team that does no work rather than as data nobody entered.

    role and organisation are free text — there is no roles list, nothing to
    administer, and no value is rejected. Neither is read by the capacity maths.
    active_from / active_to bound the membership: half-days outside that window
    contribute nothing, which is how a joiner or a leaver is recorded without
    destroying the history a delete would take with it.
    counts_towards_capacity=false adds someone whose absences the team wants on
    record but who brings no development capacity (a PO, an SM): their own
    capacity is still computed and shown, but never reaches the team total, a
    project's share, or a push.
    Names are unique per team, case-insensitively (MEMBER_NAME_TAKEN); a team
    holds at most 50 members (MEMBER_LIMIT_REACHED). Call list_members first.
    Takes no edit lock — team writes are outside the single-writer lock.
    There is no delete_member: removing a person is a human act in the web UI.
    Returns the new member including their effective_version.
    """
    pattern: dict = {}
    if working_days is not None:
        pattern.update(_half_days_from(working_days))
    if hours_per_day is not None:
        pattern["hours_per_day"] = hours_per_day
    if focus is not None:
        pattern["focus"] = focus
    if note is not None:
        pattern["note"] = note
    if effective_from is not None:
        pattern["effective_from"] = effective_from

    body: dict = {"name": name, "pattern": pattern}
    for field, value in (
        ("role", role),
        ("organisation", organisation),
        ("active_from", active_from),
        ("active_to", active_to),
        ("counts_towards_capacity", counts_towards_capacity),
    ):
        if value is not None:
            body[field] = value

    return await call_backend("POST", f"/api/v1/teams/{team_id}/members", json=body)


@teams_mcp.tool()
async def update_member(
    team_id: Annotated[str, Field(pattern=_UUID_RE, description="Team system_id (UUID) — from list_teams")],
    member_name: Annotated[str, Field(description="The member's current name — from list_members")],
    ctx: Context,
    new_name: Annotated[
        str | None, Field(default=None, max_length=100, description="Rename this member")
    ] = None,
    role: Annotated[str | None, Field(default=None, max_length=50, description="New role (free text)")] = None,
    organisation: Annotated[
        str | None, Field(default=None, max_length=50, description="New organisation (free text)")
    ] = None,
    active_from: Annotated[
        str | None, Field(default=None, description="New first day on the team (YYYY-MM-DD)")
    ] = None,
    active_to: Annotated[
        str | None,
        Field(
            default=None,
            description="New last day on the team (YYYY-MM-DD) — the non-destructive way to record a leaver",
        ),
    ] = None,
    counts_towards_capacity: Annotated[
        bool | None,
        Field(
            default=None,
            description=(
                "Whether this member's capacity reaches the team total. False keeps "
                "them on the team for their absences only."
            ),
        ),
    ] = None,
) -> dict:
    """
    Update a member's identity or their membership window.

    **Hours and focus are deliberately not here.** They are contract terms living
    on a dated version, so changing them means dating a new one with
    add_pattern_version, not overwriting a field — otherwise a change today would
    silently restate every sprint already planned.
    Only supply what you want to change; unset fields are left as they are.

    Setting active_to is how a leaver is recorded: their absences, attendance and
    pattern history survive, and half-days after that date simply stop counting.
    Deleting the person would take all of it, and is not available here.

    counts_towards_capacity is undated: flipping it restates every sprint,
    past ones included. For someone whose job genuinely changed on a date, end
    this membership with active_to and add them again instead.

    Concurrency works as it does in update_team: this reads the member and writes
    inside one call, quoting the ETag from that read. A STALE failure is retried
    once from a fresh read; a second means a human is editing this member right
    now — re-read with list_members and reapply if it still makes sense.
    Takes no edit lock — team writes are outside the single-writer lock.
    Returns the updated member.
    """
    body: dict = {}
    if new_name is not None:
        body["name"] = new_name
    for field, value in (
        ("role", role),
        ("organisation", organisation),
        ("active_from", active_from),
        ("active_to", active_to),
        ("counts_towards_capacity", counts_towards_capacity),
    ):
        if value is not None:
            body[field] = value

    async def attempt() -> dict:
        member = await _find_member(team_id, member_name)
        return await call_backend(
            "PATCH",
            f"/api/v1/teams/{team_id}/members/{member['system_id']}",
            json=body,
            headers={"If-Match": member["etag"]},
        )

    try:
        return await attempt()
    except MCPBackendError as exc:
        if exc.code != "STALE":
            raise
        return await attempt()


@teams_mcp.tool()
async def add_pattern_version(
    team_id: Annotated[str, Field(pattern=_UUID_RE, description="Team system_id (UUID) — from list_teams")],
    member_name: Annotated[str, Field(description="The member's name — from list_members")],
    effective_from: Annotated[
        str, Field(description="Date the new contract starts applying (YYYY-MM-DD)")
    ],
    ctx: Context,
    working_days: Annotated[
        list[str] | None,
        Field(
            default=None,
            description=(
                "Half-days contracted from that date: whole days ('mon') or halves "
                "('fri_am'). Anything unnamed is off. Omit to keep the current days."
            ),
        ),
    ] = None,
    hours_per_day: Annotated[
        float | None,
        Field(default=None, ge=1.0, le=12.0, description="Hours in one full contracted day. Omit to keep."),
    ] = None,
    focus: Annotated[
        float | None,
        Field(
            default=None,
            ge=0.1,
            le=1.0,
            description="Share available for planned work, in steps of 0.05. Omit to keep.",
        ),
    ] = None,
    note: Annotated[
        str | None,
        Field(default=None, max_length=100, description="Why the contract changed, e.g. '80% from September'"),
    ] = None,
) -> dict:
    """
    Date a change to a member's working pattern.

    This is how hours, focus and working days change: a contract change has a
    date, so it becomes a new version rather than an edit of the old one. Figures
    before that date do not move — which is the whole reason patterns are
    versioned.

    A version holds from its effective_from until the day before the next one,
    and the latest holds indefinitely. There is no end date to supply, and no way
    to leave a gap. Posting a version onto a date that already has one **edits
    that version** — which is an overwrite, so it fails with 412 if somebody
    changed that version between this call reading it and writing it.

    Fields you omit are carried over from the pattern in force on effective_from,
    so "drop to 6 hours from 1 September" is one argument and changes nothing
    else. A member holds at most 50 versions.

    Back-dating into a closed PI is allowed but does **not** recompute those
    sprints, and nothing warns you here — check what you are moving first.
    Takes no edit lock — team writes are outside the single-writer lock.
    Returns the new (or edited) pattern version.
    """
    member = await _find_member(team_id, member_name, as_of=effective_from)
    body = _new_version_body(
        member.get("effective_version") or {}, working_days, hours_per_day, focus, note
    )
    body["effective_from"] = effective_from

    versions_url = f"/api/v1/teams/{team_id}/members/{member['system_id']}/working-days"

    # Posting onto a taken date replaces that version, which is an overwrite and
    # so carries If-Match like any other (§4.2). The tag has to come from a read
    # taken now: `effective_version` above is whatever was in force *on*
    # effective_from, which is a different row unless one starts exactly there.
    versions = (await call_backend("GET", versions_url)).get("items", [])
    replaced = next((v for v in versions if v["effective_from"] == effective_from), None)
    # Passed only when there is a row to overwrite: a create quotes no ETag, and
    # an explicit headers=None would reach the client as one.
    extra = {"headers": {"If-Match": replaced["etag"]}} if replaced else {}

    return await call_backend("POST", versions_url, json=body, **extra)


_VERSION_DATE = "Start date (YYYY-MM-DD) of the version concerned — from list_members' version_dates"


@teams_mcp.tool()
async def update_pattern_version(
    team_id: Annotated[str, Field(pattern=_UUID_RE, description="Team system_id (UUID) — from list_teams")],
    member_name: Annotated[str, Field(description="The member's name — from list_members")],
    effective_from: Annotated[str, Field(description=_VERSION_DATE)],
    ctx: Context,
    new_effective_from: Annotated[
        str | None, Field(default=None, description="Move the version to start on this date instead")
    ] = None,
    working_days: Annotated[
        list[str] | None,
        Field(
            default=None,
            description="Replace the half-days: whole days ('mon') or halves ('fri_am'); anything unnamed is off.",
        ),
    ] = None,
    hours_per_day: Annotated[float | None, Field(default=None, ge=1.0, le=12.0)] = None,
    focus: Annotated[float | None, Field(default=None, ge=0.1, le=1.0, description="Steps of 0.05")] = None,
    note: Annotated[str | None, Field(default=None, max_length=100)] = None,
) -> dict:
    """
    Correct an existing working-pattern version: its date, days, hours, focus or note.

    This edits the version in place — use it to fix wrong input, not to record a
    contract change (that is add_pattern_version, from the date it starts).
    Fields you omit stay as they are. Moving a version onto a date another
    version already starts on is refused (409 PATTERN_VERSION_DATE_TAKEN).

    Changing a version restates every day it covers, sprints in closed PIs
    included, and those are **not** recomputed. Call preview_pattern_change first
    and show the human what moves. Takes no edit lock. Returns the updated version.
    """
    body: dict = {}
    if working_days is not None:
        body.update(_half_days_from(working_days))
    for field, value in (
        ("hours_per_day", hours_per_day),
        ("focus", focus),
        ("note", note),
        ("effective_from", new_effective_from),
    ):
        if value is not None:
            body[field] = value
    if not body:
        raise ValueError("Nothing to change: name at least one field.")
    member = await _find_member(team_id, member_name)
    version = await _version_on(team_id, member, effective_from)
    return await call_backend(
        "PATCH",
        f"/api/v1/teams/{team_id}/members/{member['system_id']}/working-days/{version['system_id']}",
        json=body,
        headers={"If-Match": version["etag"]},
    )


@teams_mcp.tool()
async def delete_pattern_version(
    team_id: Annotated[str, Field(pattern=_UUID_RE, description="Team system_id (UUID) — from list_teams")],
    member_name: Annotated[str, Field(description="The member's name — from list_members")],
    effective_from: Annotated[str, Field(description=_VERSION_DATE)],
    ctx: Context,
) -> dict:
    """
    Delete a working-pattern version entered by mistake. Permanent — there is no undo.

    Its days go back to the version before it, which then holds until the next
    one. The member's **earliest** version cannot be deleted (409
    EARLIEST_VERSION_NOT_DELETABLE): it defines where their history begins —
    correct it with update_pattern_version instead.

    Call preview_pattern_change with action "delete" first and show the human
    which sprints move; sprints in closed PIs are not recomputed. Takes no edit
    lock. Returns {"deleted": "<effective_from>"}.
    """
    member = await _find_member(team_id, member_name)
    version = await _version_on(team_id, member, effective_from)
    await call_backend(
        "DELETE",
        f"/api/v1/teams/{team_id}/members/{member['system_id']}/working-days/{version['system_id']}",
        headers={"If-Match": version["etag"]},
    )
    return {"deleted": effective_from}


@teams_mcp.tool()
async def preview_pattern_change(
    team_id: Annotated[str, Field(pattern=_UUID_RE, description="Team system_id (UUID) — from list_teams")],
    member_name: Annotated[str, Field(description="The member's name — from list_members")],
    action: Annotated[
        Literal["add", "redate", "delete"],
        Field(
            description=(
                "add: a new version from effective_from. redate: move the version starting "
                "on effective_from to new_effective_from. delete: remove the version "
                "starting on effective_from."
            )
        ),
    ],
    effective_from: Annotated[
        str,
        Field(description="add: the new version's start date. Otherwise: " + _VERSION_DATE),
    ],
    ctx: Context,
    new_effective_from: Annotated[
        str | None, Field(default=None, description="redate only: the new start date")
    ] = None,
    working_days: Annotated[
        list[str] | None, Field(default=None, description="add only, as in add_pattern_version")
    ] = None,
    hours_per_day: Annotated[
        float | None, Field(default=None, ge=1.0, le=12.0, description="add only")
    ] = None,
    focus: Annotated[float | None, Field(default=None, ge=0.1, le=1.0, description="add only")] = None,
) -> dict:
    """
    Show what a working-pattern change would do, without writing anything.

    Returns the days it touches (affected_from / affected_to, inclusive; a null
    affected_from reaches back without limit, a null affected_to runs on
    indefinitely), and every sprint of the team's calendar whose capacity for
    this member moves, with before_pd and after_pd. Sprints whose pi_state is
    "closed" are listed but will **not** be recomputed — tell the human.
    changes_anything is false when no day changes, e.g. deleting a version that
    repeats the one before it (same_as_previous in the version list).

    Refuses what the write would refuse, with the same error codes. For add,
    omitted fields carry over from the version in force on effective_from,
    exactly as add_pattern_version does.
    """
    if action == "add":
        member = await _find_member(team_id, member_name, as_of=effective_from)
        body = _new_version_body(
            member.get("effective_version") or {}, working_days, hours_per_day, focus, None
        )
        body.update({"action": "add", "effective_from": effective_from})
    else:
        member = await _find_member(team_id, member_name)
        version = await _version_on(team_id, member, effective_from)
        body = {"action": action, "version_id": version["system_id"]}
        if action == "redate":
            if new_effective_from is None:
                raise ValueError("A redate needs new_effective_from.")
            body["effective_from"] = new_effective_from
    return await call_backend(
        "POST",
        f"/api/v1/teams/{team_id}/members/{member['system_id']}/working-days/preview",
        json=body,
    )


# ── Project assignment ────────────────────────────────────────────────────────
#
# Assigning is a team write, not a project write: it takes no edit lock and
# changes no sprint. The number reaches a project only through an explicit push
# (§6.7), which is the one team tool that *does* take the lock — and it arrives
# with step 7.


_PERIOD = (
    "YYYY-MM-DD, inclusive. Null: without limit (since ever / open-ended)."
)


_SCOPE_NAMES = (
    "Only these members' capacity reaches the project, by name as list_members "
    "reports them — for people who work on this project exclusively, or a group "
    "covering it. Leave unset to count the whole team."
)
_SCOPE_ALL = (
    "true to count the whole team again (wins over member_names). Only needed to "
    "undo an earlier member_names."
)
_SHARE_DAYS = (
    "The share as days a week instead of a percentage: each counted member gives "
    "this many of their own contracted days — 2 is 40% of a full-timer and 50% of a "
    "4-day contract. Half-day steps, at most 7. Not together with share_pct."
)
_REMAINING = (
    "true: this project takes the team's remaining capacity — from every member, "
    "whatever their other projects leave (a member booked 2 of 5 days elsewhere "
    "gives 3). It follows the other projects as they change. One project per team; "
    "a second is refused with REMAINING_TAKEN naming the first. Not together with "
    "share_pct, share_days, member_names or member_shares."
)
_MEMBER_SHARES = (
    "Members whose share of this project differs from the assignment's, e.g. "
    "[{\"name\": \"Anna\", \"share_days\": 2}, {\"name\": \"Bruno\", \"share_pct\": 40}]. "
    "Each takes share_pct or share_days, not both. A member given a share counts for "
    "the project even when member_names leaves them out."
)


class MemberShareInput(BaseModel):
    """One member's own share of a project, addressed by name (ADR 0010)."""

    name: str = Field(..., min_length=1, max_length=100)
    share_pct: int | None = Field(None, ge=1, le=100)
    share_days: float | None = Field(None, gt=0, le=7, multiple_of=0.5)

    @model_validator(mode="after")
    def _exactly_one(self) -> "MemberShareInput":
        if (self.share_pct is None) == (self.share_days is None):
            raise ValueError(
                f"Give {self.name!r} a share_pct or a share_days — exactly one of them."
            )
        return self


async def _member_shares_body(team_id: str, shares: list[MemberShareInput]) -> list[dict]:
    """Resolve each name to an id; an unknown name raises before anything is sent."""
    return [
        {
            "member_id": await resolve_member_id(team_id, share.name),
            "share_pct": share.share_pct,
            "share_days": share.share_days,
        }
        for share in shares
    ]


async def _ownership_answer(
    team_id: str, project_id: str, area_paths: list[str] | None, is_default: bool | None
) -> dict | None:
    """What a change of area paths or of the default team is about to move.

    Read from the backend's preview just before the write, because the write's
    own answer is the assignment and says nothing of the items. None when the
    call changes neither.
    """
    if area_paths is None and is_default is None:
        return None
    body: dict = {}
    if area_paths is not None:
        body["area_paths"] = area_paths
    if is_default is not None:
        body["is_default"] = is_default
    return await call_backend(
        "POST", f"/api/v1/teams/{team_id}/projects/{project_id}/ownership/preview", json=body
    )


async def _assignment_of(team_id: str, project_id: str) -> dict:
    """This team's assignment for one project, with the ETag a PATCH must quote."""
    response = await call_backend("GET", f"/api/v1/teams/{team_id}/projects")
    assignments: list[dict] = response.get("items", [])
    for assignment in assignments:
        if assignment["project_id"] == project_id:
            return assignment

    served = ", ".join(repr(a["project_name"]) for a in assignments) or "(none)"
    raise ValueError(
        f"This team does not serve project {project_id}. It serves: {served}. "
        "Assign it with assign_project first."
    )


@teams_mcp.tool()
async def assign_project(
    team_id: Annotated[str, Field(pattern=_UUID_RE, description="Team system_id (UUID) — from list_teams")],
    project_id: Annotated[str, Field(pattern=_UUID_RE, description="Project system_id (UUID) — from list_projects")],
    ctx: Context,
    share_pct: Annotated[
        int | None,
        Field(
            default=None,
            ge=0,
            le=100,
            description="Percentage of this team's capacity this project gets (default 100; 0 is a pause)",
        ),
    ] = None,
    available_source: Annotated[
        str | None,
        Field(
            default=None,
            description=(
                "'manual' (default — Available stays typed by hand, team capacity is "
                "shown beside it) or 'factor' (Available is derived from team PD)"
            ),
        ),
    ] = None,
    units_per_pd: Annotated[
        float | None,
        Field(
            default=None,
            gt=0,
            description=(
                "How many of the project's effort units one person-day buys. Only used "
                "with available_source='factor'. 1.0 for a project measured in days."
            ),
        ),
    ] = None,
    member_names: Annotated[
        list[str] | None, Field(default=None, min_length=1, max_length=50, description=_SCOPE_NAMES)
    ] = None,
    share_days: Annotated[
        float | None, Field(default=None, gt=0, le=7, multiple_of=0.5, description=_SHARE_DAYS)
    ] = None,
    member_shares: Annotated[
        list[MemberShareInput] | None, Field(default=None, max_length=50, description=_MEMBER_SHARES)
    ] = None,
    remaining: Annotated[bool | None, Field(default=None, description=_REMAINING)] = None,
    active_from: Annotated[str | None, Field(default=None, description="First day the team serves it. " + _PERIOD)] = None,
    active_to: Annotated[str | None, Field(default=None, description="Last day the team serves it. " + _PERIOD)] = None,
    area_paths: Annotated[
        list[str] | None,
        Field(
            default=None,
            max_length=50,
            description=(
                "Area paths this team owns on the project, e.g. ['Shop\\Checkout']. An item whose "
                "Area Path is one of them, or lies below one, belongs to this team; the longest "
                "match wins. A path belongs to one team per project (409 AREA_PATH_TAKEN)."
            ),
        ),
    ] = None,
    is_default: Annotated[
        bool | None,
        Field(
            default=None,
            description=(
                "true makes this the project's default team: the owner of every item no area "
                "path rule and no explicit owner claims. A project has one; the first team "
                "assigned is it, and naming another moves it."
            ),
        ),
    ] = None,
) -> dict:
    """
    Assign a team to a project, for a period.

    A project can be served by **several teams** at once (12 at most), each once
    (409 TEAM_ALREADY_ASSIGNED); a team serves at most 20 projects. Each team
    gives the project's sprints its own Available, and the sprint's Available is
    their sum.

    Who owns which item: an explicit owner on the item, else the team whose
    area_paths match the item's Area Path, else the feature's team, else the
    project's default team (is_default). Assigning with area_paths re-applies the
    rules to the project's items straight away. When area_paths or is_default is
    given, the answer's `ownership` says what moved: `moves` (items per from/to
    team), the default team before and after, and `unowned_stories`.

    The assignment runs from active_from to active_to (both optional: since
    ever / open-ended). Outside that period the team does not feed the project.
    The team's sprint calendar is made of the sprints of the projects served at
    each date, and projects served at the same time must keep aligned sprint
    dates (409 SPRINT_DATES_MISALIGNED). To hand the team over from one project
    to the next, use end_and_continue.

    Shares are per project and may sum past 100% for a member — that is an
    over-allocation warning in the UI, never a refusal, because teams really are
    overcommitted and the tool exists to show it.

    By default the whole team's capacity counts. member_names narrows it: to model
    two people who work only on project X while the rest cover everything else,
    assign X with member_names=[those two] and share_pct=100, and the other
    projects with member_names=[everyone else] and their shares. Unknown names
    are refused — no tool creates a person implicitly.

    A share can be days a week instead of a percentage (share_days), and one
    member can have a share of their own (member_shares) — "Anna, 2 days a week
    on X". Days are a fraction of that member's own contract, and absences reduce
    them in proportion, like any share.

    remaining=true makes this the team's catch-all: it gets whatever each
    member's other projects leave, and follows them as they change. A team has
    one such project.

    available_source defaults to 'manual', which changes nothing about the
    project: Available stays whatever a human typed. 'factor' makes it derivable,
    but still writes nothing until someone pushes.
    Takes no edit lock, and writes no sprint.
    Returns the new assignment.
    """
    body: dict = {"project_id": project_id}
    if share_pct is not None:
        body["share_pct"] = share_pct
    if available_source is not None:
        body["available_source"] = available_source
    if units_per_pd is not None:
        body["units_per_pd"] = units_per_pd
    if share_days is not None:
        if share_pct is not None:
            raise ValueError("Give the share as share_pct or as share_days, not both.")
        body["share_days"] = share_days
    if member_names is not None:
        body["all_members"] = False
        body["member_ids"] = [await resolve_member_id(team_id, name) for name in member_names]
    if member_shares:
        body["member_shares"] = await _member_shares_body(team_id, member_shares)
    if remaining:
        body["remaining"] = True
    if active_from is not None:
        body["active_from"] = active_from
    if active_to is not None:
        body["active_to"] = active_to
    if area_paths is not None:
        body["area_paths"] = area_paths
    if is_default is not None:
        body["is_default"] = is_default
    ownership = await _ownership_answer(team_id, project_id, area_paths, is_default)
    result = await call_backend("POST", f"/api/v1/teams/{team_id}/projects", json=body)
    if ownership is not None:
        result["ownership"] = ownership
    return result


@teams_mcp.tool()
async def update_assignment(
    team_id: Annotated[str, Field(pattern=_UUID_RE, description="Team system_id (UUID) — from list_teams")],
    project_id: Annotated[str, Field(pattern=_UUID_RE, description="Project system_id (UUID) this team serves")],
    ctx: Context,
    share_pct: Annotated[
        int | None, Field(default=None, ge=0, le=100, description="New share of the team's capacity")
    ] = None,
    available_source: Annotated[
        str | None, Field(default=None, description="'manual' or 'factor'")
    ] = None,
    units_per_pd: Annotated[
        float | None,
        Field(default=None, gt=0, description="New effort units per person-day (factor projects)"),
    ] = None,
    member_names: Annotated[
        list[str] | None, Field(default=None, min_length=1, max_length=50, description=_SCOPE_NAMES)
    ] = None,
    all_members: Annotated[bool | None, Field(default=None, description=_SCOPE_ALL)] = None,
    share_days: Annotated[
        float | None, Field(default=None, gt=0, le=7, multiple_of=0.5, description=_SHARE_DAYS)
    ] = None,
    member_shares: Annotated[
        list[MemberShareInput] | None,
        Field(
            default=None,
            max_length=50,
            description=_MEMBER_SHARES + " Replaces every member's own share; [] clears them.",
        ),
    ] = None,
    remaining: Annotated[
        bool | None,
        Field(
            default=None,
            description=_REMAINING
            + " false ends it, as does giving a share or members; the project then"
            " counts the whole team at its stored share_pct.",
        ),
    ] = None,
    as_of: Annotated[
        str | None,
        Field(
            default=None,
            description=(
                "YYYY-MM-DD: the share fields correct the allocation version in force on this "
                "date (default today). To change the allocation from a date on, use "
                "add_allocation_version instead."
            ),
        ),
    ] = None,
    area_paths: Annotated[
        list[str] | None,
        Field(
            default=None,
            max_length=50,
            description=(
                "Area paths this team owns on the project, e.g. ['Shop\\Checkout']. An item whose "
                "Area Path is one of them, or lies below one, belongs to this team; the longest "
                "match wins. A path belongs to one team per project (409 AREA_PATH_TAKEN). Replaces the team's whole list; [] clears it."
            ),
        ),
    ] = None,
    is_default: Annotated[
        bool | None,
        Field(
            default=None,
            description=(
                "true makes this the project's default team: the owner of every item no area "
                "path rule and no explicit owner claims. A project has one; the first team "
                "assigned is it, and naming another moves it. false is refused (409 DEFAULT_TEAM_REQUIRED) while it is the default and other teams serve the project: name the new default team instead."
            ),
        ),
    ] = None,
) -> dict:
    """
    Change a project's share, conversion factor, how its Available is produced,
    whose capacity counts for it, or a member's own share of it.

    The share fields **correct** the allocation version in force on as_of
    (today by default) — every day that version covers. A change that starts
    on a date is add_allocation_version. Only supply what you want to change.
    Switching to 'factor' makes Available
    derivable from the team; it does not write it — a push does, and the preview
    (preview_team_capacity) is where a wrong units_per_pd shows up as visibly
    wrong integers before anything is stored.
    Switching back to 'manual' leaves every sprint exactly as it stands.
    member_names replaces the set of members counted for this project (it is
    not added to); all_members=true counts the whole team again.
    share_pct and share_days replace each other: setting one clears the other.
    member_shares replaces every member's own share and leaves who is counted
    alone; leave it out to keep them.
    remaining=true makes it the team's catch-all project (see assign_project) and
    drops any member list; a share or member_names ends that again.

    area_paths replaces the team's area path rules on the project and re-applies
    them to its items: items the new rules claim move to this team, items they
    no longer claim fall back to their feature's team or the default team. Items
    owned by hand keep their owner. is_default=true makes this the default team.
    When area_paths or is_default is given, the answer's `ownership` says what
    moved, as in assign_project.

    Concurrency works as in update_team: the assignment is read and written inside
    one call, quoting the ETag from that read, and a STALE failure is retried once
    from a fresh read.
    There is no unassign tool — removing a team from a project is a human act in
    the web UI, like every other container removal.
    Takes no edit lock, and writes no sprint.
    Returns the updated assignment.
    """
    body: dict = {}
    if share_pct is not None:
        body["share_pct"] = share_pct
    if available_source is not None:
        body["available_source"] = available_source
    if units_per_pd is not None:
        body["units_per_pd"] = units_per_pd
    # all_members wins over member_names, as it does for absences and meetings:
    # an agent that says both means everyone (§8.2.4).
    if all_members:
        body["all_members"] = True
    elif member_names is not None:
        body["all_members"] = False
        body["member_ids"] = [await resolve_member_id(team_id, name) for name in member_names]
    if share_days is not None:
        if share_pct is not None:
            raise ValueError("Give the share as share_pct or as share_days, not both.")
        body["share_days"] = share_days
    if member_shares is not None:
        body["member_shares"] = await _member_shares_body(team_id, member_shares)
    if remaining is not None:
        body["remaining"] = remaining

    if as_of is not None:
        body["as_of"] = as_of
    if area_paths is not None:
        body["area_paths"] = area_paths
    if is_default is not None:
        body["is_default"] = is_default

    async def attempt() -> dict:
        assignment = await _assignment_of(team_id, project_id)
        ownership = await _ownership_answer(team_id, project_id, area_paths, is_default)
        result = await call_backend(
            "PATCH",
            f"/api/v1/teams/{team_id}/projects/{project_id}",
            json=body,
            headers={"If-Match": assignment["etag"]},
        )
        if ownership is not None:
            result["ownership"] = ownership
        return result

    try:
        return await attempt()
    except MCPBackendError as exc:
        if exc.code != "STALE":
            raise
        return await attempt()


# ── Dated allocations and periods (ADR 0020) ─────────────────────────────────
#
# How much of the team a project gets is a history of dated versions, and an
# assignment runs for a period. The tools mirror the working-pattern ones:
# a version is addressed by the date it starts on, omitted fields carry over
# from the version in force then, and every change has a preview.

_ALLOCATION_DATE = (
    "Start date (YYYY-MM-DD) of the allocation version concerned — an assignment's "
    "allocation_from names the one in force; a wrong date is answered with the dates that exist"
)


async def _assignment_on(team_id: str, project_id: str, as_of: str | None = None) -> dict:
    """The assignment with the allocation in force on *as_of*, and its ETag."""
    params = {"as_of": as_of} if as_of else None
    response = await call_backend("GET", f"/api/v1/teams/{team_id}/projects", params=params)
    assignments: list[dict] = response.get("items", [])
    for assignment in assignments:
        if assignment["project_id"] == project_id:
            return assignment
    served = ", ".join(repr(a["project_name"]) for a in assignments) or "(none)"
    raise ValueError(
        f"This team does not serve project {project_id}. It serves: {served}. "
        "Assign it with assign_project first."
    )


async def _allocation_on(team_id: str, project_id: str, effective_from: str) -> dict:
    """The version starting on *effective_from*, with its ETag; the dates that exist otherwise."""
    response = await call_backend(
        "GET", f"/api/v1/teams/{team_id}/projects/{project_id}/allocations"
    )
    versions: list[dict] = response.get("items", [])
    for version in versions:
        if version["effective_from"] == effective_from:
            return version
    dates = ", ".join(v["effective_from"] for v in versions) or "(none)"
    raise ValueError(
        f"No allocation version starts on {effective_from}. Versions start on: {dates}."
    )


async def _allocation_body(
    team_id: str,
    current: dict,
    share_pct: int | None,
    share_days: float | None,
    member_names: list[str] | None,
    all_members: bool | None,
    member_shares: list[MemberShareInput] | None,
    remaining: bool | None,
    note: str | None,
) -> dict:
    """A whole allocation: what is given, and what *current* says for the rest."""
    if share_pct is not None and share_days is not None:
        raise ValueError("Give the share as share_pct or as share_days, not both.")
    if remaining:
        return {"remaining": True, **({"note": note} if note is not None else {})}
    given = any(
        v is not None for v in (share_pct, share_days, member_names, all_members, member_shares)
    )
    if current.get("remaining") and not given and remaining is None:
        return {"remaining": True, "note": note if note is not None else current.get("note")}
    body: dict = {"note": note if note is not None else current.get("note")}
    if share_days is not None:
        body["share_days"] = share_days
    elif share_pct is not None:
        body["share_pct"] = share_pct
    elif current.get("share_days") is not None:
        body["share_days"] = current["share_days"]
    else:
        body["share_pct"] = current.get("share_pct", 100)
    if all_members:
        body["all_members"] = True
        body["member_ids"] = []
    elif member_names is not None:
        body["all_members"] = False
        body["member_ids"] = [await resolve_member_id(team_id, name) for name in member_names]
    else:
        body["all_members"] = current.get("all_members", True)
        body["member_ids"] = [] if body["all_members"] else list(current.get("member_ids", []))
    if member_shares is not None:
        body["member_shares"] = await _member_shares_body(team_id, member_shares)
    else:
        body["member_shares"] = list(current.get("member_shares", []))
    return body


_ShareArg = Annotated[
    int | None, Field(default=None, ge=0, le=100, description="Percentage of each counted member; 0 is a pause")
]
_DaysArg = Annotated[
    float | None, Field(default=None, gt=0, le=7, multiple_of=0.5, description=_SHARE_DAYS)
]
_NamesArg = Annotated[
    list[str] | None, Field(default=None, min_length=1, max_length=50, description=_SCOPE_NAMES)
]
_AllArg = Annotated[bool | None, Field(default=None, description=_SCOPE_ALL)]
_SharesArg = Annotated[
    list[MemberShareInput] | None,
    Field(default=None, max_length=50, description=_MEMBER_SHARES + " Replaces every member's own share."),
]
_RemainingArg = Annotated[bool | None, Field(default=None, description=_REMAINING)]
_NoteArg = Annotated[str | None, Field(default=None, max_length=500, description="Why it changes, e.g. 'Billing ramps up'")]


@teams_mcp.tool()
async def add_allocation_version(
    team_id: Annotated[str, Field(pattern=_UUID_RE, description="Team system_id (UUID) — from list_teams")],
    project_id: Annotated[str, Field(pattern=_UUID_RE, description="Project system_id (UUID) this team serves")],
    effective_from: Annotated[str, Field(description="YYYY-MM-DD: the first day the new allocation holds")],
    ctx: Context,
    share_pct: _ShareArg = None,
    share_days: _DaysArg = None,
    member_names: _NamesArg = None,
    all_members: _AllArg = None,
    member_shares: _SharesArg = None,
    remaining: _RemainingArg = None,
    note: _NoteArg = None,
) -> dict:
    """
    Change how much of the team a project gets **from a date on** — "from
    01.10.2026, 40%". The allocation before that date is kept as it was.

    Omitted fields carry over from the version in force on effective_from, so
    "from 01.10 at 40%" keeps who is counted. share_pct=0 is a pause: the
    project stays assigned and is fed nothing. Posting onto a date a version
    already starts on replaces that version.

    The date must lie inside the assignment's period (409
    ALLOCATION_OUTSIDE_PERIOD). Two projects of a team cannot take the
    remaining capacity on the same day (409 REMAINING_TAKEN, naming the holder).
    Call preview_allocation_change with action "add" first and show the human
    what moves; sprints in closed PIs are listed but not recomputed. Takes no
    edit lock, and writes no sprint. Returns the version.
    """
    current = await _assignment_on(team_id, project_id, as_of=effective_from)
    body = await _allocation_body(
        team_id, current, share_pct, share_days, member_names, all_members, member_shares,
        remaining, note,
    )
    body["effective_from"] = effective_from
    url = f"/api/v1/teams/{team_id}/projects/{project_id}/allocations"
    versions = (await call_backend("GET", url)).get("items", [])
    replaced = next((v for v in versions if v["effective_from"] == effective_from), None)
    extra = {"headers": {"If-Match": replaced["etag"]}} if replaced else {}
    return await call_backend("POST", url, json=body, **extra)


@teams_mcp.tool()
async def update_allocation_version(
    team_id: Annotated[str, Field(pattern=_UUID_RE, description="Team system_id (UUID) — from list_teams")],
    project_id: Annotated[str, Field(pattern=_UUID_RE, description="Project system_id (UUID) this team serves")],
    effective_from: Annotated[str, Field(description=_ALLOCATION_DATE)],
    ctx: Context,
    new_effective_from: Annotated[
        str | None, Field(default=None, description="Move the version to start on this date instead")
    ] = None,
    share_pct: _ShareArg = None,
    share_days: _DaysArg = None,
    member_names: _NamesArg = None,
    all_members: _AllArg = None,
    member_shares: _SharesArg = None,
    remaining: _RemainingArg = None,
    note: _NoteArg = None,
) -> dict:
    """
    Correct an existing allocation version: its date or its values.

    This edits the version in place — use it to fix wrong input, not to record
    a change from a date (that is add_allocation_version). Fields you omit stay
    as they are. Moving a version onto a date another version already starts on
    is refused (409 ALLOCATION_VERSION_DATE_TAKEN).

    Call preview_allocation_change with action "edit" first and show the human
    what moves. Takes no edit lock. Returns the updated version.
    """
    body: dict = {}
    for field, value in (
        ("effective_from", new_effective_from), ("share_pct", share_pct),
        ("share_days", share_days), ("remaining", remaining), ("note", note),
    ):
        if value is not None:
            body[field] = value
    if all_members:
        body["all_members"] = True
    elif member_names is not None:
        body["all_members"] = False
        body["member_ids"] = [await resolve_member_id(team_id, name) for name in member_names]
    if member_shares is not None:
        body["member_shares"] = await _member_shares_body(team_id, member_shares)
    if not body:
        raise ValueError("Nothing to change: name at least one field.")
    version = await _allocation_on(team_id, project_id, effective_from)
    return await call_backend(
        "PATCH",
        f"/api/v1/teams/{team_id}/projects/{project_id}/allocations/{version['system_id']}",
        json=body,
        headers={"If-Match": version["etag"]},
    )


@teams_mcp.tool()
async def delete_allocation_version(
    team_id: Annotated[str, Field(pattern=_UUID_RE, description="Team system_id (UUID) — from list_teams")],
    project_id: Annotated[str, Field(pattern=_UUID_RE, description="Project system_id (UUID) this team serves")],
    effective_from: Annotated[str, Field(description=_ALLOCATION_DATE)],
    ctx: Context,
) -> dict:
    """
    Delete an allocation version entered by mistake. Permanent — there is no undo.

    Its days go back to the version before it. The **earliest** version cannot
    be deleted (409 EARLIEST_VERSION_NOT_DELETABLE) — correct it with
    update_allocation_version instead. Call preview_allocation_change with
    action "delete" first. Takes no edit lock. Returns {"deleted": "<effective_from>"}.
    """
    version = await _allocation_on(team_id, project_id, effective_from)
    await call_backend(
        "DELETE",
        f"/api/v1/teams/{team_id}/projects/{project_id}/allocations/{version['system_id']}",
        headers={"If-Match": version["etag"]},
    )
    return {"deleted": effective_from}


@teams_mcp.tool()
async def change_assignment_period(
    team_id: Annotated[str, Field(pattern=_UUID_RE, description="Team system_id (UUID) — from list_teams")],
    project_id: Annotated[str, Field(pattern=_UUID_RE, description="Project system_id (UUID) this team serves")],
    ctx: Context,
    active_from: Annotated[str | None, Field(default=None, description="First day served. " + _PERIOD)] = None,
    active_to: Annotated[str | None, Field(default=None, description="Last day served. " + _PERIOD)] = None,
) -> dict:
    """
    Set the days the team serves a project. Give both ends: a null end means
    no limit on that side, so omitting active_to makes the assignment open-ended.

    After active_to the team does not feed the project at all; a push leaves
    those sprints at what was last pushed. A version starting after the new end
    would never apply and **is deleted**; so is one superseded before a later
    start. Call preview_allocation_change with action "period" first: its
    deletes_version_ids lists them — tell the human. Takes no edit lock.
    Returns the assignment.
    """
    assignment = await _assignment_on(team_id, project_id)
    return await call_backend(
        "PUT",
        f"/api/v1/teams/{team_id}/projects/{project_id}/period",
        json={"active_from": active_from, "active_to": active_to},
        headers={"If-Match": assignment["etag"]},
    )


async def _continue_body(
    team_id: str,
    project_id: str,
    ends_on: str,
    next_project_id: str,
    starts_on: str | None,
    share_pct: int | None,
    share_days: float | None,
    member_names: list[str] | None,
    all_members: bool | None,
    member_shares: list[MemberShareInput] | None,
    remaining: bool | None,
    available_source: str | None,
    units_per_pd: float | None,
) -> tuple[dict, dict]:
    ending = await _assignment_on(team_id, project_id, as_of=ends_on)
    body = await _allocation_body(
        team_id, ending, share_pct, share_days, member_names, all_members, member_shares,
        remaining, None,
    )
    body.pop("note", None)
    if starts_on is None:
        starts_on = (date.fromisoformat(ends_on) + timedelta(days=1)).isoformat()
    body.update({
        "ends_on": ends_on,
        "project_id": next_project_id,
        "starts_on": starts_on,
        "available_source": available_source or ending.get("available_source", "manual"),
        "units_per_pd": units_per_pd or ending.get("units_per_pd", 1.0),
    })
    return body, ending


@teams_mcp.tool()
async def end_and_continue(
    team_id: Annotated[str, Field(pattern=_UUID_RE, description="Team system_id (UUID) — from list_teams")],
    project_id: Annotated[str, Field(pattern=_UUID_RE, description="The project that ends (UUID)")],
    ends_on: Annotated[str, Field(description="YYYY-MM-DD: the last day the team serves project_id")],
    next_project_id: Annotated[
        str, Field(pattern=_UUID_RE, description="The project the team continues with (UUID), served by no team yet")
    ],
    ctx: Context,
    starts_on: Annotated[
        str | None, Field(default=None, description="First day of the next project; default the day after ends_on. A later date leaves a gap.")
    ] = None,
    share_pct: _ShareArg = None,
    share_days: _DaysArg = None,
    member_names: _NamesArg = None,
    all_members: _AllArg = None,
    member_shares: _SharesArg = None,
    remaining: _RemainingArg = None,
    available_source: Annotated[str | None, Field(default=None, description="'manual' or 'factor'; default the ending project's")] = None,
    units_per_pd: Annotated[float | None, Field(default=None, gt=0, description="Default the ending project's")] = None,
) -> dict:
    """
    End one project and continue with another, in one step — a handover.

    The ending project's period stops on ends_on (versions starting after it
    are deleted, as change_assignment_period does), and next_project_id is
    assigned from starts_on with the ending project's last allocation, changed
    by whatever fields you give. Its sprints must align with the projects served
    at the same time (409 SPRINT_DATES_MISALIGNED); sprints before starts_on do
    not count. Call preview_allocation_change with action "continue" first and
    show the human every project's change. Takes no edit lock, writes no sprint.
    Returns both assignments.
    """
    body, ending = await _continue_body(
        team_id, project_id, ends_on, next_project_id, starts_on, share_pct, share_days,
        member_names, all_members, member_shares, remaining, available_source, units_per_pd,
    )
    response = await call_backend(
        "POST",
        f"/api/v1/teams/{team_id}/projects/{project_id}/end-and-continue",
        json=body,
        headers={"If-Match": ending["etag"]},
    )
    return response


@teams_mcp.tool()
async def preview_allocation_change(
    team_id: Annotated[str, Field(pattern=_UUID_RE, description="Team system_id (UUID) — from list_teams")],
    project_id: Annotated[str, Field(pattern=_UUID_RE, description="Project system_id (UUID) this team serves")],
    action: Annotated[
        Literal["add", "edit", "delete", "period", "continue"],
        Field(
            description=(
                "add / edit / delete: as add_allocation_version, update_allocation_version, "
                "delete_allocation_version. period: as change_assignment_period. "
                "continue: as end_and_continue."
            )
        ),
    ],
    ctx: Context,
    effective_from: Annotated[
        str | None, Field(default=None, description="add: the new version's start. edit/delete: " + _ALLOCATION_DATE)
    ] = None,
    new_effective_from: Annotated[str | None, Field(default=None, description="edit only")] = None,
    active_from: Annotated[str | None, Field(default=None, description="period only. " + _PERIOD)] = None,
    active_to: Annotated[str | None, Field(default=None, description="period only. " + _PERIOD)] = None,
    ends_on: Annotated[str | None, Field(default=None, description="continue only")] = None,
    next_project_id: Annotated[str | None, Field(default=None, description="continue only")] = None,
    starts_on: Annotated[str | None, Field(default=None, description="continue only")] = None,
    share_pct: _ShareArg = None,
    share_days: _DaysArg = None,
    member_names: _NamesArg = None,
    all_members: _AllArg = None,
    member_shares: _SharesArg = None,
    remaining: _RemainingArg = None,
) -> dict:
    """
    Show what an allocation or period change would do, without writing anything.

    Returns the days it touches (affected_from / affected_to, inclusive; null
    means without limit), the versions it would delete (deletes_version_ids),
    and every project whose figure moves in a sprint of the team calendar, with
    before_pd / after_pd and before_coverage / after_coverage. Coverage "none"
    with a null PD means the team does not feed the project in that sprint;
    "part" means only some of its days. Sprints with pi_state "closed" are
    listed but will **not** be recomputed — tell the human.

    Refuses what the write would refuse, with the same error codes. Fields
    carry over exactly as in the matching write tool.
    """
    url = f"/api/v1/teams/{team_id}/projects/{project_id}/allocations/preview"
    if action == "add":
        if effective_from is None:
            raise ValueError("An add needs effective_from.")
        current = await _assignment_on(team_id, project_id, as_of=effective_from)
        body = await _allocation_body(
            team_id, current, share_pct, share_days, member_names, all_members, member_shares,
            remaining, None,
        )
        body.update({"action": "add", "effective_from": effective_from})
    elif action in ("edit", "delete"):
        if effective_from is None:
            raise ValueError(f"An {action} needs effective_from: the version's start date.")
        version = await _allocation_on(team_id, project_id, effective_from)
        body = {"action": action, "version_id": version["system_id"]}
        if action == "edit":
            for field, value in (
                ("effective_from", new_effective_from), ("share_pct", share_pct),
                ("share_days", share_days), ("remaining", remaining),
            ):
                if value is not None:
                    body[field] = value
            if all_members:
                body["all_members"] = True
            elif member_names is not None:
                body["all_members"] = False
                body["member_ids"] = [await resolve_member_id(team_id, n) for n in member_names]
            if member_shares is not None:
                body["member_shares"] = await _member_shares_body(team_id, member_shares)
    elif action == "period":
        body = {"action": "period", "active_from": active_from, "active_to": active_to}
    else:
        if ends_on is None or next_project_id is None:
            raise ValueError("A continue needs ends_on and next_project_id.")
        body, _ending = await _continue_body(
            team_id, project_id, ends_on, next_project_id, starts_on, share_pct, share_days,
            member_names, all_members, member_shares, remaining, None, None,
        )
        body["action"] = "continue"
    return await call_backend("POST", url, json=body)


# ── Absences ──────────────────────────────────────────────────────────────────
#
# These are the only destructive team tools (§8.2.6): an absence is a leaf
# record, and `delete_absence` follows the line this codebase already draws —
# leaves yes, containers no.
#
# They are also the **bulk data path**. The planning inputs live on a Confluence
# page read by a model, not in a CSV, so `bulk_create_absences` writes a whole
# window in one transaction and *replaces* within it rather than appending. That
# is the only rule that survives a re-read of the page after an entry was deleted
# from it — a merge would keep the deleted entry forever (§8.2.7).


def _schedule(
    kind: str,
    start_date: str,
    end_date: str | None,
    start_half: str | None,
    end_half: str | None,
    weekday: int | None,
    halves: list[str] | None,
    interval_weeks: int | None,
    label: str | None,
) -> dict:
    """The schedule rule as the API takes it, with nothing invented."""
    body: dict = {"kind": kind, "start_date": start_date}
    for name, value in (
        ("end_date", end_date),
        ("start_half", start_half),
        ("end_half", end_half),
        ("weekday", weekday),
        ("halves", halves),
        ("interval_weeks", interval_weeks),
        ("label", label),
    ):
        if value is not None:
            body[name] = value
    return body


_KIND = (
    "'range' (a block of consecutive days — a holiday, or a one-day public "
    "holiday), 'weekly' (the same slot every week) or 'interval' (the same slot "
    "every N weeks — a 90% contract's free Friday)"
)
_START_DATE = (
    "For 'range', the first day (YYYY-MM-DD). For 'weekly' and 'interval' this is "
    "the ANCHOR: the first occurrence is the first matching weekday on or after "
    "it, and later ones fall every interval from there. It decides which alternate "
    "weeks are hit, so check the summary in the result before trusting it."
)
_HALVES = "Which halves a recurring rule covers: ['am'], ['pm'] or ['am','pm']"


async def _absence_with_etag(team_id: str, absence_id: str) -> dict:
    absences: list[dict] = (
        await call_backend("GET", f"/api/v1/teams/{team_id}/absences")
    ).get("items", [])
    for row in absences:
        if row["system_id"] == absence_id:
            return row
    raise ValueError(
        f"No absence {absence_id} on this team. Call list_absences to see what exists."
    )


@teams_mcp.tool()
async def create_absence(
    team_id: Annotated[str, Field(pattern=_UUID_RE, description="Team system_id (UUID) — from list_teams")],
    kind: Annotated[str, Field(description=_KIND)],
    start_date: Annotated[str, Field(description=_START_DATE)],
    ctx: Context,
    member_names: Annotated[
        list[str],
        Field(
            max_length=50,
            description=(
                "The people this applies to, by name as list_members reports them. "
                "One record is created per person, each editable afterwards. Leave "
                "empty and set all_members instead for something the whole team is off for. "
                "Public holidays belong in a holiday calendar instead (create_holiday_entry)."
            ),
        ),
    ] = [],
    all_members: Annotated[
        bool,
        Field(
            default=False,
            description=(
                "Apply to everyone currently on the team, e.g. an offsite. "
                "Overrides member_names, and stays right as the team changes, which a "
                "list copied from list_members does not."
            ),
        ),
    ] = False,
    end_date: Annotated[
        str | None,
        Field(
            default=None,
            description=(
                "For 'range', the last day, inclusive — omit for a one-day absence. "
                "For a recurring rule, when it stops; omit for open-ended."
            ),
        ),
    ] = None,
    start_half: Annotated[
        str | None,
        Field(default=None, description="'range' only: 'am' (default) or 'pm' — which half the block opens on"),
    ] = None,
    end_half: Annotated[
        str | None,
        Field(default=None, description="'range' only: 'pm' (default) or 'am' — which half it closes on"),
    ] = None,
    weekday: Annotated[
        int | None,
        Field(default=None, ge=0, le=6, description="Recurring only: 0 = Monday … 6 = Sunday"),
    ] = None,
    halves: Annotated[list[str] | None, Field(default=None, description=_HALVES)] = None,
    interval_weeks: Annotated[
        int | None,
        Field(
            default=None,
            ge=2,
            le=52,
            description="'interval' only: weeks between occurrences. Starts at 2 — every week is kind='weekly'.",
        ),
    ] = None,
    label: Annotated[
        str | None,
        Field(default=None, max_length=100, description="Free text for the human reading the row, e.g. 'Christmas'"),
    ] = None,
) -> dict:
    """
    Record when one or more members are not available.

    There is no absence category — an absence is an absence, and `label` is never
    interpreted by the capacity maths. Absences reduce contracted half-days before
    focus is applied; overlapping ones are counted **once**, never summed. An
    absence on a half-day the member does not work is allowed and simply has no
    effect, so entering an office shutdown for everyone produces no warnings for
    the part-timers.

    Naming several members creates **one record each**, independently editable
    afterwards — that is deliberate, so "everyone's Christmas" can be corrected
    for the one person on call without deleting and recreating the lot. Pass
    all_members=true for the whole team rather than listing everybody: it cannot
    go stale when somebody joins. **Public holidays do not belong here**: put them
    in a shared holiday calendar (create_holiday_entry) and enable it for the team
    (enable_team_calendar), so every team shares one copy and new members get them.
    Unknown names are rejected with the list of members who do exist; no tool
    creates a person implicitly (use create_member).

    A recurring entry has **no per-occurrence exceptions**: editing or deleting
    acts on the whole series. For one stray day, add a one-day 'range' alongside
    it; for a changed pattern, give the rule an end_date and start a new one.

    Takes no edit lock, and writes no sprint — capacity reaches a project only
    through a push.
    Returns every record created, each with a plain-language `summary` of the
    rule. Read that summary: an off-by-one week is invisible in the fields.
    """
    member_ids = await resolve_members(team_id, member_names, all_members)
    if not member_ids:
        raise ValueError(
            "An absence belongs to somebody: name them in member_names, or set "
            "all_members=true for a team-wide entry."
        )
    body = _schedule(
        kind, start_date, end_date, start_half, end_half, weekday, halves, interval_weeks, label
    )
    body["member_ids"] = member_ids
    return await call_backend("POST", f"/api/v1/teams/{team_id}/absences", json=body)


@teams_mcp.tool()
async def update_absence(
    team_id: Annotated[str, Field(pattern=_UUID_RE, description="Team system_id (UUID) — from list_teams")],
    absence_id: Annotated[str, Field(pattern=_UUID_RE, description="Absence system_id (UUID) — from list_absences")],
    ctx: Context,
    kind: Annotated[str | None, Field(default=None, description=_KIND)] = None,
    start_date: Annotated[str | None, Field(default=None, description=_START_DATE)] = None,
    end_date: Annotated[
        str | None, Field(default=None, description="New end date (inclusive), or when a recurrence stops")
    ] = None,
    start_half: Annotated[str | None, Field(default=None, description="'range' only: 'am' or 'pm'")] = None,
    end_half: Annotated[str | None, Field(default=None, description="'range' only: 'am' or 'pm'")] = None,
    weekday: Annotated[
        int | None, Field(default=None, ge=0, le=6, description="Recurring only: 0 = Monday … 6 = Sunday")
    ] = None,
    halves: Annotated[list[str] | None, Field(default=None, description=_HALVES)] = None,
    interval_weeks: Annotated[
        int | None, Field(default=None, ge=2, le=52, description="'interval' only: weeks between occurrences")
    ] = None,
    label: Annotated[str | None, Field(default=None, max_length=100, description="New label")] = None,
) -> dict:
    """
    Change an absence — **the whole series**, always.

    There is no "just this occurrence": recurring entries have no exception list,
    by design. To end a recurrence early, set end_date. To drop one stray day, you
    cannot — end the rule and start a new one, which is the truer record anyway.

    Only supply what you want to change; the patch is merged onto the stored rule
    and the *result* must be coherent, so switching kind to 'weekly' without a
    weekday is refused with INVALID_SCHEDULE.
    The member cannot be changed here: moving an absence to someone else is a
    delete and a create.

    Concurrency works as in update_team — read, write quoting the ETag, one retry
    on STALE.
    Returns the updated absence with its new plain-language summary.
    """
    body: dict = {}
    for name, value in (
        ("kind", kind),
        ("start_date", start_date),
        ("end_date", end_date),
        ("start_half", start_half),
        ("end_half", end_half),
        ("weekday", weekday),
        ("halves", halves),
        ("interval_weeks", interval_weeks),
        ("label", label),
    ):
        if value is not None:
            body[name] = value

    async def attempt() -> dict:
        absence = await _absence_with_etag(team_id, absence_id)
        return await call_backend(
            "PATCH",
            f"/api/v1/teams/{team_id}/absences/{absence_id}",
            json=body,
            headers={"If-Match": absence["etag"]},
        )

    try:
        return await attempt()
    except MCPBackendError as exc:
        if exc.code != "STALE":
            raise
        return await attempt()


@teams_mcp.tool()
async def delete_absence(
    team_id: Annotated[str, Field(pattern=_UUID_RE, description="Team system_id (UUID) — from list_teams")],
    absence_id: Annotated[str, Field(pattern=_UUID_RE, description="Absence system_id (UUID) — from list_absences")],
    ctx: Context,
) -> dict:
    """
    Delete an absence, and with it every occurrence of a recurring one.

    Permanent — this app has no trash. A recurring entry goes as a whole; there is
    no way to remove a single occurrence, because there are no per-occurrence
    exceptions in the model.

    This and delete_meeting are the only destructive team tools: teams, members,
    pattern versions and project assignments are removed by a human in the web UI.
    Capacity for the affected days goes back up immediately, but no sprint changes
    until someone pushes.
    Returns {"deleted": absence_id}.
    """

    async def attempt() -> None:
        absence = await _absence_with_etag(team_id, absence_id)
        await call_backend(
            "DELETE",
            f"/api/v1/teams/{team_id}/absences/{absence_id}",
            headers={"If-Match": absence["etag"]},
        )

    try:
        await attempt()
    except MCPBackendError as exc:
        if exc.code != "STALE":
            raise
        await attempt()
    return {"deleted": absence_id}


def _bulk_body(
    window_from: str, window_to: str, entries: list[dict], dry_run: bool
) -> dict:
    return {
        "window_from": window_from,
        "window_to": window_to,
        "dry_run": dry_run,
        "entries": entries,
    }


_BULK_ENTRIES = (
    "One object per absence rule. Each takes member_names (a list of names as "
    "list_members reports them), kind, start_date, and whatever that kind needs: "
    "end_date, start_half/end_half for 'range'; weekday and halves for 'weekly'; "
    "plus interval_weeks for 'interval'. label is optional free text."
)


@teams_mcp.tool()
async def bulk_create_absences(
    team_id: Annotated[str, Field(pattern=_UUID_RE, description="Team system_id (UUID) — from list_teams")],
    window_from: Annotated[str, Field(description="First day of the window being replaced (YYYY-MM-DD)")],
    window_to: Annotated[str, Field(description="Last day of the window being replaced (YYYY-MM-DD)")],
    entries: Annotated[list[dict], Field(max_length=2000, description=_BULK_ENTRIES)],
    ctx: Context,
) -> dict:
    """
    Replace a team's absences inside a date window, in one transaction.

    This is the import path for the planning page: there is no CSV import for
    teams, because the source is a hand-maintained wiki table whose shape drifts —
    which a model reads well and a parser does not.

    **Replace, not append**: everything the team has anchored inside
    [window_from, window_to] is replaced by `entries`. Membership is decided by an
    absence's start_date, so a recurring rule anchored before the window survives
    even though it reaches into it — pick a window that matches the section of the
    page you read.
    Re-running the same import is therefore idempotent, and an entry deleted from
    the source page disappears here too — which a merge could never do.

    Every unresolved member name is reported **at once**, and nothing is written
    when there are any: spelling variants ("Anders Michel" / "Michel Anders")
    arrive in groups, and a batch that reports one per call is a batch nobody
    finishes. Members are never created implicitly — call create_member first,
    deliberately, and note that there is no way for you to undo that.

    Call preview_bulk_absences with the same arguments first. The review step is
    worth more here than anywhere else in this API: the input is free text a model
    interpreted, and a misread column is caught there rather than in a plan.
    Returns created/deleted counts and every record written.
    """
    return await call_backend(
        "POST",
        f"/api/v1/teams/{team_id}/absences/bulk",
        json=_bulk_body(window_from, window_to, entries, dry_run=False),
    )


@teams_mcp.tool()
async def preview_bulk_absences(
    team_id: Annotated[str, Field(pattern=_UUID_RE, description="Team system_id (UUID) — from list_teams")],
    window_from: Annotated[str, Field(description="First day of the window that would be replaced (YYYY-MM-DD)")],
    window_to: Annotated[str, Field(description="Last day of the window that would be replaced (YYYY-MM-DD)")],
    entries: Annotated[list[dict], Field(max_length=2000, description=_BULK_ENTRIES)],
    ctx: Context,
) -> dict:
    """
    Show what bulk_create_absences would do, without writing anything.

    Same arguments, same validation, no side effects: it reports how many records
    would be created, how many existing ones would be replaced, and — the reason
    to call it — **every member name it could not resolve**.

    Show the result to the human before applying. The input came from free text a
    model interpreted, and this is where a misread column or a name spelled two
    ways is caught, while it is still cheap.
    Returns the same shape as bulk_create_absences with dry_run: true and no
    records.
    """
    return await call_backend(
        "POST",
        f"/api/v1/teams/{team_id}/absences/bulk",
        json=_bulk_body(window_from, window_to, entries, dry_run=True),
    )


async def _ics_choices(
    team_id: str,
    preview: dict,
    *,
    include_uids: list[str] | None,
    exclude_uids: list[str] | None,
    assign: dict[str, str] | None,
) -> list[dict]:
    """The rows an apply writes, from a preview and the agent's choices.

    An event the preview could not match to anyone starts unticked — in a team
    file it is mostly someone else's. Once included (``include_uids``) it has no
    member to write it for, so it must be given one through ``assign``; every
    such event is reported together, as the bulk tools do with unknown names
    (§8.2.7).
    """
    excluded = set(exclude_uids or [])
    included = set(include_uids) if include_uids is not None else None
    assigned = {uid: await resolve_member_id(team_id, name) for uid, name in (assign or {}).items()}

    chosen: dict[tuple[str, str], dict] = {}
    unassigned: list[str] = []
    for candidate in preview.get("candidates", []):
        uid = candidate["source_uid"]
        if uid in excluded:
            continue
        wanted = uid in assigned or (
            uid in included if included is not None else candidate["selected_by_default"]
        )
        if not wanted:
            continue
        member_id = assigned.get(uid) or candidate.get("member_id")
        if member_id is None:
            unassigned.append(f"{candidate['title']!r} (uid {uid}, {candidate['rule_summary']})")
            continue
        chosen[(uid, member_id)] = {"source_uid": uid, "member_id": member_id}
    if unassigned:
        names = ", ".join(repr(m["name"]) for m in await _members_of(team_id))
        raise ValueError(
            "These events match no member: " + "; ".join(unassigned)
            + f". Give each one a member with assign={{uid: name}}, or leave it out with "
            f"exclude_uids. Members: {names}."
        )
    return list(chosen.values())


@teams_mcp.tool()
async def import_absence_ics(
    team_id: Annotated[str, Field(pattern=_UUID_RE, description="Team system_id (UUID) — from list_teams")],
    ics_content: Annotated[str, Field(description="The full text of an iCalendar (.ics) file")],
    ctx: Context,
    member_name: Annotated[
        str | None,
        Field(default=None, description=(
            "The member a personal calendar belongs to. Omit for a team file: each event "
            "is then matched to members by attendee name, or by a full name in its title."
        )),
    ] = None,
    dry_run: Annotated[bool, Field(default=True, description="Preview without writing (default)")] = True,
    window_from: Annotated[
        str | None,
        Field(default=None, description="First day imported absences may be removed from (YYYY-MM-DD). Default: the file's span."),
    ] = None,
    window_to: Annotated[str | None, Field(default=None, description="Last day of that window (YYYY-MM-DD)")] = None,
    include_uids: Annotated[
        list[str] | None,
        Field(default=None, description="Import exactly these event uids. Default: all-day and out-of-office events."),
    ] = None,
    exclude_uids: Annotated[
        list[str] | None, Field(default=None, description="Leave these event uids out, whatever else says")
    ] = None,
    assign: Annotated[
        dict[str, str] | None,
        Field(default=None, description="{uid: member name}: who an event belongs to, overriding the match"),
    ] = None,
    keep_removed: Annotated[
        bool,
        Field(default=False, description="Keep previously imported absences whose event is gone from the file"),
    ] = False,
) -> dict:
    """
    Import absences from an .ics file (an Outlook or Google calendar export).

    Run with dry_run=true (the default) first and show the preview. Each candidate
    has a source_uid, the rule it becomes (rule_summary), the member it matched
    (match: picked | attendee | title | none) and an action (create | update |
    unchanged). Removals are absences imported earlier whose event has gone from
    the file. Skipped events are listed with the reason. A weekly event with
    skipped dates, a changed single occurrence, or a daily/monthly rule cannot be
    stored as an absence.

    **Re-import updates; it doesn't duplicate.** Rows remember their event's UID,
    so a moved vacation updates its row. Absences entered by hand are never
    touched. Removals are limited to the window and to the members this import
    involves.

    By default the import takes all-day and out-of-office events that matched a
    member. It leaves out other timed events (likely meetings), yearly events
    (likely birthdays) and events that matched nobody (likely someone else's).
    To import one of those, name it in `include_uids`; an event that matched
    nobody also needs `assign`. Included events without a member are all
    reported together, and nothing is written until each has one.
    """
    params: dict = {"dry_run": "true"}
    if member_name is not None:
        params["member_id"] = await resolve_member_id(team_id, member_name)
    if window_from is not None:
        params["window_from"] = window_from
    if window_to is not None:
        params["window_to"] = window_to
    url = f"/api/v1/teams/{team_id}/absences/import/ics"
    files = {"file": ("absences.ics", ics_content.encode(), "text/calendar")}

    preview = await call_backend("POST", url, params=params, files=files)
    if dry_run:
        return preview

    selections = await _ics_choices(
        team_id, preview, include_uids=include_uids, exclude_uids=exclude_uids, assign=assign,
    )
    removals = [] if keep_removed else [row["system_id"] for row in preview.get("removals", [])]
    # The preview's window, sent back so the apply reads the file exactly as the
    # preview did — the same yearly expansion, the same removals.
    params = {**params, "dry_run": "false"}
    if preview.get("window_from"):
        params["window_from"], params["window_to"] = preview["window_from"], preview["window_to"]
    return await call_backend(
        "POST", url, params=params, files=files,
        data={"selections": json.dumps(selections), "removals": json.dumps(removals)},
    )


# ── Meetings ──────────────────────────────────────────────────────────────────
#
# A meeting carries the **same schedule rule as an absence** (§3.5) — one shape,
# one generator, one set of validation — plus the three things an absence has no
# use for: the half-day an occurrence starts in, how long it runs, and who
# attends.
#
# Two differences to hold on to when reading these tools beside the absence ones:
#
# 1. **One row, many attendees.** `create_absence` fans a rule out into one record
#    per person; `create_meeting` writes a single row with an attendee set, because
#    a meeting is a shared event and what changes week to week is who is in it.
#    `update_meeting` therefore edits attendance too.
# 2. **A recurring meeting is one row, not one per occurrence.** A daily stand-up
#    over a year is five weekly rules, which is why §9 caps meeting *definitions*
#    at 100 against 2000 absences.
#
# `delete_meeting` joins `delete_absence` as the only destructive team tools: a
# meeting is a leaf record, recreated in one call if removed by mistake (§8.2.6).


_MEETING_KIND = (
    "'range' (a block of consecutive days — a one-off is a one-day range, and each "
    "day of a longer block costs the full duration), 'weekly' (the same slot every "
    "week — a stand-up), 'interval' (every N weeks) or 'sprint' (a named working day "
    "of every sprint in the team's calendar — planning on the first day, review "
    "and retro on the last; prefer it to 'interval' for sprint ceremonies, because it "
    "follows sprints of any length)"
)
_SPRINT_DAY = (
    "'sprint' only: 'first' or 'last' — which edge of every sprint the meeting sits on. "
    "Days are working days (Mon–Fri), so a sprint ending on a Sunday ends on the Friday."
)
_SPRINT_OFFSET = (
    "'sprint' only: working days in from sprint_day, 0–9. 0 is the edge itself; "
    "sprint_day='last', sprint_offset=1 is the day before the last day."
)
_SKIP_SPRINT_DAYS = (
    "'weekly' / 'interval' only: 'none', 'first', 'last' or 'both' — drop occurrences "
    "that land on a sprint's first day, last day, or either ('refinement every "
    "Thursday, except at the sprint change'). Skipped days cost nothing and are listed "
    "in the meeting's `skipped`; they follow the sprint calendar when it moves."
)
_HALF = (
    "The half-day an occurrence STARTS in: 'am' or 'pm'. A meeting is not confined "
    "there — anything longer spills into the rest of the same day — but placement is "
    "what lets it be cancelled against an absence: a meeting starting on a morning "
    "the member is away costs nothing."
)
_DURATION = (
    "How long one occurrence runs, in minutes: 5–480, in steps of 5. Independent of "
    "the attendee's contracted day — an 8 h workshop is fine for a 6 h/day member and "
    "costs their whole day, never more."
)
_ATTENDEES = (
    "Who attends, by name as list_members reports them. May be empty — a meeting "
    "nobody attends is allowed and costs nothing, so the schedule can be entered "
    "first and attendance ticked afterwards."
)
_ALL_MEMBERS = (
    "Everyone currently on the team attends — 'the whole team is in the stand-up' "
    "without listing them. Overrides member_names."
)


def _meeting_body(
    title: str | None,
    kind: str | None,
    start_date: str | None,
    end_date: str | None,
    weekday: int | None,
    interval_weeks: int | None,
    half: str | None,
    duration_minutes: int | None,
    sprint_day: str | None = None,
    sprint_offset: int | None = None,
    skip_sprint_days: str | None = None,
) -> dict:
    """The meeting fields as the API takes them, with nothing invented."""
    body: dict = {}
    for name, value in (
        ("title", title),
        ("kind", kind),
        ("start_date", start_date),
        ("end_date", end_date),
        ("weekday", weekday),
        ("interval_weeks", interval_weeks),
        ("half", half),
        ("duration_minutes", duration_minutes),
        ("sprint_day", sprint_day),
        ("sprint_offset", sprint_offset),
        ("skip_sprint_days", skip_sprint_days),
    ):
        if value is not None:
            body[name] = value
    return body


async def _meeting_with_etag(team_id: str, meeting_id: str) -> dict:
    meetings: list[dict] = (
        await call_backend("GET", f"/api/v1/teams/{team_id}/meetings")
    ).get("items", [])
    for row in meetings:
        if row["system_id"] == meeting_id:
            return row
    raise ValueError(
        f"No meeting {meeting_id} on this team. Call list_meetings to see what exists."
    )


@teams_mcp.tool()
async def create_meeting(
    team_id: Annotated[str, Field(pattern=_UUID_RE, description="Team system_id (UUID) — from list_teams")],
    title: Annotated[str, Field(max_length=100, description="What the meeting is called")],
    kind: Annotated[str, Field(description=_MEETING_KIND)],
    start_date: Annotated[str, Field(description=_START_DATE)],
    duration_minutes: Annotated[int, Field(ge=5, le=480, description=_DURATION)],
    ctx: Context,
    end_date: Annotated[
        str | None,
        Field(
            default=None,
            description=(
                "For 'range', the last day, inclusive — omit for a one-off. For a "
                "recurring rule, when it stops; omit for open-ended."
            ),
        ),
    ] = None,
    weekday: Annotated[
        int | None,
        Field(default=None, ge=0, le=6, description="Recurring only: 0 = Monday … 6 = Sunday"),
    ] = None,
    interval_weeks: Annotated[
        int | None,
        Field(
            default=None,
            ge=2,
            le=52,
            description="'interval' only: weeks between occurrences. Starts at 2 — every week is kind='weekly'.",
        ),
    ] = None,
    half: Annotated[str, Field(default="am", description=_HALF)] = "am",
    sprint_day: Annotated[str | None, Field(default=None, description=_SPRINT_DAY)] = None,
    sprint_offset: Annotated[
        int | None, Field(default=None, ge=0, le=9, description=_SPRINT_OFFSET)
    ] = None,
    skip_sprint_days: Annotated[
        str | None, Field(default=None, description=_SKIP_SPRINT_DAYS)
    ] = None,
    member_names: Annotated[list[str], Field(max_length=50, description=_ATTENDEES)] = [],
    all_members: Annotated[bool, Field(default=False, description=_ALL_MEMBERS)] = False,
) -> dict:
    """
    Add a meeting: booked time that comes off capacity before focus is applied.

    A meeting is **one row with an attendee set**, not one row per person and not
    one row per occurrence — a daily stand-up over a year is one weekly rule per
    weekday. That is why a team holds at most 100 meetings and why the recurrence
    shape matters: use 'weekly' or 'interval' rather than creating occurrences.

    What an occurrence costs is not simply its length. It consumes hours from the
    half-day it starts in, spills into the other half of the same day, and stops
    at the hours that survived absences: an 8 h workshop for a 6 h/day member
    costs their whole day and no more, and a meeting starting on a half the member
    is absent costs nothing at all. Do not also raise focus to account for
    meetings, or the time is paid for twice.

    Sprint ceremonies belong on kind='sprint', and a regular meeting that gives way
    to them on sprint-change days takes skip_sprint_days — then the day is charged
    once, for the ceremony, rather than for both. Both read the team calendar —
    the sprints of the projects it serves at each date; a team with no project
    has no sprint days yet.

    Unknown attendee names are rejected with the list of members who exist; no
    tool creates a person implicitly (use create_member).
    Takes no edit lock and writes no sprint — capacity reaches a project only
    through a push.
    Returns the meeting with a plain-language `summary` of its schedule. Read it:
    an off-by-one week is invisible in the fields and obvious in the sentence.
    """
    body = _meeting_body(
        title, kind, start_date, end_date, weekday, interval_weeks, half, duration_minutes,
        sprint_day, sprint_offset, skip_sprint_days,
    )
    body["member_ids"] = await resolve_members(team_id, member_names, all_members)
    return await call_backend("POST", f"/api/v1/teams/{team_id}/meetings", json=body)


@teams_mcp.tool()
async def update_meeting(
    team_id: Annotated[str, Field(pattern=_UUID_RE, description="Team system_id (UUID) — from list_teams")],
    meeting_id: Annotated[str, Field(pattern=_UUID_RE, description="Meeting system_id (UUID) — from list_meetings")],
    ctx: Context,
    title: Annotated[str | None, Field(default=None, max_length=100, description="New title")] = None,
    kind: Annotated[str | None, Field(default=None, description=_MEETING_KIND)] = None,
    start_date: Annotated[str | None, Field(default=None, description=_START_DATE)] = None,
    end_date: Annotated[
        str | None, Field(default=None, description="New end date, or when a recurrence stops")
    ] = None,
    weekday: Annotated[
        int | None, Field(default=None, ge=0, le=6, description="Recurring only: 0 = Monday … 6 = Sunday")
    ] = None,
    interval_weeks: Annotated[
        int | None, Field(default=None, ge=2, le=52, description="'interval' only: weeks between occurrences")
    ] = None,
    half: Annotated[str | None, Field(default=None, description=_HALF)] = None,
    duration_minutes: Annotated[int | None, Field(default=None, ge=5, le=480, description=_DURATION)] = None,
    sprint_day: Annotated[str | None, Field(default=None, description=_SPRINT_DAY)] = None,
    sprint_offset: Annotated[
        int | None, Field(default=None, ge=0, le=9, description=_SPRINT_OFFSET)
    ] = None,
    skip_sprint_days: Annotated[
        str | None, Field(default=None, description=_SKIP_SPRINT_DAYS)
    ] = None,
    member_names: Annotated[
        list[str] | None,
        Field(
            default=None,
            max_length=50,
            description=(
                "Replaces the attendee list when given; omit to leave attendance "
                "untouched. Send the whole set, not a difference."
            ),
        ),
    ] = None,
    all_members: Annotated[bool, Field(default=False, description=_ALL_MEMBERS)] = False,
) -> dict:
    """
    Change a meeting — **the whole series**, always — and optionally who attends.

    There is no "just this occurrence": recurring entries have no exception list,
    by design. To end a recurrence early, set end_date; to move it, change the
    rule and accept that every occurrence moves. The one rule-level skip is
    skip_sprint_days, which drops the occurrences on sprint-change days.

    Attendance is edited here rather than through a tool of its own, because it
    belongs to the meeting and shares its concurrency token. Omit both
    member_names and all_members to leave the attendee set alone; sending
    member_names **replaces** it, so include everyone who should still be in.

    Only supply what you want to change; the patch is merged onto the stored rule
    and the *result* must be coherent, so switching kind to 'weekly' without a
    weekday is refused with INVALID_SCHEDULE.
    Concurrency works as in update_team — read, write quoting the ETag, one retry
    on STALE.
    Returns the updated meeting with its new summary.
    """
    body = _meeting_body(
        title, kind, start_date, end_date, weekday, interval_weeks, half, duration_minutes,
        sprint_day, sprint_offset, skip_sprint_days,
    )
    if all_members or member_names is not None:
        body["member_ids"] = await resolve_members(team_id, member_names or [], all_members)

    async def attempt() -> dict:
        meeting = await _meeting_with_etag(team_id, meeting_id)
        return await call_backend(
            "PATCH",
            f"/api/v1/teams/{team_id}/meetings/{meeting_id}",
            json=body,
            headers={"If-Match": meeting["etag"]},
        )

    try:
        return await attempt()
    except MCPBackendError as exc:
        if exc.code != "STALE":
            raise
        return await attempt()


@teams_mcp.tool()
async def delete_meeting(
    team_id: Annotated[str, Field(pattern=_UUID_RE, description="Team system_id (UUID) — from list_teams")],
    meeting_id: Annotated[str, Field(pattern=_UUID_RE, description="Meeting system_id (UUID) — from list_meetings")],
    ctx: Context,
) -> dict:
    """
    Delete a meeting, its attendance, and every occurrence of a recurring one.

    Permanent — this app has no trash. A recurring meeting goes as a whole; there
    is no way to remove a single occurrence, because there are no per-occurrence
    exceptions in the model.

    This and delete_absence are the only destructive team tools: teams, members,
    pattern versions and project assignments are removed by a human in the web UI.
    Capacity for the affected days goes back up immediately, but no sprint changes
    until someone pushes.
    Returns {"deleted": meeting_id}.
    """

    async def attempt() -> None:
        meeting = await _meeting_with_etag(team_id, meeting_id)
        await call_backend(
            "DELETE",
            f"/api/v1/teams/{team_id}/meetings/{meeting_id}",
            headers={"If-Match": meeting["etag"]},
        )

    try:
        await attempt()
    except MCPBackendError as exc:
        if exc.code != "STALE":
            raise
        await attempt()
    return {"deleted": meeting_id}


_MEETING_ENTRIES = (
    "One object per meeting definition. Each takes title, kind, start_date, "
    "duration_minutes and half, plus whatever that kind needs: end_date for a "
    "'range'; weekday for 'weekly'; weekday and interval_weeks for 'interval'; "
    "sprint_day ('first' | 'last') and optionally sprint_offset for 'sprint'. A "
    "weekly or interval entry may add skip_sprint_days ('first' | 'last' | 'both'). "
    "Attendance is member_names (a list of names as list_members reports them) or "
    "all_members: true."
)


@teams_mcp.tool()
async def bulk_create_meetings(
    team_id: Annotated[str, Field(pattern=_UUID_RE, description="Team system_id (UUID) — from list_teams")],
    window_from: Annotated[str, Field(description="First day of the window being replaced (YYYY-MM-DD)")],
    window_to: Annotated[str, Field(description="Last day of the window being replaced (YYYY-MM-DD)")],
    entries: Annotated[list[dict], Field(max_length=100, description=_MEETING_ENTRIES)],
    ctx: Context,
    dry_run: Annotated[
        bool,
        Field(
            default=False,
            description=(
                "Report what would be created and replaced without writing anything. "
                "Worth a call first: the input is free text a model interpreted."
            ),
        ),
    ] = False,
) -> dict:
    """
    Replace a team's meetings anchored inside a date window, in one transaction.

    The import path for the meeting calendar, which lives on the same wiki page
    the absences do — there is no CSV import for teams.

    **Replace, not append**: every meeting the team has anchored inside
    [window_from, window_to] is replaced by `entries`, so re-running an unchanged
    import writes the same rows and a meeting deleted from the source disappears
    here too. Membership is decided by a meeting's start_date, so a stand-up
    anchored last year survives a window covering next month even though it occurs
    inside it — pick a window matching the section you read.

    Remember that recurrence collapses occurrences: a daily stand-up is five
    weekly entries, not one per day, and a team holds at most 100 definitions.
    Every unresolved attendee name is reported **at once**, and nothing is written
    when there are any. Members are never created implicitly.
    Returns created/deleted counts and every meeting written.
    """
    return await call_backend(
        "POST",
        f"/api/v1/teams/{team_id}/meetings/bulk",
        json={
            "window_from": window_from,
            "window_to": window_to,
            "dry_run": dry_run,
            "entries": entries,
        },
    )


@teams_mcp.tool()
async def push_team_capacity(
    team_id: Annotated[str, Field(pattern=_UUID_RE, description="Team system_id (UUID) — from list_teams")],
    project_id: Annotated[
        str,
        Field(pattern=_UUID_RE, description="Project system_id (UUID) this team serves"),
    ],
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
    Write a team's computed capacity into one project's sprint Available values.

    **Preview first.** `preview_team_capacity` shows exactly the integers this
    writes and never writes anything; a wrong `units_per_pd` shows up there as
    visibly wrong numbers, which is the whole reason the push is review-then-apply.

    Writes **only this team's** Available — other teams serving the project keep
    theirs, and the sprint's Available is the sum — and only on sprints of `draft`
    or `in_progress` PIs. A closed PI keeps the numbers it was closed with. Rounding is half-up per
    sprint independently — so a PI's total is the sum of the stored integers, not
    the rounded sum of the floats.

    **Idempotent**: pushing twice with nothing changed writes nothing and reports
    `no_change`. A project whose `available_source` is `manual` is a 409
    (`AVAILABLE_SOURCE_IS_MANUAL`) rather than a silent no-op — switch it to
    `factor` with update_assignment first.

    Unlike every other team tool this one acquires the project's edit lock, because
    it writes project data: it fails with 409 if a human editor holds the lock.
    Returns the per-project result: status, sprints updated, and the total delta.
    """
    # Several teams can serve a project: the push names its team. Checking the
    # assignment here turns a wrong team_id into a message naming what it serves.
    served = await call_backend("GET", f"/api/v1/teams/{team_id}/projects")
    names = {row["project_id"]: row["project_name"] for row in served.get("items", [])}
    if project_id not in names:
        listed = ", ".join(repr(name) for name in names.values()) or "(none)"
        raise ValueError(
            f"This team does not serve project {project_id}. It serves: {listed}. "
            "Assign it with assign_project first."
        )

    params = [f"team_id={team_id}"]
    if date_from:
        params.append(f"from={date_from}")
    if date_to:
        params.append(f"to={date_to}")
    query = ("?" + "&".join(params)) if params else ""

    async with edit_lock(project_id):
        return await call_backend(
            "POST", f"/api/v1/projects/{project_id}/team-capacity/apply{query}"
        )
