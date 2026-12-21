from __future__ import annotations

from datetime import date, datetime
from typing import TYPE_CHECKING
from uuid import uuid4

from sqlalchemy import Boolean, Date, ForeignKey, Index, Integer, Text, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base

if TYPE_CHECKING:
    from app.models.group import Group
    from app.models.pbi import PBI
    from app.models.pi import PI
    from app.models.project import Project
    from app.models.project_state import ProjectState
    from app.models.swimline import Swimline
    from app.models.team import Team


class Feature(Base):
    __tablename__ = "features"

    system_id: Mapped[str] = mapped_column(Text, primary_key=True, default=lambda: str(uuid4()))
    project_id: Mapped[str] = mapped_column(Text, ForeignKey("projects.system_id"), nullable=False)
    user_id: Mapped[int | None] = mapped_column(Integer)
    title: Mapped[str] = mapped_column(Text, nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    effort: Mapped[int | None] = mapped_column(Integer)
    location: Mapped[str] = mapped_column(Text, nullable=False, default="backlog")
    pi_id: Mapped[str | None] = mapped_column(Text, ForeignKey("pis.system_id"))
    swimlane_id: Mapped[str | None] = mapped_column(Text, ForeignKey("swimlines.system_id"))
    continued_from_feature_id: Mapped[str | None] = mapped_column(
        Text, ForeignKey("features.system_id", ondelete="SET NULL")
    )
    # RESTRICT: a State in use cannot be deleted from the project's State List.
    state_id: Mapped[str | None] = mapped_column(
        Text, ForeignKey("project_states.system_id", ondelete="RESTRICT")
    )
    # Brought across from Azure DevOps by the CSV import and written by nothing else.
    # The parent Epic is denormalised: its ADO ID (not a planner ID — epics are not
    # items here) and the title the last file that listed it gave it.
    epic_id: Mapped[int | None] = mapped_column(Integer)
    epic_title: Mapped[str | None] = mapped_column(Text)
    area_path: Mapped[str | None] = mapped_column(Text)
    # The owning team (ADR 0027): the default for the feature's stories, which may
    # each name another. Set from the area path rules when the feature has an area
    # path, by hand otherwise. SET NULL is the backstop; removing an assignment or
    # a team clears it by hand (ADR 0022).
    team_id: Mapped[str | None] = mapped_column(
        Text, ForeignKey("teams.system_id", ondelete="SET NULL")
    )
    state_changed_on: Mapped[date | None] = mapped_column(Date)
    # The "Unassigned" feature the CSV import used to file parentless stories under
    # (ADR 0017). Set only by the migration that introduced it and by project
    # imports of older files; the CSV import empties these and deletes them.
    is_placeholder: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    created_at: Mapped[datetime] = mapped_column(default=func.now())
    modified_at: Mapped[datetime] = mapped_column(default=func.now(), onupdate=func.now())

    project: Mapped[Project] = relationship("Project", back_populates="features")
    pi: Mapped[PI | None] = relationship("PI", back_populates="features")
    swimline: Mapped[Swimline | None] = relationship("Swimline", back_populates="features")
    # selectin so responses can render the State value without every caller remembering to eager-load it
    state: Mapped[ProjectState | None] = relationship("ProjectState", lazy="selectin")
    # selectin for the same reason as ``state``: responses name the owning team.
    team: Mapped[Team | None] = relationship("Team", lazy="selectin")
    pbis: Mapped[list[PBI]] = relationship("PBI", back_populates="feature", cascade="all, delete-orphan")
    groups: Mapped[list[Group]] = relationship("Group", back_populates="feature", cascade="all, delete-orphan")

    @property
    def team_name(self) -> str | None:
        return self.team.name if self.team is not None else None

    __table_args__ = (
        Index("idx_features_project", "project_id"),
        Index("idx_features_user_id", "project_id", "user_id"),
        Index("idx_features_pi", "pi_id"),
        Index("idx_features_swimlane", "swimlane_id"),
        Index("idx_features_continued_from", "continued_from_feature_id"),
        Index("idx_features_state", "state_id"),
        Index("idx_features_epic", "project_id", "epic_id"),
        Index("idx_features_team", "team_id"),
        UniqueConstraint("project_id", "user_id"),
    )
