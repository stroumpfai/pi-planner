"""Exercises the Alembic migration chain against a real file DB.

The rest of the suite builds its schema from `Base.metadata.create_all`, so nothing
else would catch a broken or missing migration — and CLAUDE.md forbids editing a
migration once it is written, which makes catching it before merge the only chance.
"""
import os
import sqlite3
import subprocess
import sys
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).resolve().parents[2]
_PREVIOUS_REVISION = "d8e9f0a1b2c3"  # head before user timestamps were added

# created_at / modified_at are SQLAlchemy-side defaults, so raw SQL has to supply them.
_NOW = "2026-08-30 12:00:00"


def _insert_team(system_id: str, name: str) -> str:
    return (
        "INSERT INTO teams (system_id, name, normal_day_hours, created_at, modified_at)"
        f" VALUES ('{system_id}', '{name}', 8.0, '{_NOW}', '{_NOW}')"
    )


def _insert_member(system_id: str, team_id: str, name: str, order_index: int) -> str:
    return (
        "INSERT INTO team_members (system_id, team_id, name, order_index, created_at, modified_at)"
        f" VALUES ('{system_id}', '{team_id}', '{name}', {order_index}, '{_NOW}', '{_NOW}')"
    )


def _alembic(target: str, db_path: Path) -> None:
    env = {**os.environ, "DATABASE_URL": f"sqlite+aiosqlite:///{db_path}"}
    result = subprocess.run(
        [sys.executable, "-m", "alembic", "upgrade", target],
        cwd=BACKEND_DIR, env=env, capture_output=True, text=True,
    )
    assert result.returncode == 0, f"alembic upgrade {target} failed:\n{result.stderr}"


def _columns(db_path: Path, table: str) -> dict[str, bool]:
    """Column name → nullable."""
    with sqlite3.connect(db_path) as conn:
        return {row[1]: not row[3] for row in conn.execute(f"PRAGMA table_info({table})")}


def test_upgrade_head_creates_user_timestamp_columns(tmp_path):
    db_path = tmp_path / "migrated.sqlite"
    _alembic("head", db_path)

    columns = _columns(db_path, "users")
    assert columns["created_at"] is False  # NOT NULL
    assert columns["last_login_at"] is True
    assert columns["password_changed_at"] is True


def test_upgrade_backfills_created_at_for_existing_rows(tmp_path):
    db_path = tmp_path / "backfill.sqlite"
    _alembic(_PREVIOUS_REVISION, db_path)

    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "INSERT INTO users (username, password_hash, display_name, role) VALUES (?, ?, ?, ?)",
            ("legacy", "$argon2id$fake", None, "admin"),
        )

    _alembic("head", db_path)

    with sqlite3.connect(db_path) as conn:
        row = conn.execute(
            "SELECT created_at, last_login_at, password_changed_at FROM users WHERE username = 'legacy'"
        ).fetchone()
    # The real creation time was never recorded; migration time is the only honest value.
    assert row[0] is not None
    assert row[1] is None
    assert row[2] is None


def test_rename_preserves_sprint_budget_values(tmp_path):
    """capacity -> available is a rename: the numbers already in the column survive."""
    db_path = tmp_path / "rename.sqlite"
    _alembic("e2f3a4b5c6d7", db_path)  # head before the rename

    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "INSERT INTO projects (system_id, name, effort_unit, created_at, modified_at)"
            f" VALUES ('p1', 'P', 'pts', '{_NOW}', '{_NOW}')"
        )
        conn.execute(
            "INSERT INTO pis (system_id, project_id, name, state, created_at, modified_at)"
            f" VALUES ('pi1', 'p1', 'Q1', 'draft', '{_NOW}', '{_NOW}')"
        )
        conn.execute(
            "INSERT INTO sprints (system_id, pi_id, sprint_index, capacity, created_at, modified_at)"
            f" VALUES ('s1', 'pi1', 0, 34, '{_NOW}', '{_NOW}')"
        )

    _alembic("head", db_path)

    columns = _columns(db_path, "sprints")
    assert "available" in columns
    assert "capacity" not in columns
    with sqlite3.connect(db_path) as conn:
        assert conn.execute("SELECT available FROM sprints WHERE system_id = 's1'").fetchone()[0] == 34


