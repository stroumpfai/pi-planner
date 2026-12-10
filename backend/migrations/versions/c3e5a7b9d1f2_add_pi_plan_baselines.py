"""add pi_plan_baselines and projects.last_csv_import_at

Revision ID: c3e5a7b9d1f2
Revises: b8d4e2f6a1c3
Create Date: 2026-12-10

The PI forecast modal compares the plan a PI started with to what it achieved
(spec/pi-plan-baseline.md). The forecast stays computed on read (ADR 0023); what
is saved is the plan and the forecast it was made against, once per PI, when the
PI starts or when an editor saves it again. Only the latest save is kept, so
``pi_id`` is unique.

- ``plan`` holds the planned effort per sprint, for the project as a whole.
- ``teams`` holds the forecast per team and sprint. A project is served by one team
  today; a list keeps a second team from needing a migration (§8).
- ``snapshot_id`` points at the project snapshot taken with the save, the item-level
  plan a later step compares against (§6). RESTRICT: such a snapshot must not
  disappear under its baseline. Deletes remove the baseline first, by hand.

``projects.last_csv_import_at`` says how fresh the Done figures are (§4). Nullable:
an existing project has no recorded import, and the migration must not invent one.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'c3e5a7b9d1f2'
down_revision: Union[str, Sequence[str], None] = 'b8d4e2f6a1c3'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'pi_plan_baselines',
        sa.Column('system_id', sa.Text(), nullable=False),
        sa.Column('pi_id', sa.Text(), nullable=False),
        sa.Column('saved_at', sa.DateTime(), nullable=False),
        sa.Column('saved_by', sa.Text(), nullable=True),
        sa.Column('trigger', sa.Text(), nullable=False),
        sa.Column('plan', sa.JSON(), nullable=False),
        sa.Column('teams', sa.JSON(), nullable=False),
        sa.Column('snapshot_id', sa.Text(), nullable=False),
        sa.ForeignKeyConstraint(
            ['pi_id'], ['pis.system_id'],
            name='fk_pi_plan_baselines_pi_id', ondelete='CASCADE',
        ),
        sa.ForeignKeyConstraint(
            ['snapshot_id'], ['project_snapshots.system_id'],
            name='fk_pi_plan_baselines_snapshot_id', ondelete='RESTRICT',
        ),
        sa.PrimaryKeyConstraint('system_id'),
    )
    op.create_index('uq_pi_plan_baselines_pi', 'pi_plan_baselines', ['pi_id'], unique=True)
    op.create_index('idx_pi_plan_baselines_snapshot', 'pi_plan_baselines', ['snapshot_id'])
    # A plain ADD COLUMN: batch mode would rebuild ``projects`` for nothing.
    op.add_column('projects', sa.Column('last_csv_import_at', sa.DateTime(), nullable=True))


def downgrade() -> None:
    op.drop_column('projects', 'last_csv_import_at')
    op.drop_index('idx_pi_plan_baselines_snapshot', table_name='pi_plan_baselines')
    op.drop_index('uq_pi_plan_baselines_pi', table_name='pi_plan_baselines')
    op.drop_table('pi_plan_baselines')
