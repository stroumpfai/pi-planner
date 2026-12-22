from datetime import date
from typing import Annotated, Literal, get_args

from pydantic import BaseModel, Field, field_validator, model_validator

from app.schemas.common import UtcDatetime

# spec/teams.md §9. A hard stop, not a soft one: 50 teams is far past the point
# where the landing page is still readable, and the list is not paginated.
MAX_TEAMS = 50

# A team's colour: its pill on every project card, the tint of its card and lane on
# the home page, and the strip of the cards it owns. Stored, not hashed from the id —
# a hash gives teams a shared colour far too often. Keys, not hex: the frontend owns
# how each one looks in light and dark (``utils/teamColors.ts``).
#
# Twelve, one per team a project can take (ADR 0028). The last four were appended:
# the order is the order ``least_used_color`` hands them out in, so the first eight
# teams of an installation still get the colours they always did. ``ochre`` and
# ``olive`` were ``amber`` and ``lime`` until the retuned colours stopped looking
# like those names; only a team file may still say the old ones
# (``services.team_colors.LEGACY_TEAM_COLORS``).
TeamColor = Literal[
    "indigo", "teal", "pink", "ochre", "sky", "violet", "olive", "rose",
    "green", "orange", "wine", "slate",
]
TEAM_COLORS: tuple[str, ...] = get_args(TeamColor)


class TeamCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)
    description: str | None = Field(None, max_length=2000)
    # The divisor that turns hours into person-days (§5.2). A team field rather
    # than a hardcoded 8 because a 37.5 h week is ordinary, and a 7.5 h day would
    # otherwise inflate every headline figure by 6.7%.
    normal_day_hours: float = Field(8.0, ge=1.0, le=24.0)
    # Omitted → the server picks the least-used colour.
    color: TeamColor | None = None


class TeamUpdate(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=100)
    description: str | None = Field(None, max_length=2000)
    normal_day_hours: float | None = Field(None, ge=1.0, le=24.0)
    color: TeamColor | None = None
    # Sprints the Achievement forecast averages over (spec/achievement-forecast.md §3.4).
    forecast_sprints: int | None = Field(None, ge=1, le=12)


class MemberLoad(BaseModel):
    member_id: str
    name: str
    # Σ of the member's share in every project that counts them, as a percentage
    # of their current contract — shares in days converted against it (§6.3.3).
    share_pct: float
    # The same load in days a week, and the days the current contract owes.
    days_per_week: float
    contracted_days: float
    # What the member's projects leave of their current contract, in days a week,
    # not counting the team's remaining project — the part such a project takes
    # or would take (§6.3.4). Never below 0.
    remaining_days: float = 0.0


class UpcomingOverload(BaseModel):
    """A member who will be over 100% from a later date, though not today (ADR 0020)."""

    member_id: str
    name: str
    from_date: date
    share_pct: float


class TeamResponse(BaseModel):
    """A team, with the two counts the landing page reads.

    Teams are not planning items: the dual-ID system does not apply, so there is
    no ``id`` beside ``system_id`` here (§3.1).
    """

    system_id: str
    name: str
    description: str | None
    normal_day_hours: float
    color: TeamColor
    # Sprints the Achievement forecast averages over, 1–12 (spec/achievement-forecast.md §3.4).
    forecast_sprints: int
    member_count: int = 0
    # The projects this team serves, in the order of their periods. The home page builds the
    # reverse map from it to fill each project row's Team column, so a project
    # never has to carry a team field of its own.
    project_ids: list[str] = []
    # What share of the team each of those projects takes, keyed by project id.
    # It rides along with the ids because the home page shows "Platform · 70%"
    # on the project row, and a second request per team to learn one integer
    # would be a request per row on the landing page (§7.1).
    project_shares: dict[str, int] = {}
    # For projects whose share is entered in days a week, that figure — it wins
    # over the percentage above (§6.3.2).
    project_share_days: dict[str, float] = {}
    # The project taking the team's remaining capacity, if any: its share above
    # is not read (§6.3.4, ADR 0012).
    remaining_project_id: str | None = None
    # Σ share_pct over the projects each counting member's capacity reaches —
    # what "over-allocated" means once an assignment can count only some members
    # (§6.3, ADR 0009). Current members who count towards capacity, in display order.
    member_loads: list[MemberLoad] = []
    # Members whose load passes 100% on a later date as the allocations stand.
    upcoming_overloads: list[UpcomingOverload] = []
    created_at: UtcDatetime
    modified_at: UtcDatetime

    model_config = {"from_attributes": True}