def test_upgrade_head_creates_team_tables(tmp_path):
    db_path = tmp_path / "teams.sqlite"
    _alembic("head", db_path)

    with sqlite3.connect(db_path) as conn:
        tables = {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    assert {
        "teams", "team_members", "member_pattern_versions",
        "absences", "meetings", "meeting_attendees", "team_projects",
    } <= tables

    versions = _columns(db_path, "member_pattern_versions")
    for day in ("mon", "tue", "wed", "thu", "fri", "sat", "sun"):
        assert f"{day}_am" in versions and f"{day}_pm" in versions
    # Half-open intervals are derived from effective_from alone — there is no end.
    assert "effective_to" not in versions


def test_team_and_member_names_are_case_insensitively_unique(tmp_path):
    """SQLite cannot reflect expression indexes, so these two are hand-written."""
    db_path = tmp_path / "unique.sqlite"
    _alembic("head", db_path)

    with sqlite3.connect(db_path) as conn:
        conn.execute(_insert_team("t1", "Platform"))
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(_insert_team("t2", "platform"))

        conn.execute(_insert_member("m1", "t1", "Alice", 0))
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(_insert_member("m2", "t1", "alice", 1))


def test_existing_members_still_count_towards_capacity_after_upgrade(tmp_path):
    """The flag arrives on for everyone, so no team's numbers move on upgrade."""
    db_path = tmp_path / "counts.sqlite"
    _alembic("f7a1c2d3e4b5", db_path)  # head before the flag was added

    with sqlite3.connect(db_path) as conn:
        conn.execute(_insert_team("t1", "Platform"))
        conn.execute(_insert_member("m1", "t1", "Alice", 0))

    _alembic("head", db_path)

    with sqlite3.connect(db_path) as conn:
        row = conn.execute(
            "SELECT counts_towards_capacity FROM team_members WHERE system_id = 'm1'"
        ).fetchone()
        assert row[0] == 1
        # Adding the column must not have dropped the case-insensitive name index.
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(_insert_member("m2", "t1", "alice", 1))


def test_existing_items_get_no_completion_date_on_upgrade(tmp_path):
    """completed_on arrives null and indexed; nothing is backfilled (team-achievement.md §9.2)."""
    db_path = tmp_path / "completed.sqlite"
    _alembic("head", db_path)

    columns = _columns(db_path, "pbis")
    assert "completed_on" in columns
    with sqlite3.connect(db_path) as conn:
        indexes = {row[1] for row in conn.execute("PRAGMA index_list('pbis')")}
    assert "idx_pbis_completed_on" in indexes

    env = {**os.environ, "DATABASE_URL": f"sqlite+aiosqlite:///{db_path}"}
    result = subprocess.run(
        [sys.executable, "-m", "alembic", "downgrade", "b9c0d1e2f3a4"],
        cwd=BACKEND_DIR, env=env, capture_output=True, text=True,
    )
    assert result.returncode == 0, result.stderr
    assert "completed_on" not in _columns(db_path, "pbis")


def test_upgrade_head_creates_holiday_calendar_tables(tmp_path):
    """Four new tables, nothing existing altered (public-holidays.md §3.8)."""
    db_path = tmp_path / "holidays.sqlite"
    _alembic("head", db_path)

    with sqlite3.connect(db_path) as conn:
        tables = {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        assert {
            "holiday_calendars", "holiday_entries", "team_holiday_calendars", "holiday_exceptions",
        } <= tables
        insert = (
            "INSERT INTO holiday_calendars (system_id, name, created_at, modified_at)"
            f" VALUES ('{{id}}', '{{name}}', '{_NOW}', '{_NOW}')"
        )
        conn.execute(insert.format(id="c1", name="Switzerland"))
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(insert.format(id="c2", name="SWITZERLAND"))

    env = {**os.environ, "DATABASE_URL": f"sqlite+aiosqlite:///{db_path}"}
    result = subprocess.run(
        [sys.executable, "-m", "alembic", "downgrade", "e3f4a5b6c7d8"],
        cwd=BACKEND_DIR, env=env, capture_output=True, text=True,
    )
    assert result.returncode == 0, result.stderr
    with sqlite3.connect(db_path) as conn:
        tables = {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    assert "holiday_calendars" not in tables


def test_existing_assignments_still_count_the_whole_team_after_upgrade(tmp_path):
    """The scope arrives as "everyone" for every assignment (ADR 0009)."""
    db_path = tmp_path / "scope.sqlite"
    _alembic("f4a5b6c7d8e9", db_path)  # head before assignment scopes

    with sqlite3.connect(db_path) as conn:
        conn.execute(_insert_team("t1", "Platform"))
        conn.execute(
            "INSERT INTO projects (system_id, name, effort_unit, created_at, modified_at)"
            f" VALUES ('p1', 'Portal', 'pts', '{_NOW}', '{_NOW}')"
        )
        conn.execute(
            "INSERT INTO team_projects (system_id, team_id, project_id, created_at, modified_at)"
            f" VALUES ('a1', 't1', 'p1', '{_NOW}', '{_NOW}')"
        )

    _alembic("a5b6c7d8e9f0", db_path)  # read before ADR 0020 moved them

    with sqlite3.connect(db_path) as conn:
        row = conn.execute("SELECT all_members FROM team_projects WHERE system_id = 'a1'").fetchone()
        assert row[0] == 1
        tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        assert "team_project_members" in tables
        # Adding the column must not have dropped the one-team-per-project index.
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                "INSERT INTO team_projects (system_id, team_id, project_id, created_at, modified_at)"
                f" VALUES ('a2', 't1', 'p1', '{_NOW}', '{_NOW}')"
            )


def test_upgrade_revokes_keys_left_behind_by_deleted_users(tmp_path):
    """Deleting a user used to leave their keys active, ready for a new account
    with the same username to inherit."""
    db_path = tmp_path / "orphan_keys.sqlite"
    _alembic("a5b6c7d8e9f0", db_path)  # head before the clean-up

    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "INSERT INTO users (username, password_hash, role, created_at)"
            f" VALUES ('alice', '$argon2id$x', 'admin', '{_NOW}')"
        )
        for key_id, username in (("kid_alice", "alice"), ("kid_gone", "bob")):
            conn.execute(
                "INSERT INTO api_keys (id, username, key_hash, name, created_at, is_active)"
                f" VALUES ('{key_id}', '{username}', 'h', 'MCP', '{_NOW}', 1)"
            )

    _alembic("b6c7d8e9f0a1", db_path)  # the clean-up; fff14f033a26 later deletes such keys

    with sqlite3.connect(db_path) as conn:
        active = dict(conn.execute("SELECT id, is_active FROM api_keys"))
    assert active == {"kid_alice": 1, "kid_gone": 0}


def test_existing_shares_stay_percentages_after_upgrade(tmp_path):
    """Days arrive empty everywhere, so every share keeps its percentage (ADR 0010)."""
    db_path = tmp_path / "days.sqlite"
    _alembic("b6c7d8e9f0a1", db_path)  # head before shares in days

    with sqlite3.connect(db_path) as conn:
        conn.execute(_insert_team("t1", "Platform"))
        conn.execute(
            "INSERT INTO projects (system_id, name, effort_unit, created_at, modified_at)"
            f" VALUES ('p1', 'Portal', 'pts', '{_NOW}', '{_NOW}')"
        )
        conn.execute(
            "INSERT INTO team_projects"
            " (system_id, team_id, project_id, share_pct, created_at, modified_at)"
            f" VALUES ('a1', 't1', 'p1', 70, '{_NOW}', '{_NOW}')"
        )

    _alembic("430b3b64dbd7", db_path)  # read before ADR 0020 moved them

    with sqlite3.connect(db_path) as conn:
        row = conn.execute(
            "SELECT share_pct, share_days FROM team_projects WHERE system_id = 'a1'"
        ).fetchone()
        assert row == (70, None)
    assert {"share_pct", "share_days"} <= set(_columns(db_path, "team_project_members"))


def test_upgrade_adds_absence_source_uid_unique_per_member_when_set(tmp_path):
    """Existing absences stay hand-entered; imported ones are unique per member (ADR 0011)."""
    db_path = tmp_path / "source_uid.sqlite"
    _alembic("430b3b64dbd7", db_path)  # head before imported absences

    with sqlite3.connect(db_path) as conn:
        conn.execute(_insert_team("t1", "Platform"))
        conn.execute(_insert_member("m1", "t1", "Anna", 0))
        conn.execute(
            "INSERT INTO absences (system_id, team_id, member_id, kind, start_date, created_at, modified_at)"
            f" VALUES ('a1', 't1', 'm1', 'range', '2026-11-02', '{_NOW}', '{_NOW}')"
        )

    _alembic("head", db_path)

    assert _columns(db_path, "absences")["source_uid"] is True
    insert = (
        "INSERT INTO absences (system_id, team_id, member_id, kind, start_date, source_uid,"
        " created_at, modified_at) VALUES ('{id}', 't1', 'm1', 'range', '2026-11-03', {uid},"
        f" '{_NOW}', '{_NOW}')"
    )
    with sqlite3.connect(db_path) as conn:
        assert conn.execute("SELECT source_uid FROM absences WHERE system_id = 'a1'").fetchone() == (None,)
        conn.execute(insert.format(id="a2", uid="NULL"))  # two hand-entered rows never collide
        conn.execute(insert.format(id="a3", uid="'evt@outlook'"))
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(insert.format(id="a4", uid="'evt@outlook'"))


def test_upgrade_adds_share_remaining_off_and_one_per_team(tmp_path):
    """Every existing assignment keeps its share; a team takes one remainder (ADR 0012)."""
    db_path = tmp_path / "remaining.sqlite"
    _alembic("6f20013e7f2d", db_path)  # head before the remaining capacity

    with sqlite3.connect(db_path) as conn:
        conn.execute(_insert_team("t1", "Platform"))
        for pid, name in (("p1", "Portal"), ("p2", "Billing"), ("p3", "Search")):
            conn.execute(
                "INSERT INTO projects (system_id, name, effort_unit, created_at, modified_at)"
                f" VALUES ('{pid}', '{name}', 'pts', '{_NOW}', '{_NOW}')"
            )
        conn.execute(
            "INSERT INTO team_projects"
            " (system_id, team_id, project_id, share_pct, created_at, modified_at)"
            f" VALUES ('a1', 't1', 'p1', 70, '{_NOW}', '{_NOW}')"
        )

    _alembic("c3d4e5f6a7b8", db_path)  # read before ADR 0020 moved them

    insert = (
        "INSERT INTO team_projects (system_id, team_id, project_id, share_pct, share_remaining,"
        " created_at, modified_at) VALUES ('{id}', 't1', '{pid}', 100, 1,"
        f" '{_NOW}', '{_NOW}')"
    )
    with sqlite3.connect(db_path) as conn:
        assert conn.execute(
            "SELECT share_pct, share_remaining FROM team_projects WHERE system_id = 'a1'"
        ).fetchone() == (70, 0)
        conn.execute(insert.format(id="a2", pid="p2"))
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(insert.format(id="a3", pid="p3"))


def test_team_colours_are_back_filled_in_creation_order(tmp_path):
    """Existing teams get distinct colours, oldest first (plan-home-page.md, B2)."""
    db_path = tmp_path / "colours.sqlite"
    _alembic("a1e2c3d4f5b6", db_path)  # head before teams.color

    with sqlite3.connect(db_path) as conn:
        for index, (team_id, name) in enumerate([("t-b", "Second"), ("t-a", "First"), ("t-c", "Third")]):
            created = f"2026-08-3{index} 12:00:00" if team_id != "t-a" else "2026-08-01 12:00:00"
            conn.execute(
                "INSERT INTO teams (system_id, name, normal_day_hours, created_at, modified_at)"
                f" VALUES ('{team_id}', '{name}', 8.0, '{created}', '{created}')"
            )

    _alembic("head", db_path)

    assert _columns(db_path, "teams")["color"] is False  # NOT NULL
    with sqlite3.connect(db_path) as conn:
        colours = dict(conn.execute("SELECT name, color FROM teams").fetchall())
    assert colours == {"First": "indigo", "Second": "teal", "Third": "pink"}


def test_two_team_colours_are_renamed_and_the_downgrade_puts_them_back(tmp_path):
    """``amber`` → ``ochre``, ``lime`` → ``olive``; every other key is left alone (ADR 0029)."""
    db_path = tmp_path / "renamed.sqlite"
    _alembic("c3d4e5f6a7b9", db_path)  # head before the rename

    before = {"Amber": "amber", "Lime": "lime", "Pink": "pink", "Slate": "slate"}
    with sqlite3.connect(db_path) as conn:
        for name, colour in before.items():
            conn.execute(
                "INSERT INTO teams (system_id, name, normal_day_hours, color, created_at, modified_at)"
                f" VALUES ('t-{colour}', '{name}', 8.0, '{colour}', '2026-12-01 12:00:00', '2026-12-01 12:00:00')"
            )

    def colours() -> dict[str, str]:
        with sqlite3.connect(db_path) as conn:
            return dict(conn.execute("SELECT name, color FROM teams").fetchall())

    _alembic("d4e5f6a7b9c1", db_path)
    assert colours() == {"Amber": "ochre", "Lime": "olive", "Pink": "pink", "Slate": "slate"}

    env = {**os.environ, "DATABASE_URL": f"sqlite+aiosqlite:///{db_path}"}
    result = subprocess.run(
        [sys.executable, "-m", "alembic", "downgrade", "c3d4e5f6a7b9"],
        cwd=BACKEND_DIR, env=env, capture_output=True, text=True,
    )
    assert result.returncode == 0, result.stderr
    assert colours() == before


def test_unassigned_features_are_marked_as_placeholders(tmp_path):
    """Only an ID-less "Unassigned" is the import's old placeholder (ADR 0017)."""
    db_path = tmp_path / "placeholders.sqlite"
    _alembic("a9b8c7d6e5f4", db_path)  # head before features.is_placeholder

    with sqlite3.connect(db_path) as conn:
        for system_id, user_id, title, location in [
            ("f-backlog", "NULL", "Unassigned", "backlog"),
            ("f-board", "NULL", "Unassigned", "pi"),
            ("f-numbered", "7", "Unassigned", "backlog"),
            ("f-renamed", "NULL", "Unassigned stories", "backlog"),
            ("f-real", "101", "Auth", "backlog"),
        ]:
            conn.execute(
                "INSERT INTO features (system_id, project_id, user_id, title, location, created_at, modified_at)"
                f" VALUES ('{system_id}', 'p1', {user_id}, '{title}', '{location}', '{_NOW}', '{_NOW}')"
            )

    _alembic("1e44ec03a985", db_path)  # its features name no real project, which head would repair away

    assert _columns(db_path, "features")["is_placeholder"] is False  # NOT NULL
    with sqlite3.connect(db_path) as conn:
        marked = {row[0] for row in conn.execute("SELECT system_id FROM features WHERE is_placeholder")}
    assert marked == {"f-backlog", "f-board"}


def test_existing_assignments_become_one_allocation_version_open_ended(tmp_path):
    """Each assignment keeps its share, scope and member shares as one version (ADR 0020)."""
    db_path = tmp_path / "allocations.sqlite"
    _alembic("1e44ec03a985", db_path)  # head before dated allocations

    with sqlite3.connect(db_path) as conn:
        conn.execute(_insert_team("t1", "Platform"))
        conn.execute(_insert_member("m1", "t1", "Anna", 0))
        conn.execute(
            "INSERT INTO projects (system_id, name, effort_unit, created_at, modified_at)"
            f" VALUES ('p1', 'Portal', 'pts', '{_NOW}', '{_NOW}')"
        )
        conn.execute(
            "INSERT INTO team_projects (system_id, team_id, project_id, share_pct, share_days,"
            " all_members, share_remaining, created_at, modified_at)"
            f" VALUES ('a1', 't1', 'p1', 70, NULL, 0, 0, '{_NOW}', '{_NOW}')"
        )
        conn.execute(
            "INSERT INTO team_project_members (team_project_id, member_id, share_pct, share_days,"
            f" created_at) VALUES ('a1', 'm1', NULL, 2.0, '{_NOW}')"
        )

    _alembic("head", db_path)

    with sqlite3.connect(db_path) as conn:
        version = conn.execute(
            "SELECT system_id, effective_from, share_pct, share_days, all_members, share_remaining"
            " FROM team_project_allocations WHERE team_project_id = 'a1'"
        ).fetchall()
        assert [row[1:] for row in version] == [("2000-01-01", 70, None, 0, 0)]
        members = conn.execute(
            "SELECT member_id, share_pct, share_days FROM team_project_allocation_members"
            " WHERE allocation_id = ?", (version[0][0],)
        ).fetchall()
        assert members == [("m1", None, 2.0)]
        period = conn.execute(
            "SELECT active_from, active_to FROM team_projects WHERE system_id = 'a1'"
        ).fetchone()
        assert period == (None, None)
        tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    assert "team_project_members" not in tables
    assert not {"share_pct", "share_days", "all_members", "share_remaining"} & set(
        _columns(db_path, "team_projects")
    )


def _foreign_key_rules(conn: sqlite3.Connection, table: str) -> dict[str, str]:
    """FK column → its ON DELETE action."""
    return {row[3]: row[6] for row in conn.execute(f"PRAGMA foreign_key_list({table})")}


def test_upgrade_repairs_rows_that_point_at_nothing(tmp_path):
    """Enforcement is turned on from this revision (ADR 0022), so rows that were
    let through without it are settled first, as the database would have."""
    db_path = tmp_path / "dangling.sqlite"
    _alembic("a7c3e9f1b2d4", db_path)  # head before enforcement

    with sqlite3.connect(db_path) as conn:
        conn.execute(_insert_team("t1", "Kept"))
        conn.execute(_insert_member("m-kept", "t1", "Ann", 0))
        conn.execute(_insert_member("m-orphan", "t-gone", "Bob", 1))
        conn.execute(
            "INSERT INTO api_keys (id, username, key_hash, name, created_at, is_active)"
            f" VALUES ('kid_gone', 'bob', 'h', 'MCP', '{_NOW}', 0)"
        )
        conn.execute(
            "INSERT INTO activity_logs (actor_type, actor_username, api_key_id, action, timestamp, status)"
            f" VALUES ('mcp_bot', 'bob', 'kid_gone', 'project.create', '{_NOW}', 'success')"
        )

    _alembic("head", db_path)

    with sqlite3.connect(db_path) as conn:
        assert conn.execute("PRAGMA foreign_key_check").fetchall() == []
        members = [r[0] for r in conn.execute("SELECT system_id FROM team_members")]
        assert members == ["m-kept"]  # a member cannot exist without its team
        assert conn.execute("SELECT count(*) FROM api_keys").fetchone() == (0,)
        # The entry stays and still says who acted; only its key link is gone.
        assert conn.execute("SELECT actor_username, api_key_id FROM activity_logs").fetchall() == [("bob", None)]


def test_upgrade_sets_the_four_corrected_delete_rules(tmp_path):
    db_path = tmp_path / "rules.sqlite"
    _alembic("head", db_path)

    with sqlite3.connect(db_path) as conn:
        assert _foreign_key_rules(conn, "groups")["story_system_id"] == "SET NULL"
        assert _foreign_key_rules(conn, "groups")["feature_system_id"] == "CASCADE"  # rebuilt, kept
        assert _foreign_key_rules(conn, "pbis")["group_id"] == "SET NULL"
        assert _foreign_key_rules(conn, "pbis")["state_id"] == "RESTRICT"  # rebuilt, kept
        assert _foreign_key_rules(conn, "api_keys")["username"] == "CASCADE"
        assert _foreign_key_rules(conn, "activity_logs")["api_key_id"] == "SET NULL"
        indexes = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type = 'index'")}
    # The partial unique indexes on groups survive the rebuild.
    assert {"uq_implicit_group_story", "uq_groups_swimline_name_explicit"} <= indexes


def test_upgrade_adds_pi_plan_baselines_and_the_import_date(tmp_path):
    db_path = tmp_path / "baselines.sqlite"
    _alembic("head", db_path)

    columns = _columns(db_path, "pi_plan_baselines")
    assert columns == {
        "system_id": False, "pi_id": False, "saved_at": False, "saved_by": True,
        "trigger": False, "plan": False, "teams": False, "snapshot_id": False,
    }
    # Null until a project's first import: the migration invents none.
    assert _columns(db_path, "projects")["last_csv_import_at"] is True
    with sqlite3.connect(db_path) as conn:
        rules = _foreign_key_rules(conn, "pi_plan_baselines")
        indexes = {
            r[0]: r[1] for r in conn.execute(
                "SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'pi_plan_baselines'"
            )
        }
    assert rules == {"pi_id": "CASCADE", "snapshot_id": "RESTRICT"}
    assert "UNIQUE" in indexes["uq_pi_plan_baselines_pi"]


def test_existing_projects_keep_five_sprints_per_pi_after_upgrade(tmp_path):
    db_path = tmp_path / "migrated.sqlite"
    _alembic("c3e5a7b9d1f2", db_path)  # head before sprints_per_increment
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "INSERT INTO projects (system_id, name, created_at, modified_at)"
            f" VALUES ('p1', 'Billing', '{_NOW}', '{_NOW}')"
        )
    _alembic("head", db_path)

    assert _columns(db_path, "projects")["sprints_per_increment"] is False  # NOT NULL
    with sqlite3.connect(db_path) as conn:
        assert conn.execute("SELECT sprints_per_increment FROM projects").fetchone() == (5,)


