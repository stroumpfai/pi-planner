from __future__ import annotations

from datetime import date, datetime
from typing import TYPE_CHECKING
from uuid import uuid4

from sqlalchemy import Date, ForeignKey, Index, Text, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base

if TYPE_CHECKING:
    from app.models.feature import Feature
    from app.models.pbi import PBI
    from app.models.pi_event import PIEvent
    from app.models.pi_plan_baseline import PIPlanBaseline
    from app.models.project import Project
    from app.models.sprint import Sprint
    from app.models.swimline import Swimline


class PI(Base):
    __tablename__ = "pis"

    system_id: Mapped[str] = mapped_column(Text, primary_key=True, default=lambda: str(uuid4()))
    project_id: Mapped[str] = mapped_column(Text, ForeignKey("projects.system_id"), nullable=False)
    name: Mapped[str] = mapped_column(Text, nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    state: Mapped[str] = mapped_column(Text, nullable=False, default="draft")
    start_date: Mapped[date | None] = mapped_column(Date)
    end_date: Mapped[date | None] = mapped_column(Date)
    # The Azure DevOps iteration this PI is, as typed. CSV import matches it after
    # normalising (services/iteration_placement.py).
    iteration_path: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(default=func.now())
    modified_at: Mapped[datetime] = mapped_column(default=func.now(), onupdate=func.now())

    project: Mapped[Project] = relationship("Project", back_populates="pis")
    swimlines: Mapped[list[Swimline]] = relationship("Swimline", back_populates="pi", cascade="all, delete-orphan")
    sprints: Mapped[list[Sprint]] = relationship("Sprint", back_populates="pi", cascade="all, delete-orphan")
    features: Mapped[list[Feature]] = relationship("Feature", back_populates="pi")
    pbis: Mapped[list[PBI]] = relationship("PBI", back_populates="pi")
    events: Mapped[list[PIEvent]] = relationship("PIEvent", back_populates="pi", cascade="all, delete-orphan")
    # The saved plan (spec/pi-plan-baseline.md). The database cascades it with the
    # PI; the routes that delete a PI remove it, and its snapshot, themselves first
    # (services/pi_plan.py).
    plan_baseline: Mapped[PIPlanBaseline | None] = relationship(
        "PIPlanBaseline", back_populates="pi", uselist=False,
        cascade="all, delete-orphan", passive_deletes=True,
    )

    __table_args__ = (
        Index("idx_pis_project", "project_id"),
        UniqueConstraint("project_id", "name"),
    )
