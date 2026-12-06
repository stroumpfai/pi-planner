# SQLite enforces foreign keys

The models have always declared their foreign keys, `ondelete` rules included, but SQLite checks a foreign key only on a connection that runs `PRAGMA foreign_keys=ON`, and none did. A row could point at nothing, and no `CASCADE`, `SET NULL` or `RESTRICT` ever fired. ADRs 0004, 0009 and 0013 were written around that: every delete removed what pointed at it by hand, and a path that forgot left an orphan behind. Two such orphans became bugs: a feature continuation that outlived its origin (ADR 0004), and API keys that outlived their user and came back with the next account of that name (security audit #6). Security audit #4 found the general case: nothing stopped a write from naming an ID that did not exist.

## The rules

1. **Every connection the app opens enforces foreign keys.** `enforce_foreign_keys()` in `app/database.py` runs the pragma on connect, for the app's engine and for every test engine, so the suite runs under production's rules.
2. **Migrations run without it.** A batch migration rebuilds a table by dropping it, and with enforcement on, dropping a parent would cascade into its children. Alembic's engine (`migrations/env.py`) does not call `enforce_foreign_keys()`.
3. **The hand-written cleanup stays.** Each delete still removes what it takes with it, and broadcasts and logs it. The database is the backstop: a path that forgets now gets an error or the declared rule, not an orphan.
4. **Four rules change** (migration `fff14f033a26`):
   - `groups.story_system_id` goes from `CASCADE` to `SET NULL`. Other stories may have joined an implicit group. Deleting the story it was made for must not delete the group and take them out of their sprint. `pbi_delete` drops the group once it is empty.
   - `pbis.group_id` becomes `SET NULL` in migrated databases. The model always said so, but the migration that created the column left it `NO ACTION`, so deleting a group with stories would have been refused.
   - `api_keys.username` becomes `CASCADE`. A key goes with its user. `delete_user` deletes them explicitly as well, so the order of the deletes never depends on the rule.
   - `activity_logs.api_key_id` becomes `SET NULL`. An entry outlives its key and still names who acted in `actor_username`.
5. **Rows that already point at nothing are repaired in the migration**, as the database would have done had it been enforcing. A nullable reference is set to NULL. A row that cannot exist without its parent is deleted. Each repair is printed in the migration log.

## Considered options

**Keep enforcement off and check IDs in the routes only.** Rejected. That is what security audit #4a did for placement IDs, and it stays, because it answers a foreign project's ID with a 404 and not an integrity error. But it covers only the routes someone thought of. Enforcement covers the rest.

**Drop the hand-written cleanup and rely on the cascades.** Rejected. The cleanup decides more than the database can: an explicit group is kept when its last story leaves, an implicit one is not. It also knows what to broadcast over SSE and what to count in the activity log.

**Refuse to start, or run without enforcement, when the database has dangling rows.** Rejected. A refused start takes the app down over rows nobody can see. A silent fallback leaves the database unchecked without anyone noticing. Repairing once, in the migration, leaves neither.

## Consequences

- A write naming an ID that does not exist fails with an integrity error, a 500, where the route does not check it first. The routes that take IDs from clients check them (audit #4a), so such a 500 means a missing check.
- Deleting a user deletes their API keys. The admin key list no longer shows a deleted user's revoked keys.
- Tests can no longer insert rows that point at nothing. A fixture must create the rows it refers to.
- ADRs 0004, 0009 and 0013 describe a database without enforcement. Their decisions stand; only their reasoning about orphans is superseded here.
