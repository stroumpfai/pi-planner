# A project has several teams, and Available is per team

A team could serve several projects, but a project had at most one team (`uq_team_projects_project`). Real projects have several teams working at the same time. The full design is in `plan-multi-team.md` (D5–D11); who owns which item is ADR 0027.

## The rules

1. **A team serves a project once; a project has up to 12 teams.** The unique key is `(team_id, project_id)`. A second assignment of the same team is `409 TEAM_ALREADY_ASSIGNED`; a thirteenth team is `409 TOO_MANY_TEAMS`. A handover is two assignments: end the first team's period, assign the next.
2. **Available is stored per team and sprint** (`sprint_team_available`: sprint, assignment, value, `pushed_at`). Rows are sparse; a missing row is 0.
3. **`sprints.available` is the stored sum** of the teams' rows, rewritten with every row write (`services/sprint_available.py`). On a project no team serves it is typed as before. Readers that only need the total keep reading the column.
4. **Each team produces its own number its own way.** A `manual` team's value is typed: `PUT /sprints/{id}/team-available/{team_id}`. A `factor` team's value is pushed, and is read-only (`409 AVAILABLE_IS_DERIVED`). With several teams, `PATCH /sprints/{id}` refuses `available` (`409 AVAILABLE_IS_PER_TEAM`); with one team it writes that team's row.
5. **A push writes one team's rows.** Preview and apply take `team_id`; they need it when several teams serve the project (`422 TEAM_REQUIRED`). Staleness is one status per team and project.
6. **Outside its period a team gives 0.** A push proposes 0 for a sprint the team does not serve. A period change zeroes the rows a `factor` team leaves in sprints that have not ended; a `manual` team's typed values and sprints that are over stay as they are. An unassignment removes the team's rows and takes them out of the totals, except in a closed PI, which keeps the totals it was closed with. When the last team leaves, the sprints keep their totals as typed values.
7. **A sprint reports each team's load.** `SprintResponse.team_available` lists, per team, its Available and the effort of the items it owns in the sprint; `unowned_load` is the effort no team owns. The board header draws one line per team under the sprint's bar.
8. **Figures are by owner.** Achievement, the PI forecast and the saved plan carry each team's own part (`plan`, `achieved` per team, `unowned_plan`). The forecast modal shows all teams or one.
9. **Alignment is checked per team.** Each team's own periods decide which of its projects must have matching sprint dates (ADR 0025). Two teams on one project do not constrain each other's other projects.

## Considered options

**Keep one Available per sprint and split it by share.** Rejected. Teams differ in size, absences and conversion factor; a split by share would be a number nobody produced.

**Compute the sprint total on read.** Rejected. Every reader of `sprints.available` (PI totals, exports, snapshots, the capacity bar) would need the join. Storing the sum keeps them unchanged, and one function writes both.

**Per-team swimlanes or boards.** Rejected. The board stays one plan; teams appear as figures on it.

## Consequences

- The migration gives each existing sprint one row for the project's team, and moves `sprints.available_pushed_at` onto it. `SprintResponse.available_pushed_at` is the latest push of any team.
- A period change or an unassignment now writes project sprints from a team write, without the project's edit lock. It broadcasts `sprint:available:pushed` and `ownership:updated` on the project channel.
- A snapshot stores each sprint's rows. A restore keeps them for teams that still serve the project; an older snapshot's totals go to the default team.
- The PI team report and the forecast PNG still show one team (the default one). They are left for a later change.
- MCP: `assign_project` and `update_assignment` take `area_paths` and `is_default`; `update_sprint` and `set_sprint_capacities` take `team_id`; `push_team_capacity` writes its own team only. There is still no unassign tool (ADR 0021).
