# Teams have a stored colour

Every team has a `color`, one of eight palette keys: `indigo`, `teal`, `pink`, `amber`, `sky`, `violet`, `lime`, `rose`. It is a column on `teams`, returned in every `TeamResponse`.

- **A new team gets the least-used key** unless one is chosen. Ties go to palette order, so the first eight teams all differ. The create modal offers "Automatic" for this.
- **It can be changed** in the team's edit modal, over `PATCH /teams/{id}`, and with the MCP `update_team` tool. Unknown keys are refused.
- **The backend stores a key, not a colour.** How each key looks, in light and dark, lives in `frontend/src/utils/teamColors.ts`, typed by the API's `TeamColor` so `tsc` catches a palette change.
- **Team files carry it.** A file without a known key, including every file exported before this change, gets a fresh pick on import. The export version stays `1.1`: older importers ignore the extra key.

## Why

The home page tells teams apart by colour (`spec/teams.md` §7.0). A project card's team pill and that team's lane share one colour, so the Projects and Teams perspectives read as one map. That only works if the colour is stable, the same for everyone and distinct between teams.

## Considered options

**Hash the team id onto the palette.** This needs no column and no migration. With eight colours, though, three teams share a colour about a third of the time, and with five teams it is more likely than not. Nobody could fix a clash, because the id can't change.

**A free hex colour per team.** This is the most flexible, but every colour then needs a readable text colour, a soft tint and a dark-mode variant. Users would pick colours that fail contrast, and the pill, card and bar styles couldn't be fixed in advance.

## Consequences

- The migration (`a9b8c7d6e5f4`) back-fills existing teams in creation order. It adds the column with a plain `ADD COLUMN`, not Alembic batch mode. A batch rebuild would drop `uq_teams_name`: SQLite can't reflect that `lower(name)` expression index, so the table would lose case-insensitive name uniqueness.
- This is the first purely visual attribute on a domain entity. A future one should follow the same rule: store a key and let the frontend own the look.
- The palette appears in four places that must agree: the `TeamColor` literal in `backend/app/schemas/team.py`, the migration's back-fill list as of its date, `mcp_server/tools/teams.py`, and `teamColors.ts`. The MCP contract test and the frontend's palette test check the last two against the first.

> **Amended by ADR 0029:** the palette has twelve keys, `amber` and `lime` are now `ochre` and `olive`, and the colour also marks the cards a team owns. The decisions here stand; for the keys, how they look and the four places that must agree, read ADR 0029.