def test_existing_projects_have_no_sprint_length_after_upgrade(tmp_path):
    db_path = tmp_path / "migrated.sqlite"
    _alembic("d4f6a8c0e2b1", db_path)  # head before sprint_length_weeks
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "INSERT INTO projects (system_id, name, created_at, modified_at)"
            f" VALUES ('p1', 'Billing', '{_NOW}', '{_NOW}')"
        )
    _alembic("head", db_path)

    assert _columns(db_path, "projects")["sprint_length_weeks"] is True  # nullable
    with sqlite3.connect(db_path) as conn:
        assert conn.execute("SELECT sprint_length_weeks FROM projects").fetchone() == (None,)


def test_existing_projects_say_pi_after_upgrade(tmp_path):
    db_path = tmp_path / "migrated.sqlite"
    _alembic("e5a7c9b1d3f4", db_path)  # head before increment_term
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "INSERT INTO projects (system_id, name, created_at, modified_at)"
            f" VALUES ('p1', 'Billing', '{_NOW}', '{_NOW}')"
        )
    _alembic("head", db_path)

    columns = _columns(db_path, "projects")
    assert columns["increment_term"] is True and columns["increment_term_plural"] is True  # nullable
    with sqlite3.connect(db_path) as conn:
        assert conn.execute("SELECT increment_term, increment_term_plural FROM projects").fetchone() == (None, None)


