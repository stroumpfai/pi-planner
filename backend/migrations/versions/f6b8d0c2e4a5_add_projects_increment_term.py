"""add projects.increment_term and increment_term_plural

Revision ID: f6b8d0c2e4a5
Revises: e5a7c9b1d3f4
Create Date: 2026-12-19

What a project calls its increments — "Quarter"/"Quarters", "Semester"/
"Semesters" — when not "PI"/"PIs" (plan-sprint-cadence.md, D6). Display only:
routes, ids, tool names, CSV columns and the export format keep saying PI.

Both nullable, and set together or not at all (the API refuses one without the
other). Null is every existing project: "PI"/"PIs", today's wording. The plural
is stored rather than derived, because no rule pluralises both "PI" and "Release
Train" correctly.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'f6b8d0c2e4a5'
down_revision: Union[str, Sequence[str], None] = 'e5a7c9b1d3f4'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('projects', sa.Column('increment_term', sa.Text(), nullable=True))
    op.add_column('projects', sa.Column('increment_term_plural', sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column('projects', 'increment_term_plural')
    op.drop_column('projects', 'increment_term')
