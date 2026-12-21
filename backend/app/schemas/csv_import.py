from datetime import date
from typing import Literal

from pydantic import BaseModel, Field, field_validator

from app.schemas.pbi import ValidEffort


class CsvRow(BaseModel):
    row_number: int
    item_type: str          # "feature" | "story" | "bug"  — validated in service
    user_id: int | None = None
    title: str
    effort: ValidEffort = None
    parent_id: int | None = None  # CSV user_id of the parent Feature row
    state: str | None = None      # raw State cell; "" clears the item's State, None means absent
    # Closed Date, else Resolved Date, already converted to ISO by the client, which
    # owns format detection (team-achievement.md §4.3). Only read when the request's
    # has_completion_columns is true. None means both cells were blank, which changes
    # nothing: the item keeps its date, or the stamp its State change earns.
    completed_on: date | None = None
    # Raw Iteration Path cell. Only read when the request's has_iteration_column and
    # apply_iterations are both true.
    iteration: str | None = Field(None, max_length=500)
    # Azure DevOps fields stored as they are, each read only when the request says
    # the file had the column — a missing column changes nothing, a blank cell clears.
    area_path: str | None = Field(None, max_length=500)
    committed: bool = False
    # State Change Date, converted to ISO by the client like completed_on.
    state_changed_on: date | None = None
    # A feature row only: the title of the Epic its Parent names, when the file lists
    # that Epic. None means the file did not say, which keeps the stored title as
    # long as the Epic is the same one.
    epic_title: str | None = Field(None, max_length=500)

    @field_validator('effort', mode='before')
    @classmethod
    def parse_effort_string(cls, v: object) -> object:
        """Normalise string inputs; accept comma decimal separator (e.g. "0,5")."""
        if v is None:
            return None
        if isinstance(v, (int, float)):
            return float(v)
        if isinstance(v, str):
            s = v.strip()
            if s == '':
                return None
            try:
                return float(s.replace(',', '.'))
            except ValueError:
                return v  # pass through; the membership validator will raise
        return v


class CsvImportRequest(BaseModel):
    rows: list[CsvRow]
    removals: list[str] = []  # system_ids of existing items to delete (resolved by the client)
    # False when the file had no State column at all, in which case State is left
    # untouched on every row rather than cleared.
    has_state_column: bool = False
    # False when the file had neither a Closed Date nor a Resolved Date column, in
    # which case no item's completed_on is touched (§4.3) — the State column's rule.
    has_completion_columns: bool = False
    # Off by default: a story whose Parent has changed in the source is left where
    # planning put it unless the user opts in, because moving it can pull it off a
    # board and out of its sprint.
    apply_reparenting: bool = False
    # Off by default: promoting a story to a Feature deletes the story, taking its
    # sprint placement with it.
    apply_type_changes: bool = False
    # Place items on the PI board from their Iteration Path. Off unless asked for;
    # the import dialog asks by default. A file without the column places nothing.
    has_iteration_column: bool = False
    apply_iterations: bool = False
    # The IDs of the file's Epic rows. Epics are not imported, but a story whose
    # Parent is one of them is filed under the wrong kind of item (ADR 0017).
    epic_ids: list[int] = []
    # Features the file marks Removed and the user is letting go. Their child rows
    # are set aside rather than created under nothing (ADR 0017).
    removed_feature_ids: list[int] = []
    # Which Azure DevOps columns the file had. Each defaults to False, which leaves
    # the matching field alone on every item. Parent is not among them: the import
    # requires it, so a feature's Epic is always written.
    has_area_path_column: bool = False
    has_committed_column: bool = False
    has_state_change_date_column: bool = False


class PlannedChange(BaseModel):
    """One thing an import would do, as worked out by actually doing it.

    Produced by the same code path that performs the import, run inside a
    transaction that is then rolled back — so this is what will happen, not a
    second implementation's opinion of what should.
    """

    action: str
    """created | updated | deleted | moved | retyped | placed | skipped"""
    item_type: str          # feature | story | bug
    user_id: int | None
    title: str
    row: int | None = None
    """CSV row this came from. None for items pulled in by a cascade, which no row
    mentions — the continuations and stories that go with a deleted feature."""
    changes: list[str] = []
    """Field names an update touches, so a re-import that changes nothing reads as
    changing nothing."""
    detail: str | None = None
    """Where the change lands, when that is the point of it: "Auth → Payments" for
    a move, the PIs a deletion reaches."""


class CsvImportError(BaseModel):
    row: int
    message: str


