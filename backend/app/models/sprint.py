from __future__ import annotations

from datetime import date, datetime
from typing import TYPE_CHECKING
from uuid import uuid4

from sqlalchemy import Date, DateTime, ForeignKey, Index, Integer, Text, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base

if TYPE_CHECKING:
    from app.models.pi import PI


class Sprint(Base):
    __tablename__ = "sprints"

    system_id: Mapped[str] = mapped_column(Text, primary_key=True, default=lambda: str(uuid4()))
    pi_id: Mapped[str] = mapped_column(Text, ForeignKey("pis.system_id"), nullable=False)
    sprint_index: Mapped[int | None] = mapped_column(Integer)
    # The sprint's budget. On a project no team serves it is typed by hand. On a
    # served project it is the **sum of ``team_rows``**, rewritten by every write
    # to one of them and never typed (ADR 0028) — ``services/sprint_available.py``
    # is the one place that writes both. Exports, the dashboard and ``effort.py``
    # read this column and need not know about teams.
    available: Mapped[int] = mapped_column(Integer, nullable=False)
    start_date: Mapped[date | None] = mapped_column(Date)
    end_date: Mapped[date | None] = mapped_column(Date)
    iteration_path: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(default=func.now())
    modified_at: Mapped[datetime] = mapped_column(default=func.now(), onupdate=func.now())

    pi: Mapped[PI] = relationship("PI", back_populates="sprints")
    # What each serving team gives this sprint. A team with no row gives 0.
    team_rows: Mapped[list[SprintTeamAvailable]] = relationship(
        cascade="all, delete-orphan", lazy="selectin"
    )

    __table_args__ = (
        Index("idx_sprints_pi", "pi_id"),
        UniqueConstraint("pi_id", "sprint_index"),
    )


class SprintTeamAvailable(Base):
    """What one team gives one sprint of a project it serves (ADR 0028).

    Keyed by the assignment, not the team: the row is the team's budget *on that
    project*, in the project's effort unit, and goes with the assignment.

    ``pushed_at`` is when a team push last wrote the value. Null means typed by
    hand — every row of a `manual` team — which the sprint header needs because
    the number alone cannot say where it came from (teams.md §6.6).
    """

    __tablename__ = "sprint_team_available"

    sprint_id: Mapped[str] = mapped_column(
        Text, ForeignKey("sprints.system_id", ondelete="CASCADE"), primary_key=True
    )
    team_project_id: Mapped[str] = mapped_column(
        Text, ForeignKey("team_projects.system_id", ondelete="CASCADE"), primary_key=True
    )
    available: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    pushed_at: Mapped[datetime | None] = mapped_column(DateTime)

    __table_args__ = (
        Index("idx_sprint_team_available_assignment", "team_project_id"),
    )
