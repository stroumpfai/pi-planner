"""add sprint_team_available; move available_pushed_at onto it

Revision ID: b2c3d4e5f6a8
Revises: a1b2c3d4e5f7
Create Date: 2026-12-21

Step 2 of several teams per project (plan-multi-team.md D5, ADR 0028): a
sprint's Available is stored per serving team, and ``sprints.available`` becomes
the sum of those rows.

**Back-fill.** A project has at most one team today, so every sprint of a served
project gets one row for that team holding the sprint's whole value and the time
it was last pushed. Nothing changes on any board. A project no team serves gets
no rows and keeps typing its total.

``sprints.available_pushed_at`` then goes: when a value arrived is a fact about
one team's row, and with two teams the sprint has no single answer.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'b2c3d4e5f6a8'
down_revision: Union[str, Sequence[str], None] = 'a1b2c3d4e5f7'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'sprint_team_available',
        sa.Column('sprint_id', sa.Text(), nullable=False),
        sa.Column('team_project_id', sa.Text(), nullable=False),
        sa.Column('available', sa.Integer(), nullable=False),
        sa.Column('pushed_at', sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(['sprint_id'], ['sprints.system_id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(
            ['team_project_id'], ['team_projects.system_id'], ondelete='CASCADE'
        ),
        sa.PrimaryKeyConstraint('sprint_id', 'team_project_id'),
    )
    op.create_index(
        'idx_sprint_team_available_assignment', 'sprint_team_available', ['team_project_id']
    )
    op.execute(
        """
        INSERT INTO sprint_team_available (sprint_id, team_project_id, available, pushed_at)
        SELECT s.system_id, tp.system_id, s.available, s.available_pushed_at
        FROM sprints s
        JOIN pis p ON p.system_id = s.pi_id
        JOIN team_projects tp ON tp.project_id = p.project_id
        """
    )
    with op.batch_alter_table('sprints') as batch_op:
        batch_op.drop_column('available_pushed_at')


def downgrade() -> None:
    with op.batch_alter_table('sprints') as batch_op:
        batch_op.add_column(sa.Column('available_pushed_at', sa.DateTime(), nullable=True))
    op.execute(
        """
        UPDATE sprints SET available_pushed_at = (
            SELECT max(r.pushed_at) FROM sprint_team_available r
            WHERE r.sprint_id = sprints.system_id
        )
        """
    )
    op.drop_index('idx_sprint_team_available_assignment', table_name='sprint_team_available')
    op.drop_table('sprint_team_available')
