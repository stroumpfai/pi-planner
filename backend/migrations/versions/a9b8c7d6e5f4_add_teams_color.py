"""add teams.color

Revision ID: a9b8c7d6e5f4
Revises: a1e2c3d4f5b6
Create Date: 2026-11-29

The home page tells teams apart by colour: a team's pill on every project card and
the tint of its card and lane (plan-home-page.md, B2). The colour is stored rather
than hashed from the id, because with eight colours a hash gives three teams a
shared colour about a third of the time.

Existing teams are back-filled in creation order across the palette, so the first
eight differ. Keep this list in step with ``schemas.team.TeamColor`` as it stood on
this date — a migration must not import app code that later changes.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'a9b8c7d6e5f4'
down_revision: Union[str, Sequence[str], None] = 'a1e2c3d4f5b6'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_PALETTE = ("indigo", "teal", "pink", "amber", "sky", "violet", "lime", "rose")


def upgrade() -> None:
    # A plain ADD COLUMN, not batch mode: batch rebuilds the table, and SQLite cannot
    # reflect the expression index ``uq_teams_name`` (lower(name)), so a rebuild
    # would silently drop case-insensitive name uniqueness. SQLite accepts NOT NULL
    # here because the column has a default.
    op.add_column(
        'teams', sa.Column('color', sa.Text(), nullable=False, server_default=sa.text("'indigo'"))
    )

    conn = op.get_bind()
    team_ids = conn.execute(
        sa.text("SELECT system_id FROM teams ORDER BY created_at, system_id")
    ).scalars().all()
    for index, team_id in enumerate(team_ids):
        conn.execute(
            sa.text("UPDATE teams SET color = :color WHERE system_id = :id"),
            {"color": _PALETTE[index % len(_PALETTE)], "id": team_id},
        )


def downgrade() -> None:
    # DROP COLUMN (SQLite ≥ 3.35) keeps the table, and with it uq_teams_name.
    op.drop_column('teams', 'color')
