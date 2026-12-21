# Items have an owning team, set by area path

A project can be served by several teams (ADR 0028). Each team's load in a sprint, its part of the plan and what it achieved can only be told apart if every feature, story and bug belongs to one team. The full design is in `plan-multi-team.md` (D1–D4).

## The rules

1. **The owner is stored on the item.** `features.team_id` and `pbis.team_id` are nullable. A swimlane has no owner.
2. **The effective owner is read, not stored.** It is the item's own team, else its feature's team, else the project's default team. A project no team serves has no owners at all. The API returns `team_id` and `team_name` as stored; the frontend resolves the rest (`utils/ownership.ts`), the backend in `services/ownership.py`.
3. **A project has one default team** (`team_projects.is_default`, a partial unique index). The first team assigned is the default. Naming another team moves it; it cannot be cleared while other teams serve the project.
4. **Area paths are rules on the assignment** (`team_project_area_paths`). A rule matches an item whose Area Path equals it or lies below it, compared by whole segments and without case. The longest match wins. One path belongs to one team per project (`409 AREA_PATH_TAKEN`). An assignment holds at most 50 paths.
5. **An item with an Area Path gets its owner from the rules only.** A form or an MCP call that sets another owner is refused (`409 OWNER_FROM_AREA_PATH`). An item without one is owned by hand, with `team_id`, by any team that serves the project (`422 TEAM_NOT_ON_PROJECT`).
6. **The rules are applied by three acts**: a CSV import, a change to a team's area paths, and a snapshot restore. Each one sets `team_id` on every item with an Area Path: to the matching team, or to none when no rule matches. Items owned by hand are left alone.
7. **Every such change is previewed.** `POST /teams/{t}/projects/{p}/ownership/preview` counts the items that would change owner for a change of paths, of the default team, or an unassignment. The CSV review shows the same per team, and lists each Area Path no rule covers.
8. **Ownership has no history.** When an item changes owner, its past sprints move with it.
9. **A team that leaves takes nothing with it.** Unassigning removes its rules and clears `team_id` on the items it owned; they fall back to their feature's team or the default. If it was the default, the oldest remaining assignment becomes it.

## Considered options

**Ownership on the swimlane.** Rejected. Swimlanes group features on the board for display, and one feature can hold stories of two teams.

**A tag or a custom CSV column.** Deferred. Area Path is already imported and already reflects team structure in Azure DevOps. Other sources can become further rule kinds later.

**Let a form override the rule.** Rejected. The next import would either revert it silently or have to remember the override. One source per item keeps the import and the form from disagreeing.

**Store the effective owner.** Rejected. It would need rewriting on every change of a feature's team or of the default team, and could go stale.

## Consequences

- A project with one team reads exactly as before: every item belongs to that team, and no owner field is drawn.
- `effort`, plan and achievement figures can be split by team; the parts and the unowned rest add up to the project's.
- A snapshot stores `team_id`. A restore keeps it only for teams that still serve the project, and says how many owners it dropped.
- MCP item tools take `team_id`; `list_project_teams` lists what it may be.