# spec/teams.md §9. Both are hard stops. 50 members is already a planning team
# nobody can read on one screen, and 50 versions is a contract that changed every
# month for four years.
MAX_MEMBERS_PER_TEAM = 50
MAX_PATTERN_VERSIONS_PER_MEMBER = 50

# The 14 half-day booleans, in the order the grid draws them (§3.3).
HALF_DAY_FIELDS: tuple[str, ...] = (
    "mon_am", "mon_pm", "tue_am", "tue_pm", "wed_am", "wed_pm", "thu_am", "thu_pm",
    "fri_am", "fri_pm", "sat_am", "sat_pm", "sun_am", "sun_pm",
)

# focus moves in steps of 0.05 (§3.3). Checked with a tolerance because 0.85
# arrives from JSON as 0.8500000000000001 often enough to matter.
_FOCUS_STEP = 0.05
_FOCUS_TOLERANCE = 1e-6


def _validate_focus(value: float) -> float:
    steps = value / _FOCUS_STEP
    if abs(steps - round(steps)) > _FOCUS_TOLERANCE:
        raise ValueError("focus moves in steps of 0.05 (e.g. 0.7, 0.75, 0.8)")
    return value



class TeamImportResponse(TeamResponse):
    """The imported team, plus what the import could not apply as written.

    Holiday calendars are shared, so an import reuses an existing calendar rather
    than editing it, and says so here (public-holidays.md §8.2).
    """

    import_notes: list[str] = []

class PatternFields(BaseModel):
    """The contract itself: which half-days are owed, how long they are, and focus.

    Every field here is versioned. The member row holds only what has no date —
    who they are, and when they joined and left (§3.3).
    """

    mon_am: bool = True
    mon_pm: bool = True
    tue_am: bool = True
    tue_pm: bool = True
    wed_am: bool = True
    wed_pm: bool = True
    thu_am: bool = True
    thu_pm: bool = True
    fri_am: bool = True
    fri_pm: bool = True
    sat_am: bool = False
    sat_pm: bool = False
    sun_am: bool = False
    sun_pm: bool = False
    # Hours in one *full* contracted day — not the person-day divisor, which is
    # the team's normal_day_hours and is shared by everyone (§5.2).
    hours_per_day: float = Field(8.0, ge=1.0, le=12.0)
    focus: float = Field(1.0, ge=0.1, le=1.0)
    note: str | None = Field(None, max_length=100)

    @field_validator("focus")
    @classmethod
    def _focus_step(cls, value: float) -> float:
        return _validate_focus(value)


class PatternVersionCreate(PatternFields):
    """A new version, or an edit of the one already on that date.

    Posting a version whose ``effective_from`` already exists **edits** it rather
    than creating a duplicate (§3.3) — one date, one version, and no way to
    express a gap or an overlap.
    """

    effective_from: date


class FirstPatternVersion(PatternFields):
    """The version created with the member, in the same transaction.

    ``effective_from`` is optional here alone: it defaults to the member's
    ``active_from``, or today when that is blank, which is what the create-member
    form does (§3.3).
    """

    effective_from: date | None = None


class PatternVersionUpdate(BaseModel):
    mon_am: bool | None = None
    mon_pm: bool | None = None
    tue_am: bool | None = None
    tue_pm: bool | None = None
    wed_am: bool | None = None
    wed_pm: bool | None = None
    thu_am: bool | None = None
    thu_pm: bool | None = None
    fri_am: bool | None = None
    fri_pm: bool | None = None
    sat_am: bool | None = None
    sat_pm: bool | None = None
    sun_am: bool | None = None
    sun_pm: bool | None = None
    hours_per_day: float | None = Field(None, ge=1.0, le=12.0)
    focus: float | None = Field(None, ge=0.1, le=1.0)
    note: str | None = Field(None, max_length=100)
    effective_from: date | None = None

    @field_validator("focus")
    @classmethod
    def _focus_step(cls, value: float | None) -> float | None:
        return None if value is None else _validate_focus(value)


