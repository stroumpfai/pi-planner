# A project chooses its cadence, and the sprint rows are the truth

Every PI used to have exactly five sprints (`SPRINT_COUNT = 5`, `le=4` on every sprint index), and the app called every increment a "PI". That fits SAFe teams. A team planning by quarter (6–7 two-week sprints) or by semester (13) could not model its plan. The full design is in `plan-sprint-cadence.md`.

## The rules

1. **The sprint rows are the truth.** An increment has as many sprints as it has `sprints` rows, indexed `0 … n-1` without gaps. There is no `pi.sprint_count` column, because it could only disagree with the rows. `PIResponse.sprint_count` is read from them.
2. **A project's cadence is a default for new increments.** A project has three cadence settings:
   - `sprints_per_increment`, from 1 to 26 (default 5), read once when an increment is created. `PICreate.sprint_count` overrides it.
   - `sprint_length_weeks`, from 1 to 6, or none. It fills in sprint dates from the start date, at creation or on request in Edit PI. It never moves dates that already exist.
   - The increment's name (rule 6).

   Changing a setting never changes an existing increment.
3. **An index is checked against the data, not a constant.** `require_sprint_index` answers `422 SPRINT_NOT_IN_PI` with the increment's real count. Schemas keep only `ge=0`.
4. **Sprints are appended, and only the last one is removed.** These rules keep the indices contiguous:
   - `POST /pis/{id}/sprints` adds a sprint after the last one, on a draft or a running increment, up to 26 (`SPRINT_LIMIT`).
   - `DELETE /pis/{id}/sprints/last` removes the last sprint. It works on a draft only (`PI_NOT_DRAFT`) and never removes the only sprint (`ONLY_SPRINT`).
   - The removal is previewed by `GET …/sprints/last/removal-preview`, which names every group that becomes unscheduled.
   - Inserting or reordering sprints is out of scope, because CSV iteration paths and the meeting calendar's labels depend on the indices.
5. **A group past the last sprint is unscheduled, and the user is told.** This applies to moving or carrying a feature, removing a sprint, restoring a snapshot and importing a project. Such a group gets `sprint_index = null`, stays in its swimlane, and is named in the response.
   - A snapshot or project file whose sprints are not `0 … n-1` (between 1 and 26 of them) is refused with `422 INVALID_SPRINTS`.
   - MCP placements refuse an index past the last sprint instead of unscheduling the group.
6. **The increment's name is display only.**
   - `increment_term` and `increment_term_plural` are set together or not at all. Null reads "PI" / "PIs".
   - The web UI, error messages, reports, the dashboard and the forecast PNG use the term.
   - Routes (`/pis`), ids, error codes (`ACTIVE_PI_EXISTS`), MCP tool names, CSV columns, the export format and the product name keep saying PI.
   - Views that span projects (the team's) say "increment".
   - An ESLint rule flags a new hard-coded "PI" in components and pages.
7. **MCP can add a sprint but not remove one.** A sprint holds placed groups, so under ADR 0021 it is a container. `add_sprint` exists; removal is a human act in Edit PI. `test_contract.py` pins this.

## Considered options

**A `sprint_count` column on the increment.** Rejected. It would have to be kept in step with the rows, and every reader would have to choose which of the two to trust.

**Changing a project's setting resizes its increments.** Rejected. It would silently unschedule groups across every increment, including running ones. The setting applies to new increments; resizing is done one increment at a time, with a preview.

**Removing a sprint from a running increment.** Rejected. Its sprints are being worked and may already have a saved plan. A user who must shorten it moves it back to Draft first, a transition that is already confirmed.

**Rename the domain from PI to "increment" everywhere, API included.** Rejected. It would break MCP clients, CSV files and exports, for a word only the screen needs. Storing both forms of the term avoids pluralising in code, which would break on "PI".

## Consequences

- Existing projects read 5 sprints, no sprint length and "PI", exactly as before. No data was migrated.
- Sprint alignment between projects had to stop pairing sprints by index (ADR 0025).
- The board, forecast, capacity and achievement views were already sized from the sprint rows. The exports render up to 26 sprints, but a 26-sprint PNG is 8,604 px wide; a narrower layout is left open.
- Generated sprint dates end the day before the next sprint starts (a Sunday for a Monday start). A sibling project that ends its sprints on Fridays fails the alignment check until the dates are typed by hand.
