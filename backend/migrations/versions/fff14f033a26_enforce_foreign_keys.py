"""enforce foreign keys: repair dangling rows, fix four ondelete rules

Revision ID: fff14f033a26
Revises: a7c3e9f1b2d4
Create Date: 2026-12-06

From this version the app runs every SQLite connection with
``PRAGMA foreign_keys=ON`` (ADR 0022). Until now the declared foreign keys were
never checked, so a database may hold rows pointing at nothing. This migration
first repairs them, then fixes the rules that would otherwise misbehave once
they fire.

**Repair.** ``PRAGMA foreign_key_check`` lists every row whose reference has no
target. Such a row is either unreachable (its parent is gone) or holds a link to
nothing, so each is settled as the database would have had it been enforcing:
a nullable reference is set to NULL; a row that cannot exist without its parent
is deleted. Deleting can orphan a further row, so the check repeats until it is
empty. Each repair is printed to the migration log. The known case is API keys of
users deleted before #6 was fixed, which ``b6c7d8e9f0a1`` deactivated but kept.

**Rules.**
- ``groups.story_system_id`` CASCADE → SET NULL: deleting the story an implicit
  group was made for must not delete the group while other stories are in it.
- ``pbis.group_id`` → SET NULL: the model always said so; the migration that
  created the column left it NO ACTION, so deleting a group would be refused.
- ``api_keys.username`` → CASCADE: keys go with their user.
- ``activity_logs.api_key_id`` → SET NULL: an entry outlives its key.

Runs with enforcement off (migrations/env.py): rebuilding a table drops it, and
with enforcement on that would cascade into its children.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "fff14f033a26"
down_revision: Union[str, None] = "a7c3e9f1b2d4"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# Names for the foreign keys created without one, so the rebuild can drop them.
_NAMING = {"fk": "fk_%(table_name)s_%(column_0_name)s"}

# (table, column, referred table, referred column, old ondelete, new ondelete)
_RULES = [
    ("groups", "story_system_id", "pbis", "system_id", "CASCADE", "SET NULL"),
    ("pbis", "group_id", "groups", "system_id", None, "SET NULL"),
    ("api_keys", "username", "users", "username", None, "CASCADE"),
    ("activity_logs", "api_key_id", "api_keys", "id", None, "SET NULL"),
]


def _quote(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def _repair_dangling_rows(conn: sa.Connection) -> None:
    for _ in range(50):
        violations = conn.exec_driver_sql("PRAGMA foreign_key_check").fetchall()
        if not violations:
            return
        for table, rowid, parent, fk_index in violations:
            if rowid is None:
                raise RuntimeError(f"{table} has a dangling reference to {parent} and no rowid to repair it by")
            fk_columns = [
                row[3] for row in conn.exec_driver_sql(f"PRAGMA foreign_key_list({_quote(table)})")
                if row[0] == fk_index
            ]
            not_null = {
                row[1] for row in conn.exec_driver_sql(f"PRAGMA table_info({_quote(table)})") if row[3]
            }
            if not_null.isdisjoint(fk_columns):
                sets = ", ".join(f"{_quote(c)} = NULL" for c in fk_columns)
                conn.exec_driver_sql(f"UPDATE {_quote(table)} SET {sets} WHERE rowid = ?", (rowid,))
                print(f"  foreign keys: {table} row {rowid}: {', '.join(fk_columns)} pointed at no {parent}; set to NULL")
            else:
                conn.exec_driver_sql(f"DELETE FROM {_quote(table)} WHERE rowid = ?", (rowid,))
                print(f"  foreign keys: {table} row {rowid}: needs a {parent} row that does not exist; deleted")
    raise RuntimeError("foreign keys: dangling rows remain after 50 repair passes")


def _set_rule(table: str, column: str, referred: str, referred_column: str, ondelete: str | None) -> None:
    with op.batch_alter_table(table, naming_convention=_NAMING, recreate="always") as batch:
        batch.drop_constraint(f"fk_{table}_{column}", type_="foreignkey")
        batch.create_foreign_key(
            f"fk_{table}_{column}", referred, [column], [referred_column], ondelete=ondelete
        )


def upgrade() -> None:
    _repair_dangling_rows(op.get_bind())
    for table, column, referred, referred_column, _old, new in _RULES:
        _set_rule(table, column, referred, referred_column, new)


def downgrade() -> None:
    for table, column, referred, referred_column, old, _new in reversed(_RULES):
        _set_rule(table, column, referred, referred_column, old)