class PatternVersionResponse(BaseModel):
    """A stored version.

    The fields are declared here rather than inherited from ``PatternFields``
    because a stored row always has all fourteen booleans, a day length and a
    focus — none of them optional. Inheriting the defaults would publish them as
    optional in the schema, and the generated client would then make every reader
    invent a fallback for a value the row is guaranteed to carry.
    """

    system_id: str
    member_id: str
    effective_from: date
    mon_am: bool
    mon_pm: bool
    tue_am: bool
    tue_pm: bool
    wed_am: bool
    wed_pm: bool
    thu_am: bool
    thu_pm: bool
    fri_am: bool
    fri_pm: bool
    sat_am: bool
    sat_pm: bool
    sun_am: bool
    sun_pm: bool
    hours_per_day: float
    focus: float
    note: str | None
    created_at: UtcDatetime
    modified_at: UtcDatetime
    # The tag a PATCH or DELETE of this version must quote in If-Match. Carried in
    # the body because a version is only ever read as part of a collection, and a
    # header can only describe one row (§4.2).
    etag: str = ""
    # True when this version repeats the one before it — same half-days, hours and
    # focus — and so changes nothing. A hint for the Versions drawer, never acted
    # on: deleting such a version is the user's call (ADR 0019). Only the version
    # list sets it; a single version read elsewhere has no neighbour to compare.
    same_as_previous: bool = False

    model_config = {"from_attributes": True}


class PatternChangeAdd(PatternFields):
    """Preview a new version — or, on a date already taken, the replacement of it."""

    action: Literal["add"]
    effective_from: date


class PatternChangeRedate(BaseModel):
    """Preview moving a version to another start date."""

    action: Literal["redate"]
    version_id: str
    effective_from: date


class PatternChangeDelete(BaseModel):
    """Preview deleting a version, whose days go back to the one before it."""

    action: Literal["delete"]
    version_id: str


PatternChange = Annotated[
    PatternChangeAdd | PatternChangeRedate | PatternChangeDelete,
    Field(discriminator="action"),
]


class PatternPreviewSprint(BaseModel):
    """One sprint whose capacity for this member the change would move."""

    sprint_id: str
    pi_id: str
    pi_name: str
    pi_state: str
    label: str
    start_date: date
    end_date: date
    # The member's own person-days in this sprint, before and after the change.
    before_pd: float
    after_pd: float


class PatternChangePreview(BaseModel):
    """What a working-pattern change would do, written nowhere (ADR 0019).

    ``changes_anything`` is False when every day keeps its values — deleting a
    version that repeats the one before it, say. Otherwise ``affected_from`` and
    ``affected_to`` bound the days it touches, inclusive: ``affected_from`` is
    null when the change reaches back without limit (the earliest version
    changed), ``affected_to`` when it runs on indefinitely.

    ``sprints`` lists only sprints whose figure moves, from the team's calendar
    (§7.0.1); ``has_calendar`` is False for a team with no project, which
    has no sprints to show. Sprints of closed PIs are included and named by
    ``pi_state``: they are not recomputed, and the drawer says so.
    """

    changes_anything: bool
    affected_from: date | None = None
    affected_to: date | None = None
    # The version an add would overwrite, when its date is taken.
    replaces_version_id: str | None = None
    counts_towards_capacity: bool
    has_calendar: bool
    sprints: list[PatternPreviewSprint] = []