def test_existing_assignments_become_their_projects_default_team(tmp_path):
    """One team per project until now: marking it keeps every figure once owners are read (ADR 0027)."""
    db_path = tmp_path / "owners.sqlite"
    _alembic("f6b8d0c2e4a5", db_path)  # head before item owners

    with sqlite3.connect(db_path) as conn:
        conn.execute(_insert_team("t1", "Platform"))
        conn.execute(
            "INSERT INTO projects (system_id, name, effort_unit, sprints_per_increment,"
            f" created_at, modified_at) VALUES ('p1', 'Portal', 'pts', 5, '{_NOW}', '{_NOW}')"
        )
        conn.execute(
            "INSERT INTO team_projects (system_id, team_id, project_id, created_at, modified_at)"
            f" VALUES ('a1', 't1', 'p1', '{_NOW}', '{_NOW}')"
        )
        conn.execute(
            "INSERT INTO features (system_id, project_id, title, location, area_path,"
            f" is_placeholder, created_at, modified_at)"
            f" VALUES ('f1', 'p1', 'Auth', 'backlog', 'Planner\\Team A', 0, '{_NOW}', '{_NOW}')"
        )

    _alembic("head", db_path)

    with sqlite3.connect(db_path) as conn:
        assert conn.execute("SELECT is_default FROM team_projects").fetchall() == [(1,)]
        assert conn.execute("SELECT team_id FROM features").fetchall() == [(None,)]
        assert _columns(db_path, "pbis")["team_id"] is True
        assert conn.execute("SELECT count(*) FROM team_project_area_paths").fetchone() == (0,)
        # At most one default per project.
        conn.execute(_insert_team("t2", "Mobile"))
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                "INSERT INTO team_projects (system_id, team_id, project_id, is_default,"
                f" created_at, modified_at) VALUES ('a2', 't2', 'p1', 1, '{_NOW}', '{_NOW}')"
            )


