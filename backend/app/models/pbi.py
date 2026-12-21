from __future__ import annotations

from datetime import date, datetime
from typing import TYPE_CHECKING
from uuid import uuid4

from sqlalchemy import Boolean, Date, Float, ForeignKey, Index, Integer, Text, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base

if TYPE_CHECKING:
    from app.models.feature import Feature
    from app.models.group import Group
    from app.models.pi import PI
    from app.models.project import Project
    from app.models.project_state import ProjectState
    from app.models.swimline import Swimline
    from app.models.team import Team


class PBI(Base):
    __tablename__ = "pbis"

    system_id: Mapped[str] = mapped_column(Text, primary_key=True, default=lambda: str(uuid4()))
    project_id: Mapped[str] = mapped_column(Text, ForeignKey("projects.system_id"), nullable=False)
    user_id: Mapped[int | None] = mapped_column(Integer)
    parent_feature_system_id: Mapped[str] = mapped_column(
        Text, ForeignKey("features.system_id", ondelete="CASCADE"), nullable=False
    )
    title: Mapped[str] = mapped_column(Text, nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    effort: Mapped[float | None] = mapped_column(Float)
    item_type: Mapped[str] = mapped_column(Text, nullable=False, default="story")
    # Vestigial: nothing reads this to decide anything. It stays "backlog" for every
    # story in the project — moving a feature onto a board does not touch its
    # stories, and neither does placing one in a sprint. Where a story actually sits
    # is ``group_id`` (in a sprint) and its parent feature's ``location`` (on a
    # board at all). Reading this column instead is how the backlog page came to
    # count work it does not list; don't reintroduce that.
    location: Mapped[str] = mapped_column(Text, nullable=False, default="backlog")
    pi_id: Mapped[str | None] = mapped_column(Text, ForeignKey("pis.system_id"))
    swimlane_id: Mapped[str | None] = mapped_column(Text, ForeignKey("swimlines.system_id"))
    group_id: Mapped[str | None] = mapped_column(Text, ForeignKey("groups.system_id", ondelete="SET NULL"))
    # RESTRICT: a State in use cannot be deleted from the project's State List.
    state_id: Mapped[str | None] = mapped_column(
        Text, ForeignKey("project_states.system_id", ondelete="RESTRICT")
    )
    # When the item entered a done-category State; null while it is not done.
    # Maintained only by services/completion.py (team-achievement.md §4).
    completed_on: Mapped[date | None] = mapped_column(Date)
    # Brought across from Azure DevOps by the CSV import and written by nothing else.
    area_path: Mapped[str | None] = mapped_column(Text)
    # The owning team; null means the parent feature's, then the project's default
    # team (ADR 0027). Every team figure reads that effective owner.
    team_id: Mapped[str | None] = mapped_column(
        Text, ForeignKey("teams.system_id", ondelete="SET NULL")
    )
    committed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default="0")
    state_changed_on: Mapped[date | None] = mapped_column(Date)
    created_at: Mapped[datetime] = mapped_column(default=func.now())
    modified_at: Mapped[datetime] = mapped_column(default=func.now(), onupdate=func.now())

    project: Mapped[Project] = relationship("Project", back_populates="pbis")
    feature: Mapped[Feature] = relationship("Feature", back_populates="pbis")
    pi: Mapped[PI | None] = relationship("PI", back_populates="pbis")
    swimline: Mapped[Swimline | None] = relationship("Swimline", back_populates="pbis")
    # selectin so responses can render the State value without every caller remembering to eager-load it
    state: Mapped[ProjectState | None] = relationship("ProjectState", lazy="selectin")
    team: Mapped[Team | None] = relationship("Team", lazy="selectin")
    group: Mapped[Group | None] = relationship(
        "Group",
        back_populates="pbis",
        foreign_keys="[PBI.group_id]",
    )

    @property
    def team_name(self) -> str | None:
        return self.team.name if self.team is not None else None

    __table_args__ = (
        Index("idx_pbis_project", "project_id"),
        Index("idx_pbis_user_id", "project_id", "user_id"),
        Index("idx_pbis_parent", "parent_feature_system_id"),
        Index("idx_pbis_pi", "pi_id"),
        Index("idx_pbis_group", "group_id"),
        Index("idx_pbis_state", "state_id"),
        Index("idx_pbis_completed_on", "project_id", "completed_on"),
        Index("idx_pbis_team", "team_id"),
        UniqueConstraint("project_id", "user_id"),
    )
