"""pi_events: a colour instead of a type, and an optional description

Revision ID: a1e2c3d4f5b6
Revises: d4e5f6a7b8c9
Create Date: 2026-11-28

An event's type had one visible effect left, its colour, and nothing on the
board said what each colour meant. The type becomes the colour itself, picked
from a fixed palette, and every existing event keeps the colour it showed:
release → green, milestone → blue, deadline → red, pilot → purple,
go_no_go → orange, other → gray.

``description`` is optional free text (up to 500 characters, enforced by the
API), shown in the event's tooltip and in the reports.

Downgrade maps colours back to the type that drew them; blue returns as
milestone, and a description is lost.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'a1e2c3d4f5b6'
down_revision: Union[str, Sequence[str], None] = 'd4e5f6a7b8c9'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_TYPE_TO_COLOR = {
    'release': 'green',
    'milestone': 'blue',
    'deadline': 'red',
    'pilot': 'purple',
    'go_no_go': 'orange',
    'other': 'gray',
}


def upgrade() -> None:
    with op.batch_alter_table('pi_events', schema=None) as batch_op:
        batch_op.add_column(sa.Column('color', sa.Text(), nullable=False, server_default='blue'))
        batch_op.add_column(sa.Column('description', sa.Text(), nullable=True))

    pi_events = sa.table('pi_events', sa.column('event_type', sa.Text()), sa.column('color', sa.Text()))
    for event_type, color in _TYPE_TO_COLOR.items():
        op.execute(pi_events.update().where(pi_events.c.event_type == event_type).values(color=color))

    with op.batch_alter_table('pi_events', schema=None) as batch_op:
        batch_op.drop_column('event_type')


def downgrade() -> None:
    with op.batch_alter_table('pi_events', schema=None) as batch_op:
        batch_op.add_column(sa.Column('event_type', sa.Text(), nullable=False, server_default='other'))

    pi_events = sa.table('pi_events', sa.column('event_type', sa.Text()), sa.column('color', sa.Text()))
    for event_type, color in _TYPE_TO_COLOR.items():
        op.execute(pi_events.update().where(pi_events.c.color == color).values(event_type=event_type))

    with op.batch_alter_table('pi_events', schema=None) as batch_op:
        batch_op.drop_column('description')
        batch_op.drop_column('color')