def test_existing_sprint_values_become_their_teams_rows(tmp_path):
    """A served project's sprints keep their Available, as their one team's rows (ADR 0028)."""
    db_path = tmp_path / "available.sqlite"
    _alembic("a1b2c3d4e5f7", db_path)  # head before per-team Available

    with sqlite3.connect(db_path) as conn:
        conn.execute(_insert_team("t1", "Platform"))
        for project_id, name in (("p1", "Portal"), ("p2", "Unserved")):
            conn.execute(
                "INSERT INTO projects (system_id, name, effort_unit, sprints_per_increment,"
                f" created_at, modified_at) VALUES ('{project_id}', '{name}', 'pts', 5,"
                f" '{_NOW}', '{_NOW}')"
            )
            conn.execute(
                "INSERT INTO pis (system_id, project_id, name, state, created_at, modified_at)"
                f" VALUES ('pi-{project_id}', '{project_id}', 'PI 1', 'draft', '{_NOW}', '{_NOW}')"
            )
        conn.execute(
            "INSERT INTO team_projects (system_id, team_id, project_id, is_default,"
            f" created_at, modified_at) VALUES ('a1', 't1', 'p1', 1, '{_NOW}', '{_NOW}')"
        )
        conn.execute(
            "INSERT INTO sprints (system_id, pi_id, sprint_index, available, available_pushed_at,"
            f" created_at, modified_at) VALUES ('s1', 'pi-p1', 0, 14, '{_NOW}', '{_NOW}', '{_NOW}')"
        )
        conn.execute(
            "INSERT INTO sprints (system_id, pi_id, sprint_index, available, created_at, modified_at)"
            f" VALUES ('s2', 'pi-p1', 1, 0, '{_NOW}', '{_NOW}')"
        )
        conn.execute(
            "INSERT INTO sprints (system_id, pi_id, sprint_index, available, created_at, modified_at)"
            f" VALUES ('s3', 'pi-p2', 0, 9, '{_NOW}', '{_NOW}')"
        )

    _alembic("head", db_path)

    with sqlite3.connect(db_path) as conn:
        rows = conn.execute(
            "SELECT sprint_id, team_project_id, available, pushed_at FROM sprint_team_available"
            " ORDER BY sprint_id"
        ).fetchall()
        assert [row[:3] for row in rows] == [("s1", "a1", 14), ("s2", "a1", 0)]
        assert rows[0][3] is not None and rows[1][3] is None
        assert conn.execute("SELECT available FROM sprints ORDER BY system_id").fetchall() == [
            (14,), (0,), (9,),
        ]
    assert "available_pushed_at" not in _columns(db_path, "sprints")