class MemberCreate(BaseModel):
    """A member and their first working pattern, created together.

    They cannot be separated: a member with no version has no contracted
    half-days, which computes as zero capacity and reads as a bug rather than as
    missing data (§3.3).
    """

    name: str = Field(..., min_length=1, max_length=100)
    # Descriptive free text — never read by the capacity maths, and deliberately
    # not a vocabulary table: there is no roles list for anyone to administer (§3.2).
    role: str | None = Field(None, max_length=50)
    organisation: str | None = Field(None, max_length=50)
    active_from: date | None = None
    active_to: date | None = None
    # Off for someone tracked for their absences only — their capacity is shown
    # but never totalled, shared out to projects, or pushed (§3.2).
    counts_towards_capacity: bool = True
    pattern: FirstPatternVersion = Field(default_factory=FirstPatternVersion)

    @model_validator(mode="after")
    def _validity_ordered(self) -> "MemberCreate":
        if self.active_from and self.active_to and self.active_to < self.active_from:
            raise ValueError("active_to cannot fall before active_from")
        return self


class MemberUpdate(BaseModel):
    """Identity and validity only.

    Hours and focus are absent on purpose: changing them means dating a new
    version, not overwriting a field, so they are reachable only through the
    working-days endpoints (§3.3, §7.2).
    """

    name: str | None = Field(None, min_length=1, max_length=100)
    role: str | None = Field(None, max_length=50)
    organisation: str | None = Field(None, max_length=50)
    active_from: date | None = None
    active_to: date | None = None
    counts_towards_capacity: bool | None = None


class MemberReorder(BaseModel):
    order: list[str]


class MemberResponse(BaseModel):
    """A member as every team view reads them.

    ``effective_version`` is the version in force on the requested ``as_of`` date,
    which is what makes one endpoint serve both views: Members shows today's
    hours and focus read-only, and Working days shows the same fields for any date
    the picker names (§7.2, §7.3).
    """

    system_id: str
    team_id: str
    name: str
    role: str | None
    organisation: str | None
    active_from: date | None
    active_to: date | None
    counts_towards_capacity: bool
    order_index: int
    created_at: UtcDatetime
    modified_at: UtcDatetime
    etag: str = ""

    # Never null in practice — a member always has at least one version, and the
    # earliest extends backwards without limit, so every date resolves (§3.3).
    effective_version: PatternVersionResponse | None = None
    # One marker per version, ascending: the row's timeline in the Working days
    # view. The full versions are a separate read; this is what a list needs.
    version_dates: list[date] = []
    # What deleting this member would take with them (§10). The confirm dialog
    # states the counts, so it reads them off the row it is already showing.
    absence_count: int = 0
    meeting_count: int = 0

    model_config = {"from_attributes": True}


# spec/teams.md §9. Twenty projects is already a team serving more products than
# its share percentages can meaningfully divide.
MAX_PROJECTS_PER_TEAM = 20
#: Teams one project may be served by (ADR 0028): the sprint header lists them.
MAX_TEAMS_PER_PROJECT = 12

#: How a project's Available budget is produced (§6.4). "velocity" is Phase 2 and
#: is deliberately absent: nothing can compute it on today's data (§6.5).
AvailableSource = Literal["manual", "factor"]


#: A share in days a week: half-day steps, as patterns and absences are entered,
#: and never more than a week (§6.3.2).
ShareDays = Annotated[float, Field(gt=0, le=7, multiple_of=0.5)]


class MemberShare(BaseModel):
    """One member's own share of a project, overriding the assignment's (ADR 0010).

    Exactly one of a percentage or days a week.
    """

    member_id: str
    share_pct: int | None = Field(None, ge=1, le=100)
    share_days: ShareDays | None = None

    @model_validator(mode="after")
    def _exactly_one(self) -> "MemberShare":
        if (self.share_pct is None) == (self.share_days is None):
            raise ValueError("Give a member's share as a percentage or as days a week — one of them")
        return self


# 0–100. 0 is a pause: still assigned, fed nothing (ADR 0020). Shares summing over
# 100% warn but never block: teams really are overcommitted, and refusing to
# represent that hides what the tool exists to reveal (§6.3).
SharePct = Annotated[int, Field(ge=0, le=100)]

# spec/teams.md §9: a history that changed every month for four years.
MAX_ALLOCATION_VERSIONS = 50

