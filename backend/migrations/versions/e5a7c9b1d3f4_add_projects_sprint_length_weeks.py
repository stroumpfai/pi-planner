"""add projects.sprint_length_weeks

Revision ID: e5a7c9b1d3f4
Revises: d4f6a8c0e2b1
Create Date: 2026-12-19

How long a project's sprints are, in weeks (plan-sprint-cadence.md, D5). When set,
a new PI with a start date gets its sprint dates filled in, and an added sprint
follows on from the last one. It only fills blanks: no date already on a sprint
is ever rewritten from it.

Nullable, and null is every existing project: no automatic dates, which is
today's behaviour. The range, 1–6, is enforced by the API, like
``sprints_per_increment``.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'e5a7c9b1d3f4'
down_revision: Union[str, Sequence[str], None] = 'd4f6a8c0e2b1'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('projects', sa.Column('sprint_length_weeks', sa.Integer(), nullable=True))


def downgrade() -> None:
    # Sprint dates already filled in stay: they are ordinary dates once written.
    op.drop_column('projects', 'sprint_length_weeks')
