# The PI plan is saved when the PI starts

The PI forecast modal sets a PI's plan against the team's forecast and against what was done (spec/pi-plan-baseline.md). Comparing plan with execution needs the plan as it was agreed, but the board keeps changing after that: stories move, a re-plan happens mid-PI. The forecast keeps changing too. ADR 0023 keeps the forecast computed on read and stores nothing. This ADR stores one thing, the plan, and the forecast it was made against.

## The rules

1. **Starting a PI saves its plan.** The change from `draft` to `in_progress` writes the PI's baseline in the same transaction. Renaming or closing a PI saves nothing.
2. **Save plan again replaces it.** An editor holding the edit lock can save a running PI's plan again. A draft cannot be saved (it is saved when it starts), nor a closed PI.
3. **Latest wins, no history.** One baseline per PI, updated in place. Its date, author and trigger (`pi_started` | `resaved`) are shown, which is what makes a mid-PI re-plan visible.
4. **What is saved.** Per sprint, the planned effort, for the project as a whole. Per serving team, the share, available PD and forecast, with the team's name. Figures are unrounded, and null where nothing is known, never 0. An empty board saves an empty plan.
5. **Per item, through a project snapshot.** Each save takes a project snapshot, and the baseline points at it. Snapshots already hold every item by its stable `system_id` with its sprint, effort and committed flag. A re-save deletes the snapshot it replaces. While a baseline points at a snapshot, the snapshot cannot be deleted (409 `SNAPSHOT_HOLDS_PI_PLAN`); it goes with its PI.
6. **Everything else stays live.** The Forecast and Done blocks are computed on read, as ADR 0023 says. The modal shows the live forecast's change against the saved one.

## Considered options

**Freeze the forecast instead of saving the plan.** Rejected for the reasons in ADR 0023: a late import or a fixed State would leave it wrong. Here the saved forecast is a record of what the plan was made against, shown beside the live one, never used in its place.

**Keep a history of saves.** Rejected. Nobody asked to compare two plans, only plan against execution, and the date of the latest save says a re-plan happened.

**A table of planned items instead of a snapshot.** Deferred. A snapshot holds the whole project, which is acceptable for one per PI and needs no new schema. If snapshots grow too large, a `pi_plan_baseline_items` table with only the PI's items is the fallback.

**A `team_id` column on the baseline.** Rejected. The teams live in the JSON with their names, so a second team serving the project (spec/pi-plan-baseline.md §8) needs no migration, and a saved plan still reads after its team is renamed or deleted.

## Consequences

- Deleting a PI deletes its baseline and that baseline's snapshot. Deleting a project deletes its baselines before its snapshots. Restoring a snapshot keeps the baselines of the PIs it brings back; a dropped baseline leaves its snapshot as an ordinary one.
- Every PI start adds a snapshot named `<PI> plan · <date>` to the project's list.
- PIs already in progress when this shipped have no baseline until someone saves one.
- The project export does not carry baselines: an imported project starts without saved plans.