_REMAINING_ALONE = "The remaining capacity is the whole team's: give no share or members with it"


class AllocationFields(BaseModel):
    """How much of the team a project gets: one allocation version (ADR 0020).

    ``share_pct`` or ``share_days`` is each counted member's share unless they
    have one of their own; ``all_members`` off counts only ``member_ids`` (ADR
    0009); ``remaining`` takes what the team's other projects leave (ADR 0012).
    """

    share_pct: SharePct = 100
    # The share in days a week instead: each counted member gives this many of
    # their own days (§6.3.2). Not with share_pct as well.
    share_days: ShareDays | None = None
    all_members: bool = True
    member_ids: list[str] = Field(default_factory=list, max_length=MAX_MEMBERS_PER_TEAM)
    # Members with a share of their own (ADR 0010). On a scoped version they are
    # counted whether or not member_ids lists them.
    member_shares: list[MemberShare] = Field(default_factory=list, max_length=MAX_MEMBERS_PER_TEAM)
    remaining: bool = False
    note: str | None = Field(None, max_length=500)

    @model_validator(mode="after")
    def _one_unit(self) -> "AllocationFields":
        if self.share_days is not None and "share_pct" in self.model_fields_set:
            raise ValueError("Give the share as a percentage or as days a week, not both")
        if self.remaining and (
            {"share_pct", "share_days", "member_ids", "member_shares"} & self.model_fields_set
            or not self.all_members
        ):
            raise ValueError(_REMAINING_ALONE)
        return self


class AssignmentPeriod(BaseModel):
    """The days a team serves a project, inclusive; null: since ever / open-ended."""

    active_from: date | None = None
    active_to: date | None = None

    @model_validator(mode="after")
    def _ordered(self) -> "AssignmentPeriod":
        if (
            self.active_from is not None
            and self.active_to is not None
            and self.active_to < self.active_from
        ):
            raise ValueError("The period cannot end before it starts")
        return self


#: Area paths one team may list on one project (ADR 0027).
MAX_AREA_PATHS = 50

AreaPath = Annotated[str, Field(min_length=1, max_length=500)]
AreaPaths = Annotated[list[AreaPath], Field(max_length=MAX_AREA_PATHS)]


class TeamProjectCreate(AllocationFields, AssignmentPeriod):
    """Assign a project: its period, its first allocation and its Available source."""

    project_id: str
    available_source: AvailableSource = "manual"
    # Always the user's, validated for nothing beyond > 0. effort_unit is free
    # text, so the app cannot tell points from hours and does not try (§6.4).
    units_per_pd: float = Field(1.0, gt=0)
    # The area paths whose items this team owns on the project (ADR 0027). An
    # item under ``Planner\\Team A`` matches the rule ``Planner\\Team A``.
    area_paths: AreaPaths = Field(default_factory=list)
    # Whether unowned items count for this team. Omitted: yes when it is the
    # project's first team, no otherwise.
    is_default: bool | None = None


class TeamProjectUpdate(BaseModel):
    """Change the Available source, or the allocation version in force on ``as_of``.

    The allocation fields edit the version in force on ``as_of`` (today when
    omitted; clamped into the assignment's period) — what the Edit dialog shows.
    To start a new version from a date, use the allocation history instead.
    """

    as_of: date | None = None
    # Setting either unit replaces the other: a share_pct clears share_days.
    share_pct: SharePct | None = None
    share_days: ShareDays | None = None
    available_source: AvailableSource | None = None
    units_per_pd: float | None = Field(None, gt=0)
    # Omit both to leave the scope alone. ``member_ids`` alone means "only these";
    # ``all_members: true`` alone means everyone again.
    all_members: bool | None = None
    member_ids: list[str] | None = Field(None, max_length=MAX_MEMBERS_PER_TEAM)
    # Replaces every member's own share when given; [] clears them all.
    member_shares: list[MemberShare] | None = Field(None, max_length=MAX_MEMBERS_PER_TEAM)
    # true: take the remaining capacity (§6.3.4). false, or any share or scope
    # given, turns it off again.
    remaining: bool | None = None
    # Replaces the team's area paths on the project when given, and re-applies
    # every rule of the project to its items (ADR 0027). [] removes them all.
    area_paths: AreaPaths | None = None
    # true makes this the project's default team, in place of any other; false
    # leaves the project without one.
    is_default: bool | None = None

    @model_validator(mode="after")
    def _one_unit(self) -> "TeamProjectUpdate":
        _check_partial(self.share_pct, self.share_days, self.remaining, self.member_ids,
                       self.member_shares, self.all_members)
        return self


