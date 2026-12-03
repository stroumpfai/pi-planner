"""dated assignment allocations and assignment periods

Revision ID: a7c3e9f1b2d4
Revises: 1e44ec03a985
Create Date: 2026-12-03

How much of a team a project gets becomes a history of dated versions
(``team_project_allocations``, ADR 0020), and an assignment gains the period it
runs for (``team_projects.active_from`` / ``active_to``).

Every existing assignment becomes **one** version holding its current share,
scope and member shares, with an open period. The version starts on
2000-01-01, the "since ever" date of a period without a start: the earliest
version holds before its date anyway (ADR 0019), so no figure moves, and any
later version a user adds comes after it.
The share columns and ``team_project_members`` then go: a second copy of the
current allocation would only be something to keep in step.
"""
from typing import Sequence, Union
from uuid import uuid4

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'a7c3e9f1b2d4'
down_revision: Union[str, Sequence[str], None] = '1e44ec03a985'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'team_project_allocations',
        sa.Column('system_id', sa.Text(), nullable=False),
        sa.Column('team_project_id', sa.Text(), nullable=False),
        sa.Column('effective_from', sa.Date(), nullable=False),
        sa.Column('share_pct', sa.Integer(), server_default=sa.text('100'), nullable=False),
        sa.Column('share_days', sa.Float(), nullable=True),
        sa.Column('all_members', sa.Boolean(), server_default=sa.text('1'), nullable=False),
        sa.Column('share_remaining', sa.Boolean(), server_default=sa.text('0'), nullable=False),
        sa.Column('note', sa.Text(), nullable=True),
        sa.Column('created_at', sa.DateTime(), nullable=False),
        sa.Column('modified_at', sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(['team_project_id'], ['team_projects.system_id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('system_id'),
    )
    op.create_index(
        'idx_team_project_allocations_assignment', 'team_project_allocations', ['team_project_id']
    )
    op.create_index(
        'uq_team_project_allocations_date', 'team_project_allocations',
        ['team_project_id', 'effective_from'], unique=True,
    )
    op.create_table(
        'team_project_allocation_members',
        sa.Column('allocation_id', sa.Text(), nullable=False),
        sa.Column('member_id', sa.Text(), nullable=False),
        sa.Column('share_pct', sa.Integer(), nullable=True),
        sa.Column('share_days', sa.Float(), nullable=True),
        sa.Column('created_at', sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ['allocation_id'], ['team_project_allocations.system_id'], ondelete='CASCADE'
        ),
        sa.ForeignKeyConstraint(['member_id'], ['team_members.system_id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('allocation_id', 'member_id'),
    )
    op.create_index(
        'idx_team_project_allocation_members_member',
        'team_project_allocation_members', ['member_id'],
    )
    op.add_column('team_projects', sa.Column('active_from', sa.Date(), nullable=True))
    op.add_column('team_projects', sa.Column('active_to', sa.Date(), nullable=True))

    bind = op.get_bind()
    assignments = bind.execute(sa.text(
        "SELECT system_id, share_pct, share_days, all_members, share_remaining,"
        " created_at, modified_at FROM team_projects"
    )).all()
    allocation_of: dict[str, str] = {}
    for system_id, pct, days, all_members, remaining, created, modified in assignments:
        allocation_id = str(uuid4())
        allocation_of[system_id] = allocation_id
        bind.execute(
            sa.text(
                "INSERT INTO team_project_allocations (system_id, team_project_id,"
                " effective_from, share_pct, share_days, all_members, share_remaining,"
                " created_at, modified_at) VALUES (:id, :assignment, :start, :pct, :days,"
                " :all_members, :remaining, :created, :modified)"
            ),
            {
                "id": allocation_id, "assignment": system_id,
                # SINCE_EVER in app/services/allocation_timeline.py.
                "start": "2000-01-01", "pct": pct, "days": days,
                "all_members": all_members, "remaining": remaining,
                "created": created, "modified": modified,
            },
        )
    for assignment_id, member_id, pct, days, created in bind.execute(sa.text(
        "SELECT team_project_id, member_id, share_pct, share_days, created_at"
        " FROM team_project_members"
    )).all():
        allocation_id = allocation_of.get(assignment_id)
        if allocation_id is None:  # a row orphaned before this migration
            continue
        bind.execute(
            sa.text(
                "INSERT INTO team_project_allocation_members (allocation_id, member_id,"
                " share_pct, share_days, created_at) VALUES (:allocation, :member, :pct,"
                " :days, :created)"
            ),
            {
                "allocation": allocation_id, "member": member_id,
                "pct": pct, "days": days, "created": created,
            },
        )

    op.drop_index('uq_team_projects_one_remaining', table_name='team_projects')
    # DROP COLUMN is native from SQLite 3.35, so no table rebuild is needed.
    for column in ('share_remaining', 'all_members', 'share_days', 'share_pct'):
        op.drop_column('team_projects', column)
    op.drop_index('idx_team_project_members_member', table_name='team_project_members')
    op.drop_table('team_project_members')


def downgrade() -> None:
    """Back to one allocation per assignment: the version in force on its latest date.

    The history and the period are lost — a downgrade cannot represent them.
    """
    op.create_table(
        'team_project_members',
        sa.Column('team_project_id', sa.Text(), nullable=False),
        sa.Column('member_id', sa.Text(), nullable=False),
        sa.Column('created_at', sa.DateTime(), nullable=False),
        sa.Column('share_pct', sa.Integer(), nullable=True),
        sa.Column('share_days', sa.Float(), nullable=True),
        sa.ForeignKeyConstraint(['member_id'], ['team_members.system_id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['team_project_id'], ['team_projects.system_id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('team_project_id', 'member_id'),
    )
    op.create_index('idx_team_project_members_member', 'team_project_members', ['member_id'])
    op.add_column('team_projects', sa.Column(
        'share_pct', sa.Integer(), server_default=sa.text('100'), nullable=False))
    op.add_column('team_projects', sa.Column('share_days', sa.Float(), nullable=True))
    op.add_column('team_projects', sa.Column(
        'all_members', sa.Boolean(), server_default=sa.text('1'), nullable=False))
    op.add_column('team_projects', sa.Column(
        'share_remaining', sa.Boolean(), server_default=sa.text('0'), nullable=False))

    bind = op.get_bind()
    latest = bind.execute(sa.text(
        "SELECT a.team_project_id, a.system_id, a.share_pct, a.share_days, a.all_members,"
        " a.share_remaining FROM team_project_allocations a WHERE a.effective_from = ("
        " SELECT max(b.effective_from) FROM team_project_allocations b"
        " WHERE b.team_project_id = a.team_project_id)"
    )).all()
    remaining_teams: set[str] = set()
    for assignment_id, allocation_id, pct, days, all_members, remaining in latest:
        team_id = bind.execute(
            sa.text("SELECT team_id FROM team_projects WHERE system_id = :id"),
            {"id": assignment_id},
        ).scalar()
        # One remainder per team survives; any other one falls back to its share.
        keep_remaining = bool(remaining) and team_id not in remaining_teams
        if keep_remaining:
            remaining_teams.add(team_id)
        bind.execute(
            sa.text(
                "UPDATE team_projects SET share_pct = :pct, share_days = :days,"
                " all_members = :all_members, share_remaining = :remaining WHERE system_id = :id"
            ),
            {
                "pct": max(1, pct), "days": days, "all_members": all_members,
                "remaining": keep_remaining, "id": assignment_id,
            },
        )
        bind.execute(
            sa.text(
                "INSERT INTO team_project_members (team_project_id, member_id, share_pct,"
                " share_days, created_at) SELECT :assignment, member_id, share_pct, share_days,"
                " created_at FROM team_project_allocation_members WHERE allocation_id = :allocation"
            ),
            {"assignment": assignment_id, "allocation": allocation_id},
        )
    op.create_index(
        'uq_team_projects_one_remaining', 'team_projects', ['team_id'],
        unique=True, sqlite_where=sa.text('share_remaining = 1'),
    )
    op.drop_column('team_projects', 'active_to')
    op.drop_column('team_projects', 'active_from')
    op.drop_index(
        'idx_team_project_allocation_members_member', table_name='team_project_allocation_members'
    )
    op.drop_table('team_project_allocation_members')
    op.drop_index('uq_team_project_allocations_date', table_name='team_project_allocations')
    op.drop_index('idx_team_project_allocations_assignment', table_name='team_project_allocations')
    op.drop_table('team_project_allocations')