NeedsParentReason = Literal[
    "no_parent", "parent_not_found", "parent_is_epic", "parent_is_feature",
    "parent_is_story", "parent_removed", "parent_not_imported", "no_id",
]
"""Why a row was set aside (ADR 0017):

- ``no_parent``: Parent is blank.
- ``parent_not_found``: a story's Parent is in neither the file nor the project.
- ``parent_is_epic`` / ``parent_is_feature`` / ``parent_is_story``: Parent names
  the wrong kind of item — an Epic or a story for a story, a feature or a story
  for a feature.
- ``parent_removed``: the parent feature is Removed in the file and being deleted.
- ``parent_not_imported``: the parent is a new feature that was itself set aside.
- ``no_id``: the parent is sound but the row has no ID. Nothing could match it on
  the next import, so importing it would create another copy every time. Judged
  last, so a row with a wrong parent too is reported for the parent.
"""


class NeedsParentRow(BaseModel):
    """A row the import set aside because its parent is missing or wrong.

    Nothing is created or updated for it: the fix belongs in Azure DevOps or Jira,
    and the next import picks it up.
    """
    row: int
    user_id: int | None
    item_type: str          # feature | story | bug
    title: str
    reason: NeedsParentReason
    parent_id: int | None
    current_feature: str | None = None
    """For a story already in the project: the title of the feature it sits under
    in the planner, untouched by this import."""


class UnmatchedIteration(BaseModel):
    """An Iteration Path value that matched no PI or sprint, and how many rows had it."""
    path: str
    rows: int


class OwnershipTeamCount(BaseModel):
    """How many of the file's items an area path rule gives to one team."""
    team_id: str
    team_name: str
    items: int


class UnmatchedAreaPath(BaseModel):
    """An Area Path value no team's rule covers, and how many of the file's rows had it."""
    path: str
    rows: int


class CsvOwnership(BaseModel):
    """Who the file's items belong to, by the teams' area path rules (ADR 0027).

    Counts the file's rows; ``owners_changed`` counts every item of the project
    whose team this import changes.
    """

    teams: list[OwnershipTeamCount] = []
    # Listed once each, like unmatched iterations: the list to fix the rules from.
    unmatched_area_paths: list[UnmatchedAreaPath] = []
    rows_without_area_path: int = 0
    owners_changed: int = 0


class CsvImportResult(BaseModel):
    created_features: int
    created_stories: int
    updated_features: int
    updated_stories: int
    removed_features: int
    removed_stories: int
    # Rows set aside because their parent is missing or wrong (ADR 0017). Listed in
    # full, never capped like the plan: this is the PO's to-do list in ADO or Jira.
    needs_parent: list[NeedsParentRow] = []
    # Stories moved out of an "Unassigned" placeholder now that the file names their
    # parent — automatically, whatever apply_reparenting says — and the placeholders
    # that left empty, which are deleted.
    placeholder_moves: int = 0
    placeholders_deleted: int = 0
    # Stories created under a feature the project already held but the file did not
    # list: an incremental export resolves against the project, not just the file.
    stories_parented_from_project: int = 0
    # Existing stories whose Parent names a different feature than the one holding
    # them. Moved when the import was asked to; counted as skipped when it was not,
    # so a divergence between the two systems is reported either way.
    stories_reparented: int = 0
    stories_reparent_skipped: int = 0
    # IDs the project holds under the other entity type. Promotions (story → Feature)
    # are applied on request; demotions are only ever reported, because a Feature can
    # hold stories, groups and continuations with nowhere to go.
    items_retyped: int = 0
    items_retype_skipped: int = 0
    items_retype_blocked: int = 0
    # Only populated for a dry run, where seeing the changes is the whole point.
    plan: list[PlannedChange] = []
    plan_truncated: bool = False
    """True when the plan was capped — the counts above still cover everything."""
    created_states: int = 0  # State List entries discovered by this import
    # Completion dates (team-achievement.md §4.3). "Set" counts rows whose date was
    # written from the file. A date on a row whose State is not done-category is a
    # contradiction in the source: ignored, and its CSV row number listed rather than
    # silently reconciled. Blank cells change nothing, so there is nothing to count.
    completion_dates_set: int = 0
    completion_date_contradiction_rows: list[int] = []
    # Iteration placement (docs/csv-import-logic.md). Unmatched paths are listed once
    # each rather than per row: a refresh often has dozens of rows under a PI that is
    # simply not mapped yet, and the fix is the same for all of them.
    items_placed: int = 0
    placements_skipped: int = 0
    unmatched_iterations: list[UnmatchedIteration] = []
    # Only when the file had an Area Path column and the project has a team: a
    # file without the column changes no area path, and so no owner.
    ownership: CsvOwnership | None = None
