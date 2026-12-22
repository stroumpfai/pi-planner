"""rename two team colours

Revision ID: d4e5f6a7b9c1
Revises: c3d4e5f6a7b9
Create Date: 2026-12-22

The palette was retuned for colour-vision deficiencies (ADR 0029), and two keys
stopped describing their colour: ``amber`` became a brown-gold and ``lime`` an
olive. They are now ``ochre`` and ``olive``. The colours themselves, and their
places in the palette, do not change — only the key stored on each team.

``teams.color`` is the only place a team colour is stored: snapshots, project
exports and the activity log hold none. The pairs are written out here because a
migration must not import app code that later changes.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'd4e5f6a7b9c1'
down_revision: Union[str, Sequence[str], None] = 'c3d4e5f6a7b9'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_RENAMED = (("amber", "ochre"), ("lime", "olive"))


def _rename(pairs: Sequence[tuple[str, str]]) -> None:
    conn = op.get_bind()
    for old, new in pairs:
        conn.execute(
            sa.text("UPDATE teams SET color = :new WHERE color = :old"), {"old": old, "new": new}
        )


def upgrade() -> None:
    _rename(_RENAMED)


def downgrade() -> None:
    _rename([(new, old) for old, new in _RENAMED])
