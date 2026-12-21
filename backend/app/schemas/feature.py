from datetime import date
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator, model_validator

from app.schemas.common import UtcDatetime
from app.schemas.group import UnscheduledGroup

FeatureLocation = Literal["backlog", "pi"]


class FeatureCreate(BaseModel):
    title: str = Field(..., max_length=255)
    description: str | None = Field(None, max_length=2000)
    id: int | None = Field(None, ge=1, le=999999, alias="id")
    # An entry in the project's feature State List; absent or null means no State.
    state_id: str | None = None
    # The owning team — one assigned to the project (ADR 0027). Absent or null: none.
    team_id: str | None = None


class FeatureUpdate(BaseModel):
    title: str | None = Field(None, max_length=255)
    description: str | None = Field(None, max_length=2000)
    id: int | None = Field(None, ge=1, le=999999)
    location: FeatureLocation | None = None
    pi_id: str | None = None
    swimlane_id: str | None = None
    # An entry in the project's feature State List. Explicit null clears the State.
    state_id: str | None = None
    # The owning team; explicit null clears it. Refused on a feature with an area
    # path, whose team comes from the area path rules (409 OWNER_FROM_AREA_PATH).
    team_id: str | None = None


NewSwimlineName = Field(
    None,
    max_length=100,
    description="Create a swimline of this name in the target PI, in the same transaction as the move",
)


def _clean_new_name(value: str | None) -> str | None:
    if value is None:
        return None
    if not value.strip():
        raise ValueError("A new swimline needs a name")
    return value.strip()


class FeatureSplitRequest(BaseModel):
    target_pi_id: str
    target_swimline_id: str | None = None
    """An existing swimline of the target PI; or give ``new_swimline_name``."""
    new_swimline_name: str | None = NewSwimlineName
    pbi_ids: list[str] = Field(..., min_length=1)

    _clean = field_validator("new_swimline_name")(_clean_new_name)

    @model_validator(mode="after")
    def _one_swimline(self) -> "FeatureSplitRequest":
        if (self.target_swimline_id is None) == (self.new_swimline_name is None):
            raise ValueError("Give either target_swimline_id or new_swimline_name")
        return self


class FeatureResponse(BaseModel):
    system_id: str
    id: int | None = Field(None, validation_alias="user_id")
    title: str
    description: str | None
    effort: float = 0  # computed: sum of child PBI efforts
    location: str
    pi_id: str | None
    swimlane_id: str | None
    continued_from_feature_id: str | None
    state_id: str | None = None
    state: str | None = None  # the State's value, resolved for display
    # From Azure DevOps, written only by the CSV import. epic_id is the Epic's ADO ID.
    epic_id: int | None = None
    epic_title: str | None = None
    area_path: str | None = None
    # The owning team (ADR 0027): from the area path rules when the feature has an
    # area path, chosen by hand otherwise. The default for the feature's stories.
    team_id: str | None = None
    team_name: str | None = None
    state_changed_on: date | None = None
    # An "Unassigned" feature the CSV import used to file parentless stories under
    # (ADR 0017). Read-only: imports empty and delete these.
    is_placeholder: bool = False
    project_id: str
    created_at: UtcDatetime
    modified_at: UtcDatetime

    model_config = {"from_attributes": True, "populate_by_name": True}

    @field_validator("effort", mode="before")
    @classmethod
    def coerce_none_to_zero(cls, v: Any) -> float:
        return float(v) if v is not None else 0.0

    @field_validator("state", mode="before")
    @classmethod
    def unwrap_state_value(cls, v: Any) -> str | None:
        """Accept either the ProjectState relationship object or a plain string."""
        if v is None or isinstance(v, str):
            return v
        return str(getattr(v, "value", None) or "") or None


class FeatureMoveResponse(FeatureResponse):
    """A feature after a write that can move it to another PI.

    ``unscheduled_groups`` names the groups that were placed past the new PI's
    last sprint and are now unscheduled (plan-sprint-cadence.md, D7). Empty when
    nothing moved, or everything fit.
    """

    unscheduled_groups: list[UnscheduledGroup] = Field(default_factory=list)


class BulkDeleteResponse(BaseModel):
    deleted_features: int


class FeatureStory(BaseModel):
    """One story of a feature, with where it is planned — for the carry plan and
    the deletion preview."""

    system_id: str
    id: int | None = None
    title: str
    item_type: Literal["story", "bug"]
    state: str | None = None
    done: bool
    """In a done-category State (``completion.is_done``)."""
    planned: bool
    """On a card in this PI: placed in a sprint or in a group. A planned story stays."""
    sprint_index: int | None = None
    group_name: str | None = None
    """The named group holding it; ``None`` for a lone story or an unplanned one."""


class CarryStory(FeatureStory):
    carry: bool
    """Preselected to go: neither planned nor done."""


class FeatureCarryPlan(BaseModel):
    """What carrying a feature to a later PI would take, and what stays.

    Planned stories always stay; of the rest, the unfinished ones are proposed.
    """

    feature_system_id: str
    pi_id: str | None
    stories: list[CarryStory]


class FeatureCarryRequest(BaseModel):
    target_pi_id: str
    target_swimline_id: str | None = None
    """Omitted, with no ``new_swimline_name``: the target PI's swimline named like the feature's own."""
    new_swimline_name: str | None = NewSwimlineName
    pbi_ids: list[str] | None = None
    """Omitted: the plan's preselection. Every id must be an unplanned story of the feature."""

    _clean = field_validator("new_swimline_name")(_clean_new_name)

    @model_validator(mode="after")
    def _at_most_one_swimline(self) -> "FeatureCarryRequest":
        if self.target_swimline_id is not None and self.new_swimline_name is not None:
            raise ValueError("Give target_swimline_id or new_swimline_name, not both")
        return self


class DeletedFeature(BaseModel):
    system_id: str
    id: int | None = None
    title: str
    pi_id: str | None
    pi_name: str | None
    is_continuation: bool
    stories: list[FeatureStory]


class FeatureDeletionPreview(BaseModel):
    """Everything deleting a feature removes: the feature first, then each continuation."""

    features: list[DeletedFeature]
    story_count: int
    group_count: int