def _check_partial(
    share_pct: int | None,
    share_days: float | None,
    remaining: bool | None,
    member_ids: list[str] | None,
    member_shares: list[MemberShare] | None,
    all_members: bool | None,
) -> None:
    if share_pct is not None and share_days is not None:
        raise ValueError("Give the share as a percentage or as days a week, not both")
    if remaining and (
        share_pct is not None
        or share_days is not None
        or member_ids is not None
        or member_shares is not None
        or all_members is False
    ):
        raise ValueError(_REMAINING_ALONE)


class TeamProjectResponse(BaseModel):
    """One project this team serves: its period, and its allocation on ``as_of``."""

    system_id: str
    team_id: str
    project_id: str
    project_name: str
    # The unit the project's Available is expressed in — free text, and never
    # interpreted (§6.4).
    effort_unit: str
    active_from: date | None = None
    active_to: date | None = None
    # The date the allocation fields below describe: the one asked for, clamped
    # into the period.
    as_of: date
    # The version in force on ``as_of``, and the day it starts.
    allocation_id: str
    allocation_from: date
    allocation_count: int = 1
    share_pct: int
    share_days: float | None = None
    available_source: str
    units_per_pd: float
    all_members: bool = True
    # The members counted when ``all_members`` is off, in the team's display order.
    # Empty and scoped means nobody counts: the project gets 0 PD.
    member_ids: list[str] = []
    # Members with a share of their own, in display order (ADR 0010).
    member_shares: list[MemberShare] = []
    # Takes what the team's other projects leave of each member; share_pct and
    # share_days are then not read (§6.3.4).
    remaining: bool = False
    note: str | None = None
    # The area paths whose items this team owns on the project, and whether
    # unowned items count for it (ADR 0027).
    area_paths: list[str] = []
    is_default: bool = False
    created_at: UtcDatetime
    modified_at: UtcDatetime
    etag: str = ""

    model_config = {"from_attributes": True}


class OwnershipChange(BaseModel):
    """A change to who owns a project's items, to preview before it is made.

    Any of: the team's area paths on the project (``area_paths``), whether it is
    the default team (``is_default``), or the removal of the assignment
    (``unassign``). Omitted fields stay as they are; for a team not assigned yet
    they describe the assignment to come.
    """

    area_paths: AreaPaths | None = None
    is_default: bool | None = None
    unassign: bool = False


class OwnershipMove(BaseModel):
    """Items whose owner changes from one team to another; null is no team."""

    from_team_id: str | None = None
    from_team_name: str | None = None
    to_team_id: str | None = None
    to_team_name: str | None = None
    features: int = 0
    stories: int = 0


class OwnershipPreview(BaseModel):
    """What a change to area paths, the default team or an assignment would move.

    ``moves`` are items whose own team changes. ``unowned_stories`` are the
    stories and bugs with no team of their own or their feature's — the ones
    that count for the default team, so they follow it when it changes.
    Ownership has no history: past sprints move with their items (ADR 0027).
    """

    moves: list[OwnershipMove] = []
    default_team_before: str | None = None
    default_team_after: str | None = None
    unowned_stories: int = 0


class ProjectTeam(BaseModel):
    """One team assigned to a project, as the project's pages need it."""

    team_id: str
    name: str
    color: str
    active_from: date | None = None
    active_to: date | None = None
    available_source: str
    is_default: bool = False
    area_paths: list[str] = []


class AllocationVersionCreate(AllocationFields):
    """A new allocation version — or, on a date already taken, the replacement of it."""

    effective_from: date


