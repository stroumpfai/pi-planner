"""add features.is_placeholder

Revision ID: 1e44ec03a985
Revises: a9b8c7d6e5f4
Create Date: 2026-12-01

The CSV import used to file stories with no parent under a feature called
"Unassigned". It no longer creates them (ADR 0017), but projects still hold them,
and they are recognised by a flag from now on rather than by a title anyone can
rename or reuse. Every feature with no ID titled exactly "Unassigned" is marked,
wherever it sits: backlog, board, or a later-PI part of a split one.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '1e44ec03a985'
down_revision: Union[str, Sequence[str], None] = 'a9b8c7d6e5f4'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # A plain ADD COLUMN, not batch mode, as in a9b8c7d6e5f4: SQLite accepts NOT
    # NULL here because the column has a default, and nothing is rebuilt.
    op.add_column(
        'features',
        sa.Column('is_placeholder', sa.Boolean(), nullable=False, server_default=sa.text('0')),
    )
    op.execute(
        "UPDATE features SET is_placeholder = 1 "
        "WHERE user_id IS NULL AND title = 'Unassigned'"
    )


def downgrade() -> None:
    op.drop_column('features', 'is_placeholder')
