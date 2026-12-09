"""add teams.forecast_sprints

Revision ID: b8d4e2f6a1c3
Revises: fff14f033a26
Create Date: 2026-12-09

The Achievement forecast averages Capacity and Velocity over a team's last *N*
sprints (spec/achievement-forecast.md §3.4). *N* is the team's to choose, 1–12;
every existing team starts at 5, the value the Brief was written with.

Not null with a server default, so existing rows and raw inserts read 5 without
a back-fill. The range is enforced by the API (``TeamUpdate``), not the schema,
like ``normal_day_hours``.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'b8d4e2f6a1c3'
down_revision: Union[str, Sequence[str], None] = 'fff14f033a26'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # A plain ADD COLUMN, not batch mode: batch rebuilds the table, and SQLite cannot
    # reflect the expression index ``uq_teams_name`` (lower(name)), so a rebuild
    # would silently drop case-insensitive name uniqueness (as a9b8c7d6e5f4 notes).
    op.add_column(
        'teams',
        sa.Column('forecast_sprints', sa.Integer(), nullable=False, server_default=sa.text('5')),
    )


def downgrade() -> None:
    # DROP COLUMN (SQLite >= 3.35) keeps the table, and with it uq_teams_name.
    op.drop_column('teams', 'forecast_sprints')
