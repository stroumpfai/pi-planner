"""add projects.sprints_per_increment

Revision ID: d4f6a8c0e2b1
Revises: c3e5a7b9d1f2
Create Date: 2026-12-19

How many sprints a new PI of the project gets (plan-sprint-cadence.md, D1). Read
once, when a PI is created; a PI's sprint rows stay the truth afterwards, so
changing it never touches an existing PI.

Not null with a server default of 5, so every existing project keeps today's
behaviour without a back-fill. The range, 1–26, is enforced by the API
(``ProjectCreate``/``ProjectUpdate``), like ``teams.forecast_sprints``.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'd4f6a8c0e2b1'
down_revision: Union[str, Sequence[str], None] = 'c3e5a7b9d1f2'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # A plain ADD COLUMN: no table rebuild, so nothing about the table is lost.
    op.add_column(
        'projects',
        sa.Column('sprints_per_increment', sa.Integer(), nullable=False, server_default=sa.text('5')),
    )


def downgrade() -> None:
    # PIs with other than 5 sprints stay valid: their rows were always the truth.
    op.drop_column('projects', 'sprints_per_increment')
