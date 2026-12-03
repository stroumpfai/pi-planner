# A team's assignment has a period and dated allocations

A team serves projects that change over time. A project's scope grows or shrinks, one project ends, the next one starts. Until now an assignment's allocation (`share_pct` or `share_days`, the member scope, each member's own share, `share_remaining`; `spec/teams.md` §6.3) had no date. Editing it rewrote history: every past sprint was recomputed at the new share. A project that ended could only be unassigned, and that also deleted the record that it had ever been served. The team's sprint calendar came from its **anchor**, the first project assigned. When the anchor ended, every later column still followed the sprints of a project nobody served any more.

ADR 0019 set the rules for dated versions, with working patterns as the first user. This ADR applies those rules to the allocation and adds a period around it.

## The model

- **An assignment has a period**: `team_projects.active_from` and `active_to`, inclusive, each optional. An empty start means "since ever" and an empty end means "open". Outside the period the project gets nothing from the team.
- **The allocation is a list of dated versions** (`team_project_allocations`, and `team_project_allocation_members` for the scope and per-member shares). The ADR 0019 rules apply unchanged. A version stores its start date only. There is one version per date. A delete hands the version's days to the one before it. The earliest version cannot be deleted. Every change is previewed. A repeated version is flagged and never merged.
- **Only the allocation is dated.** The Available source and `units_per_pd` stay on the assignment and are not dated. They describe how the project counts its effort, not how much of the team it gets.
- **The earliest version is stored at `2000-01-01` (`SINCE_EVER`) when the period has no start.** If it were stored at the date it was created, an earlier-dated version added later would become the new earliest, and the history would invert. The UI shows this date as "since ever". When the period has a start, the earliest version sits on that start.
- **Versions live inside the period.** A version starting outside the period is refused with `ALLOCATION_OUTSIDE_PERIOD`. A new end drops every version that starts after it. A new start moves the version in force on that day onto it and drops the ones before. Both are named in the preview first, and the dialog warns about them.
- **A pause is a 0% version.** `share_pct` now ranges over 0–100.
- **At most one remaining project on any date.** The check is made date by date, so the remainder can pass from a project that ends to the next one.

## Counting

- **A sprint is cut at every change date** inside it: version starts, period starts, and the day after a period ends. Each piece is counted with the allocation in force on it, and the pieces are summed. The remaining project takes what the other allocations in force on that piece leave.
- **After the end, the push leaves the project's sprints alone.** A sprint that straddles the end counts only the days served and is marked `part`. A sprint wholly outside the period is `none`: it is not fed, and its Available stays as last pushed.
- **The team calendar is made of the sprints of the projects served on each date.** There is no anchor any more. The candidates are the dated sprints that overlap their project's period. A sprint that overlaps a column already taken from a *different* project is skipped. Priority goes by `active_from` (projects with no start first), then by creation. Undated sprints come only from the first project still served today.
- **Alignment (§6.8) only compares PI windows that fall inside both projects' periods.** Two projects that follow each other may have different sprint rhythms.
- **When no project is served, nothing is counted**, and the Capacity view names the span ("No project assigned …").

## Considered options

**Version the whole assignment, conversion included.** Rejected. A change of factor is a correction to how a project counts its points, not a change in how much of the team it gets. Dating it would make every factor fix a history entry.

**A separate "ended" flag instead of a period.** Rejected. A flag cannot say when the project ended or when the next one started, and both dates are needed to cut a sprint.

**Keep an anchor, and move it when the anchor project ends.** Rejected. A team that hands over from one project to the next would see its calendar jump at an arbitrary moment. Choosing columns from whatever is served on each date follows the handover where it happens.

**Clear Available after the end.** Rejected, for the same reason as unassigning (§6.1). Available is always a value someone wrote. Ending a project must not silently deflate its plans.

**Hand a project over to another team.** Not decided yet. A project is still served by at most one team, whatever the dates.

## Consequences

- **Backend.** `services/allocation_timeline.py` is pure: segments, the allocation in force per day, `project_window` per sprint, the remaining-capacity clash. `services/allocation_changes.py` plans every change (add, edit, delete, period, end-and-continue) in memory. The preview and the write use the same plan, so they refuse the same things with the same codes. `services/team_calendar.py` builds the calendar, and `services/allocation_preview.py` runs the capacity report before and after a plan, over every served project.
- **API.** `PUT …/projects/{id}/period`, `POST …/projects/{id}/end-and-continue`, `GET`/`POST …/allocations`, `PATCH`/`DELETE …/allocations/{vid}`, and `POST …/allocations/preview`. `PATCH …/projects/{id}` takes `as_of` and corrects the version in force on that date. The list and `GET /teams/{id}` take `as_of`, and the team reports `upcoming_overloads`. `anchor_project_id` and `is_anchor` are gone. The capacity report carries `has_projects`, `unserved` spans, and per-sprint `coverage` and `allocation_counts`.
- **Remove still deletes.** Remove deletes the assignment with its whole history, with no undo. It is meant for an assignment entered by mistake. To stop serving a project, change its period.
- **Frontend.** The Projects tab reads everything as of a date. Each row has a Versions drawer (`AllocationVersionsDrawer`, the second user of `VersionsDrawer` and `ChangeEffect`), and Change period… and End and continue… dialogs. An overload that a later version brings is warned about ahead of time, with a link to that date.
- **MCP.** `add_allocation_version`, `update_allocation_version`, `delete_allocation_version`, `change_assignment_period`, `end_and_continue` and `preview_allocation_change` are added. Versions are named by `effective_from`, as in ADR 0019. Removing an assignment stays a human act.
- **Migration.** Each existing assignment becomes one version at `SINCE_EVER` with an open period. Every figure stays as it was.
