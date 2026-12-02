# Dated versions are managed as a history, and every change is previewed

A member's working pattern is a list of dated versions (`spec/teams.md` §3.3). Until now the UI could only **add** one, through "Change from…". A version entered with the wrong date or the wrong values could only be fixed by adding another version on top. Doing that made the history longer and harder to read, and the mistake stayed in it. The REST API could already delete a version and change its date, but nothing in the UI or MCP used that.

The same shape is coming back. A team's project share (`share_pct` or `share_days`, the member scope, `share_remaining`; §6.3) is undated today and restates history whenever it is edited (ADR 0009, ADR 0012). It is meant to become dated the same way, with a "change from…" of its own. So this decision is written for *any* dated version, and the working pattern is its first user.

## The rules

These apply to every dated version, whatever it versions:

1. **A version stores only the date it starts.** It holds until the day before the next one starts. The latest holds indefinitely. There is no end date, so neither a gap nor an overlap can be expressed.
2. **One version per date.** Adding a version on a date that is already taken replaces that version, and the write must quote the replaced version's ETag (§4.2).
3. **Deleting a version gives its days to the one before it.** Nothing has to be rewritten to do that, because intervals are derived from start dates.
4. **The earliest version cannot be deleted.** It also covers every date before its own start, so no day is ever undefined. It can still be changed or moved to another date.
5. **A change may reach into the past.** Sprints in closed PIs are not recomputed. The UI warns about this and never blocks the change.
6. **Every change is previewed before it is made.** The preview shows the days the change touches and each sprint whose figure moves, before and after. It refuses exactly what the write would refuse, with the same error codes.
7. **A version that repeats the one before it is flagged, never merged.** It changes nothing, and it is usually what is left after a mistake was corrected. Deleting it is the user's decision.

Everything that holds an "all fields together" value is versioned as one unit. A pattern version carries its half-days, hours and focus together. A share version will carry every field of the assignment together.

## Considered options

**Undo the last change only.** Rejected. It cannot reach a wrong version that sits between two correct ones, and that is the case that comes up.

**Delete and change-date actions on the timeline dots.** Rejected. They are hard to discover, they leave no room to say what a delete would do, and they are awkward to use from the keyboard.

**A Versions drawer per member that holds every change.** Chosen. It shows the list, adds a version (the old "Change from…" moved in), changes a version's date, and deletes a version, each with its effect shown first. The drawer is non-modal and stays open, so **Show** can move the grid behind it while the user reads through the history.

**Merging identical neighbours automatically.** Rejected. The app never silently removes data the user entered. A hint is enough.

## Consequences

- **Backend.** `services/dated_versions.py` holds rules 1–4 and 7, plus `changed_span`, as pure functions over anything with an `effective_from`. `services/pattern_versions.py` applies a proposed change to a member's versions in memory. It then runs `build_report` twice, as stored and with `version_overrides`, so the preview shows the numbers the Capacity view will show and is not a second estimate of them. `POST …/members/{id}/working-days/preview` takes `{action: add | redate | delete, …}` and writes nothing. The version list carries `same_as_previous`.
- **Frontend.** `VersionsDrawer` (the list, the actions and the panel slot) and `ChangeEffect` (the before → after table and the warnings) are generic. `PatternVersionsDrawer` is the pattern-specific use of them. A share drawer is meant to be a second use, not a copy.
- **MCP.** `update_pattern_version`, `delete_pattern_version` and `preview_pattern_change` join `add_pattern_version`. Agents name a version by its `effective_from`, never by id. This reverses the part of §8.2.6 that withheld deleting a pattern version from agents. A version has nothing attached to it, like an absence, and an agent that can add a wrong version has to be able to take it back. The earliest version still cannot be deleted, so a member is never left without a pattern.
- **Previews are POSTs.** The change is a body, so the preview is a POST, and `MCPActivityMiddleware` logs it like any other POST, as it already does for `preview_bulk_absences`.
