# Cards show their owning team, and the PI board has filters

Several teams work on one project (ADR 0027, 0028), but the board did not show who owns what. Cards were coloured by a hash of the feature's lineage, which says nothing about teams, and there was no way to look at one team's work. The multi-team design had decided "no card marker, no team filter"; this reverses that decision. It also amends ADR 0016: the palette grows from eight keys to twelve.

## The rules

1. **Twelve colours, one per team a project can take.** `green`, `orange`, `wine` and `slate` are appended to the eight keys, so `least_used_color` still hands out the old eight first and no team changes colour.
2. **The colours are theme tokens with a light and a dark value** (`--team-<key>`, `-soft`, `-ink`, `-on` in `styles/global.css`). Each has 3:1 against the card surfaces, and every pair stays apart (CIEDE2000 ≥ 10) under simulated protanopia, deuteranopia and tritanopia. A value changes only with the same checks.
3. **A key names its colour.** To pass those checks, two colours stopped looking like their key, so the keys were renamed: `amber`, now a brown-gold, is `ochre`, and `lime` is `olive`. Their places in the palette did not move. A migration (`d4e5f6a7b9c1`) rewrites the stored keys. The API and MCP take the new keys only. A team file exported before the rename still imports in its colour: `LEGACY_TEAM_COLORS` (`services/team_colors.py`) maps the old keys, and is the only place they live on. `pink` is a dustier pink and keeps its key.
4. **A card's strip is its owning team.** A feature's strip is the feature's owner; a story's is its effective owner (ADR 0027). This holds for the board, the backlog column and the Backlog page's rows. A named group's strip is its feature's team, and a dot marks each story in it that another team owns. Feature-name chips on group cards are neutral.
5. **No team is a dashed grey strip**, never a palette colour. A project no team serves shows it on every card.
6. **Colour is never the only cue.** The team's name is in the card's tooltip and in its accessible description ("Team: Borealis", "No team"), and beside each colour in the filter menu.
7. **The lineage colour is gone.** Colour on a card means the owning team and nothing else. A continuation keeps its "also in" line.
8. **One place turns a team into a card colour**: `ownerMark` (`utils/ownership.ts`), fed by `useOwnerTeam` / `useOwnerLookup`. No card computes a colour.
9. **The PI board has a filter with seven groups**: Team, State (the categories, plus No state), Committed, Type, At risk, Placement, Carried over. Inside a group the values are ORed; the groups are ANDed.
10. **Type, Committed and At risk test stories only; Placement and Carried over test features only.** A story is also tested on its feature's Placement and Carried over. With a story-only group active, a feature needs at least one matching story. A row is lit when the feature or one of its stories matches.
11. **The filter dims and never hides.** Cards that do not match fade, in the lanes and in the backlog column, and stay usable. Find and filter combine: a card is lit only if it passes both. Sprint headers, capacity bars and the per-team lines keep counting everything.
12. **The selection is kept per PI in the browser** (`localStorage`), not in the URL and not on the server. A team that no longer serves the project drops out of it.
13. **Two teams of one project may share a colour.** Assign project and Edit Team say so and name the teams; nothing is refused.

## Considered options

**An initials tag on every card.** Rejected for now. It costs width on cards that are already narrow; the tooltip, the description and the filter carry the name. It is the fallback if the twelve colours prove too close for someone.

**Keep `amber` and `lime` as keys.** First chosen, to avoid a migration, then reversed. The picker's tooltip and the MCP schema said Amber for a brown and Lime for an olive, and a key that misnames its colour is one more thing to explain. The rename cost one data migration and a two-entry map for old team files.

**Accept the old keys in the API and MCP too.** Rejected. Two names for one colour would stay in the contract for good. A caller that sends an old key gets the usual refusal, which lists the palette.

**Hide the cards that do not match.** Rejected. A board with holes misreads as an empty sprint, and hidden cards cannot be drop targets. The find already dims, so the two behave alike.

**The filter in the URL (ADR 0014).** Rejected. The URL says where the user is, and a link sent to a colleague should open the whole board. A filter is a way of looking, like the column widths.

**Refuse a colour another team of the project has.** Rejected. A colour is one per team, app-wide (ADR 0016), and a team can serve several projects; a refusal would make one project's choice block another's. A colour per assignment would give one team two colours on the home page.

## Consequences

- The palette appears in four places that must agree: the `TeamColor` literal in `backend/app/schemas/team.py`, `mcp_server/tools/teams.py`, `teamColors.ts` and the tokens in `global.css`. The MCP contract test checks the second against the first; the frontend's palette test checks the last two against the API contract. The migration of ADR 0016 keeps its list of eight, as of its date.
- A project with one team, or none, loses the per-feature colours it had: all its cards carry one strip.
- At risk is read against the viewer's own date: a story in a sprint that ended before today and whose State is not in the Done category. A story in no dated sprint — not placed, or in a group with none — takes the end of the PI's last sprint as its deadline, so on a PI that is over At risk equals the stories not done. A PI with a sprint that has no end date has no known end.
- The collision note is computed in the browser from the teams list (`utils/teamColorCollisions.ts`). Create Team has none: a new team serves no project yet. The API and MCP say nothing about collisions.
- No endpoint or field was added. The backend changes are the palette literal, the migration that renames two stored keys, and the map for old team files. `teams.color` is the only place a team colour is stored: snapshots, project exports and the activity log hold none. PNG export and reports do not use team colours.
- An MCP client or script that still sends `amber` or `lime` is refused until it says `ochre` or `olive`.
