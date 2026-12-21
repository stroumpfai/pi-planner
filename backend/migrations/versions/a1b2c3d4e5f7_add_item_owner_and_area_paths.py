"""add the owning team on items, area path rules and the default team

Revision ID: a1b2c3d4e5f7
Revises: f6b8d0c2e4a5
Create Date: 2026-12-21

Step 1 of several teams per project (plan-multi-team.md, ADR 0027): who owns an
item. Nothing reads it for a figure yet.

- ``features.team_id`` / ``pbis.team_id``: the owning team, nullable, SET NULL.
  Null on every existing item — nobody has said who owns what.
- ``team_project_area_paths``: the area paths a team owns on a project.
- ``team_projects.is_default``: the team that unowned items count for, at most
  one per project. **Every existing assignment becomes its project's default**:
  a project has one team today, and all its items count for that team. Marking
  it keeps every figure where it is once ownership starts to be read.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'a1b2c3d4e5f7'
down_revision: Union[str, Sequence[str], None] = 'f6b8d0c2e4a5'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table('features') as batch_op:
        batch_op.add_column(sa.Column('team_id', sa.Text(), nullable=True))
        batch_op.create_foreign_key(
            'fk_features_team_id', 'teams', ['team_id'], ['system_id'], ondelete='SET NULL'
        )
        batch_op.create_index('idx_features_team', ['team_id'])

    with op.batch_alter_table('pbis') as batch_op:
        batch_op.add_column(sa.Column('team_id', sa.Text(), nullable=True))
        batch_op.create_foreign_key(
            'fk_pbis_team_id', 'teams', ['team_id'], ['system_id'], ondelete='SET NULL'
        )
        batch_op.create_index('idx_pbis_team', ['team_id'])

    op.create_table(
        'team_project_area_paths',
        sa.Column('system_id', sa.Text(), nullable=False),
        sa.Column('team_project_id', sa.Text(), nullable=False),
        sa.Column('area_path', sa.Text(), nullable=False),
        sa.Column('created_at', sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ['team_project_id'], ['team_projects.system_id'], ondelete='CASCADE'
        ),
        sa.PrimaryKeyConstraint('system_id'),
    )
    op.create_index(
        'idx_team_project_area_paths_assignment', 'team_project_area_paths', ['team_project_id']
    )
    op.create_index(
        'uq_team_project_area_paths', 'team_project_area_paths',
        ['team_project_id', 'area_path'], unique=True,
    )

    with op.batch_alter_table('team_projects') as batch_op:
        batch_op.add_column(
            sa.Column('is_default', sa.Boolean(), nullable=False, server_default=sa.text('0'))
        )
    # One team per project until now, so this marks exactly one row per project.
    op.execute("UPDATE team_projects SET is_default = 1")
    op.create_index(
        'uq_team_projects_default', 'team_projects', ['project_id'],
        unique=True, sqlite_where=sa.text('is_default = 1'),
    )


def downgrade() -> None:
    op.drop_index('uq_team_projects_default', table_name='team_projects')
    with op.batch_alter_table('team_projects') as batch_op:
        batch_op.drop_column('is_default')

    op.drop_index('uq_team_project_area_paths', table_name='team_project_area_paths')
    op.drop_index('idx_team_project_area_paths_assignment', table_name='team_project_area_paths')
    op.drop_table('team_project_area_paths')

    with op.batch_alter_table('pbis') as batch_op:
        batch_op.drop_index('idx_pbis_team')
        batch_op.drop_constraint('fk_pbis_team_id', type_='foreignkey')
        batch_op.drop_column('team_id')

    with op.batch_alter_table('features') as batch_op:
        batch_op.drop_index('idx_features_team')
        batch_op.drop_constraint('fk_features_team_id', type_='foreignkey')
        batch_op.drop_column('team_id')
