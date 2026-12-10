from __future__ import annotations

from datetime import datetime, timezone
from typing import TYPE_CHECKING, Any
from uuid import uuid4

from sqlalchemy import JSON, DateTime, ForeignKey, Index, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base

if TYPE_CHECKING:
    from app.models.pi import PI
    from app.models.project_snapshot import ProjectSnapshot


class PIPlanBaseline(Base):
    """The plan a PI was saved with, and the forecast it was made against.

    One per PI, the latest save (spec/pi-plan-baseline.md §3, §5). Figures are
    stored as computed, unrounded; ``None`` where the forecast could not compute
    one, never 0.

    ``plan``: ``[{"sprint_id", "effort"}]``, the project's planned effort per sprint.
    ``teams``: ``[{"team_id", "team_name", "sprints": [{"sprint_id", "share_pct",
    "available_pd", "forecast"}]}]``, one entry per serving team (one today, §8).
    """

    __tablename__ = "pi_plan_baselines"

    system_id: Mapped[str] = mapped_column(Text, primary_key=True, default=lambda: str(uuid4()))
    pi_id: Mapped[str] = mapped_column(
        Text, ForeignKey("pis.system_id", ondelete="CASCADE"), nullable=False
    )
    saved_at: Mapped[datetime] = mapped_column(
        DateTime, nullable=False, default=lambda: datetime.now(timezone.utc)
    )
    saved_by: Mapped[str | None] = mapped_column(Text)
    # "pi_started" | "resaved"
    trigger: Mapped[str] = mapped_column(Text, nullable=False)
    plan: Mapped[list[dict[str, Any]]] = mapped_column(JSON, nullable=False)
    teams: Mapped[list[dict[str, Any]]] = mapped_column(JSON, nullable=False)
    # The item-level plan (§6). RESTRICT: whoever deletes a baseline's snapshot must
    # delete the baseline first (services/pi_plan.py).
    snapshot_id: Mapped[str] = mapped_column(
        Text, ForeignKey("project_snapshots.system_id", ondelete="RESTRICT"), nullable=False
    )

    pi: Mapped[PI] = relationship("PI", back_populates="plan_baseline")
    snapshot: Mapped[ProjectSnapshot] = relationship("ProjectSnapshot")

    __table_args__ = (
        Index("uq_pi_plan_baselines_pi", "pi_id", unique=True),
        Index("idx_pi_plan_baselines_snapshot", "snapshot_id"),
    )