class AllocationVersionUpdate(BaseModel):
    """Change a version's start date, its values, or both. Omitted fields are kept."""

    effective_from: date | None = None
    share_pct: SharePct | None = None
    share_days: ShareDays | None = None
    all_members: bool | None = None
    member_ids: list[str] | None = Field(None, max_length=MAX_MEMBERS_PER_TEAM)
    member_shares: list[MemberShare] | None = Field(None, max_length=MAX_MEMBERS_PER_TEAM)
    remaining: bool | None = None
    note: str | None = Field(None, max_length=500)

    @model_validator(mode="after")
    def _one_unit(self) -> "AllocationVersionUpdate":
        _check_partial(self.share_pct, self.share_days, self.remaining, self.member_ids,
                       self.member_shares, self.all_members)
        return self


class AllocationVersionResponse(BaseModel):
    system_id: str
    team_project_id: str
    effective_from: date
    share_pct: int
    share_days: float | None = None
    remaining: bool = False
    all_members: bool = True
    member_ids: list[str] = []
    member_shares: list[MemberShare] = []
    note: str | None = None
    # True when this version computes exactly as the one before it: a hint, never
    # merged away — deleting it is the user's call (ADR 0019). Set by the list only.
    same_as_previous: bool = False
    created_at: UtcDatetime
    modified_at: UtcDatetime
    etag: str = ""


class EndAndContinue(AllocationFields):
    """End this project's period and assign the next one from a later day, in one step.

    The new project's allocation is the fields here; the dialog pre-fills them
    with the ending project's last allocation. A gap between ``ends_on`` and
    ``starts_on`` is allowed: the team then serves neither in between.
    """

    ends_on: date
    project_id: str
    starts_on: date
    available_source: AvailableSource = "manual"
    units_per_pd: float = Field(1.0, gt=0)

    @model_validator(mode="after")
    def _after_end(self) -> "EndAndContinue":
        if self.starts_on <= self.ends_on:
            raise ValueError("The next project starts after this one ends")
        return self


class AllocationChangeAdd(AllocationVersionCreate):
    action: Literal["add"]


class AllocationChangeEdit(AllocationVersionUpdate):
    """Change a version's values or date — the Edit dialog, or the drawer's date change."""

    action: Literal["edit"]
    version_id: str


class AllocationChangeDelete(BaseModel):
    action: Literal["delete"]
    version_id: str


class AllocationChangePeriod(AssignmentPeriod):
    action: Literal["period"]


class AllocationChangeContinue(EndAndContinue):
    action: Literal["continue"]


AllocationChange = Annotated[
    AllocationChangeAdd
    | AllocationChangeEdit
    | AllocationChangeDelete
    | AllocationChangePeriod
    | AllocationChangeContinue,
    Field(discriminator="action"),
]

Coverage = Literal["full", "part", "none"]


class AllocationPreviewSprint(BaseModel):
    """One project in one sprint of the team calendar whose figure the change moves.

    A null PD with coverage ``none`` is "not fed by the team": the project is not
    served in that sprint, and a push leaves the sprint's Available alone.
    """

    project_id: str
    project_name: str
    sprint_id: str
    pi_id: str
    pi_name: str
    pi_state: str
    label: str
    start_date: date
    end_date: date
    before_pd: float | None
    after_pd: float | None
    before_coverage: Coverage
    after_coverage: Coverage


class AllocationChangePreview(BaseModel):
    """What an allocation or period change would do, written nowhere (ADR 0020).

    ``affected_from`` / ``affected_to`` bound the days whose allocation changes,
    inclusive; null: without limit. ``deletes_version_ids`` are the versions a
    period change leaves entirely outside the period, which saving deletes.
    ``sprints`` lists every project's figure that moves, in the team calendar.
    """

    changes_anything: bool
    affected_from: date | None = None
    affected_to: date | None = None
    replaces_version_id: str | None = None
    deletes_version_ids: list[str] = []
    has_calendar: bool
    sprints: list[AllocationPreviewSprint] = []
