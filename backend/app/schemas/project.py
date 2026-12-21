from datetime import date
from typing import Annotated, Self
from urllib.parse import urlparse

from pydantic import BaseModel, Field, StringConstraints, field_validator, model_validator

from app.schemas.common import UtcDatetime
from app.schemas.group import UnscheduledGroup
from app.services.increment_term import MAX_TERM_LENGTH

#: A PI has 1 to 26 sprints: 26 is a semester of one-week sprints.
MIN_SPRINTS, MAX_SPRINTS = 1, 26
MIN_SPRINT_WEEKS, MAX_SPRINT_WEEKS = 1, 6

#: One form of what a project calls its increments ("Quarter", "Quarters").
IncrementTermText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_TERM_LENGTH)]


def _check_term_pair(model: BaseModel) -> None:
    """The singular and plural are set together: given both or neither, and
    either both null (back to "PI"/"PIs") or both words (D6)."""
    given = {"increment_term", "increment_term_plural"} & model.model_fields_set
    if len(given) == 1:
        raise ValueError("Give increment_term and increment_term_plural together")
    if given and (getattr(model, "increment_term") is None) != (getattr(model, "increment_term_plural") is None):
        raise ValueError("increment_term and increment_term_plural are both null or both set")


def _validate_azure_devops_url(value: str | None) -> str | None:
    """Normalize and validate an Azure DevOps base URL.

    Empty/whitespace values become ``None`` (clears the field). Otherwise the
    URL must use the http or https scheme and include a host; anything else
    (e.g. ``javascript:`` or ``data:``) is rejected to prevent stored XSS when
    the value is later rendered as a link.
    """
    if value is None:
        return None
    stripped = value.strip()
    if not stripped:
        return None
    parsed = urlparse(stripped)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError("azure_devops_url must be a valid http(s):// URL")
    return stripped


def _validate_work_item_path_template(value: str | None) -> str | None:
    """Normalize and validate the per-project work-item path template.

    Empty/whitespace values become ``None`` (clears the field). Otherwise the
    template is a relative path appended to ``azure_devops_url`` to build a
    work-item deep link, so it must contain the ``{id}`` placeholder and must
    stay a relative path: ``://`` and whitespace/control characters are
    rejected so a stored template cannot swap the host or inject a new scheme
    when the combined value is later rendered as a link.
    """
    if value is None:
        return None
    stripped = value.strip()
    if not stripped:
        return None
    if "{id}" not in stripped:
        raise ValueError("work_item_path_template must contain the {id} placeholder")
    if "://" in stripped:
        raise ValueError("work_item_path_template must be a relative path (no scheme)")
    if any(ch.isspace() for ch in stripped):
        raise ValueError("work_item_path_template must not contain whitespace")
    return stripped


class ProjectCreate(BaseModel):
    name: str = Field(..., max_length=255)
    description: str | None = Field(None, max_length=2000)
    azure_devops_url: str | None = Field(None, max_length=2000)
    work_item_path_template: str | None = Field(None, max_length=500)
    # How many sprints each new PI gets. Existing PIs keep theirs.
    sprints_per_increment: int = Field(5, ge=MIN_SPRINTS, le=MAX_SPRINTS)
    # Weeks per sprint; null means no automatic sprint dates.
    sprint_length_weeks: int | None = Field(None, ge=MIN_SPRINT_WEEKS, le=MAX_SPRINT_WEEKS)
    # What the project calls its increments; null for "PI"/"PIs". Display only.
    increment_term: IncrementTermText | None = None
    increment_term_plural: IncrementTermText | None = None

    _normalize_url = field_validator("azure_devops_url")(_validate_azure_devops_url)
    _normalize_template = field_validator("work_item_path_template")(
        _validate_work_item_path_template
    )

    @model_validator(mode="after")
    def _term_pair(self) -> Self:
        _check_term_pair(self)
        return self


class ProjectUpdate(BaseModel):
    name: str | None = Field(None, max_length=255)
    description: str | None = Field(None, max_length=2000)
    azure_devops_url: str | None = Field(None, max_length=2000)
    work_item_path_template: str | None = Field(None, max_length=500)
    effort_unit: str | None = Field(None, max_length=20)
    sprints_per_increment: int | None = Field(None, ge=MIN_SPRINTS, le=MAX_SPRINTS)
    # Sent as null, clears the length (no automatic dates); absent, keeps it.
    sprint_length_weeks: int | None = Field(None, ge=MIN_SPRINT_WEEKS, le=MAX_SPRINT_WEEKS)
    # Both together; both null goes back to "PI"/"PIs". Absent: unchanged.
    increment_term: IncrementTermText | None = None
    increment_term_plural: IncrementTermText | None = None

    _normalize_url = field_validator("azure_devops_url")(_validate_azure_devops_url)
    _normalize_template = field_validator("work_item_path_template")(
        _validate_work_item_path_template
    )

    @model_validator(mode="after")
    def _term_pair(self) -> Self:
        _check_term_pair(self)
        return self


class CurrentPI(BaseModel):
    """The PI a project is in today, for the home page's project cards.

    Picked by dates alone (``services/current_pi.py``): the PI whose start and end
    dates cover today. ``state`` rides along for display only and decides nothing.
    """

    system_id: str
    name: str
    state: str
    start_date: date
    end_date: date

    model_config = {"from_attributes": True}


class ProjectResponse(BaseModel):
    system_id: str
    name: str
    description: str | None
    azure_devops_url: str | None
    work_item_path_template: str | None
    effort_unit: str
    sprints_per_increment: int = 5
    sprint_length_weeks: int | None = None
    increment_term: str | None = None
    increment_term_plural: str | None = None
    created_at: UtcDatetime
    modified_at: UtcDatetime
    # The PI whose dates cover today (UTC), or None when no PI does. Filled by
    # ``services.current_pi`` — one query for the whole list, never one per project.
    current_pi: CurrentPI | None = None

    model_config = {"from_attributes": True}


class ProjectRestoreResponse(ProjectResponse):
    """The project after a snapshot restore, and what the restore could not keep."""

    # Sentences for the user: items whose owning team no longer serves the project
    # came back without one (ADR 0027).
    restore_notes: list[str] = Field(default_factory=list)


class ProjectImportResponse(ProjectResponse):
    """The imported project, and the groups the file placed past their PI's last
    sprint, which arrive unscheduled (plan-sprint-cadence.md, D7)."""

    unscheduled_groups: list[UnscheduledGroup] = Field(default_factory=list)
    # The same, as sentences the import menu shows (like a team import's notes).
    import_notes: list[str] = Field(default_factory=list)
