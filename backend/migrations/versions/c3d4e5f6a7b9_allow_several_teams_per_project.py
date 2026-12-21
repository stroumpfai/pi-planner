"""allow several teams per project

Revision ID: c3d4e5f6a7b9
Revises: b2c3d4e5f6a8
Create Date: 2026-12-21

Step 4 of several teams per project (plan-multi-team.md D11, ADR 0028). The
unique index on ``team_projects.project_id`` was the whole of "a project is
served by at most one team". It goes; what stays unique is the pair — a team
serves a project once.

Nothing to back-fill: every existing project has at most one team, which is a
valid state under the new rule.
"""
from typing import Sequence, Union

from alembic import op


# revision identifiers, used by Alembic.
revision: str = 'c3d4e5f6a7b9'
down_revision: Union[str, Sequence[str], None] = 'b2c3d4e5f6a8'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.drop_index('uq_team_projects_project', table_name='team_projects')
    op.create_index('idx_team_projects_project', 'team_projects', ['project_id'])
    op.create_index(
        'uq_team_projects_team_project', 'team_projects', ['team_id', 'project_id'], unique=True
    )


def downgrade() -> None:
    # Fails, as it should, on a database where a project already has two teams.
    op.drop_index('uq_team_projects_team_project', table_name='team_projects')
    op.drop_index('idx_team_projects_project', table_name='team_projects')
    op.create_index('uq_team_projects_project', 'team_projects', ['project_id'], unique=True)
