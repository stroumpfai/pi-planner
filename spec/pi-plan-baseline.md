# PI Forecast Modal and the Saved PI Plan

> Status: **implemented** (10 Dec 2026; drafted 9 Dec). Use cases and decisions agreed in review, open questions settled
> (§7). Part 1 states the logic; Part 2 is the implementation plan. The per-item comparison (§6)
> and several teams per project (§8) are later steps, prepared here so the first one stores what
> they will need.
> Builds on [`achievement-forecast.md`](achievement-forecast.md) (the live forecast) and
> [`team-achievement.md`](team-achievement.md) (Achieved, `completed_on`).
> Design: artboard **B1a** of the design canvas <https://claude.ai/artifact/APonSWpXE39jAd9g1GjnVs>.

---

# Part 1 — Logic

## 1. Use cases

1. **During PI planning**, the Scrum Master and the PO need a quick overview of the forecast
   against the plan, sprint by sprint and for the whole PI.
2. **When the PI plan is accepted**, the planned effort is saved, so plan against execution can be
   compared later. The PI's change from `draft` to `in_progress` saves it.
3. **During the PI**, the Done block fills sprint after sprint from the CSV import.

## 2. The modal

Opened from the PI view for the selected PI, through *PI forecast…* in the header's **Toolbox**
menu (§2.3). It shows only that PI's project, and the team
serving it. Today a project is served by at most one team (`team_projects.project_id` is unique);
§8 says what changes when several teams can serve it. Columns are the PI's sprints plus a
**PI** column that sums each row.

### 2.1 Chart

One bar per sprint, with the **live forecast** as a solid line:

| Sprint | Bar |
|--------|-----|
| Not started or running | **Planned** effort, one bar. Orange when above the live forecast. |
| Closed | **Achieved** effort, stacked: committed and uncommitted. |

Where the live forecast differs from the saved one, the saved forecast is a dotted line.

### 2.2 Table

| Block | Rows | Source |
|-------|------|--------|
| **Forecast** (live) | Share of team [%], Available [PD], Forecast [SP] | Computed on read, as the Achievement view. Next to each figure, its change since the plan was saved (e.g. `39 −3`). |
| **PI Planning** (saved) | Share of team [%], Available [PD], Forecast [SP], **Plan [SP]**, Load [%] | While the PI is a draft: live. After the save: the saved figures. Load = Plan ÷ saved Forecast. |
| **Done** (live) | **Achieved [SP]**, ↳ Committed [SP], ↳ Uncommitted [SP] | Items in a done State, attributed by `completed_on` (achievement §4.5). Shown for closed sprints only; "—" before. |

- Each block header says what it shows: *Live · change since PI start*, *Saved 27 Nov · PI
  started*, *Live · last CSV import 8 Dec, 14:32*.
- Null is never zero: a sprint with no plan or not yet closed shows "—".
- The PI column of Done counts closed sprints only.
- Committed/uncommitted exists only in Done. The plan is a single total: what we planned to
  deliver against what we delivered.

### 2.3 Entry point: the Toolbox menu

The PI view header's **Export** dropdown becomes **Toolbox** (canvas artboard *PI view header*,
option 5). It holds every function of the PI view, grouped by topic:

| Group | Items |
|-------|-------|
| **Planning** | *PI forecast…* (opens the modal) |
| **Export** | *CSV file*, *PNG image…*, *Reports…* (unchanged) |

The modal's chart and table also export as an image: the *Forecast* layout of *PNG image…*, opened
from the modal's *Export PNG…* button too ([`png-export.md`](png-export.md)).

- No new button: the header keeps its size, and the *PI capacity* bar is unchanged.
- *+ Event* and *+ Swimlane* stay in the header, as the editor's main actions.
- Every role sees the menu and opens the modal; only *Save plan again* inside it needs edit mode.
- A future PI function gets a group or an item here, not a new header button.
- While a CSV export runs, its item reads *Exporting…* and is disabled; the trigger keeps its
  label.

## 3. Saving the plan

### 3.1 When

| Event | Effect |
|-------|--------|
| PI `draft` → `in_progress` | Save. |
| **Save plan again** (button in the PI Planning block, editor, edit lock held) | Save, replacing the previous one. |
| PI `in_progress` → `draft` | Nothing is deleted; the modal shows live values until the next save. |

Only the latest save counts. Its date and author are shown, which is what makes a mid-PI
re-plan visible. There is no history of earlier saves.

### 3.2 What

Per PI, one saved plan:

- **Per team and sprint**: share of team, available PD and forecast (the live Forecast block's
  values at that moment). Today the list holds one team.
- **Per sprint**: the planned effort (Σ `effort` of stories and bugs placed in the sprint), for
  the project as a whole.
- **Per item** (§6): every story and bug placed in the PI, with its sprint, effort, committed flag
  and feature.
- `saved_at`, `saved_by`, `trigger` (`pi_started` | `resaved`).

An empty board saves an empty plan: Plan shows "—", not 0. A team with no allocation in a sprint
saves no forecast for it. A PI that was never saved shows "—" in the PI Planning block once it is
closed; while it is a draft or in progress it shows live values.

## 4. Last CSV import

Nothing recorded it: the import only broadcast `import:completed`. `projects.last_csv_import_at`
(UTC) is set by every import that is applied, whether it changed anything or not: an import that
changed nothing still confirms the Done figures are current. A review (dry run) or a refused
import does not set it. The modal's data returns it.

## 5. Data model (proposal)

```
pi_plan_baselines
  system_id      TEXT PK
  pi_id          TEXT FK pis.system_id ON DELETE CASCADE, UNIQUE   -- one per PI, latest wins
  saved_at       DATETIME (UTC)
  saved_by       TEXT
  trigger        TEXT  -- pi_started | resaved
  plan           JSON  -- [{sprint_id, effort}]                       project level
  teams          JSON  -- [{team_id, team_name,                       one entry today (§8)
                 --         sprints: [{sprint_id, share_pct, available_pd, forecast}]}]
  snapshot_id    TEXT FK project_snapshots.system_id ON DELETE RESTRICT  -- §6
```

- No `team_id` column: the teams live in the JSON, so a second team needs no migration. The
  team's name is stored with it, so the saved plan still reads after the team is renamed or
  deleted.
- Values the forecast cannot compute are stored as `null`, never 0 (achievement §5.5).

A save is an upsert on `pi_id`. Figures are stored as computed, unrounded; the modal rounds like
the Achievement view (half-up; PD 1 decimal, SP whole).

## 6. Per item: planned vs done (later step, prepared now)

**Goal.** For each item: was it planned in this PI, in which sprint, and was it done, when, and in
which sprint? From that: planned and done, planned and not done, done but unplanned, moved to
another sprint.

**Proposal: reuse project snapshots.** A save also takes a project snapshot, named
`PI 09 plan · 27 Nov 2026`, and the baseline points at it. Snapshots already store every PBI by its
stable `system_id` with its group (hence sprint), effort, `committed`, State and `completed_on`, and
`snapshot_diff` already walks two project states by `system_id`. The later comparison reads the
baseline's snapshot, keeps the items placed in the PI, and joins them by `system_id` with the live
items in a done State.

What has to change for snapshots to serve this:

1. **A baseline snapshot cannot be deleted** while a baseline points at it (409 naming the PI).
   The snapshots list labels it *PI plan*. "Save plan again" replaces the snapshot and deletes
   the old one.
2. **Restoring a snapshot** recreates the PIs under their same `system_id`s, so baselines must be
   kept across a restore, not cascaded away. To verify when that step is built.
3. **Size.** A snapshot holds the whole project. That is acceptable for one per PI. If it grows
   too large, the fallback is a `pi_plan_baseline_items` table with only the PI's items.

The first step stores the snapshot and does not yet show the per-item comparison.

## 7. Settled questions

1. **Save plan again** is an explicit button in the PI Planning block, besides the draft →
   in progress save (§3.1).
2. A PI closed without a saved plan shows "—" in the PI Planning block, not its live plan.
3. `last_csv_import_at` is one date per project (§4).

## 8. Several teams per project (later, prepared now)

> **Done since** (ADR 0027, ADR 0028). The owner is an explicit team on each item, set from
> its Area Path by the teams' rules. The modal has a Show choice (All teams, or one team);
> each team carries its own `plan` and `achieved`, and a saved plan stores each team's part.
> A plan saved before items had owners holds no part per team, which reads "—". The PI team
> report still shows one team. The rest of this section is kept as the record of what was
> prepared.

Out of scope for this feature. It needs its own decision first: **which team owns each story and
bug**. Without that, every team serving a project would count the whole project's effort and
achieved, and velocity, forecast and plan would be counted twice. The likely owner is the item's
`area_path`, which the CSV import already stores (Azure DevOps teams own area paths). The
alternatives are a swimlane per team, a feature per team, or an explicit team on each item.
That decision needs an ADR and a change to `teams.md` (§12, deferred there).

What then has to change, beyond lifting the unique index and the `PROJECT_ALREADY_ASSIGNED`
refusal in `routes/team_projects.py`:

| Area | Change |
|------|--------|
| Achievement and forecast | Count only the team's own items in its project block. |
| Capacity push (`team_push.py`) | Sum the teams' PD into `sprint.available` (ADR 0009). |
| PI team report (`team_report.py`) | One section per team. |
| PI holiday chips (`pi_holidays.py`) | Every serving team's holidays, or a team filter. |
| Sprint alignment (`sprint_alignment.py`) | Rethink "projects served by one team share sprint dates". |
| Achievement events (`team_events.py`) | Notify every serving team. |
| This modal | One Forecast block per team plus a project total; Plan and Achieved split per team. |

What this feature does now so that change needs no data migration:

1. The saved plan stores the forecast **per team** (§5 `teams`), with one entry today.
2. Plan stays at the project level (§5 `plan`), and the per-item snapshot covers the whole
   project (§6). Once items have an owner, both can be split per team from what is stored.
3. The API returns `teams` as a list (Part 2, step 3), and the modal renders the list, even
   though it holds one team today.

---

# Part 2 — Implementation plan

Five steps. Every step ends with `scripts/check.sh` green and the app shippable. Steps 1–3 are
backend and land in order; step 4 needs step 3; step 5 can run alongside step 4.

## Step 1 — Storage

- One Alembic migration:
  - creates `pi_plan_baselines` (§5), with a unique index on `pi_id`;
  - adds `projects.last_csv_import_at`, `DateTime(timezone=True)`, nullable.
- Model `backend/app/models/pi_plan_baseline.py`, `PIPlanBaseline`, registered in
  `models/__init__.py`; relationship `PI.plan_baseline` (one-to-one, `uselist=False`).
- Deletions remove the baseline by hand before the rows it points at, with the foreign keys as
  backstop (ADR 0022):
  - `DELETE /pis/{id}`: delete the baseline, then its snapshot.
  - Project delete (`routes/projects.py`): delete the project's baselines before the project, or
    the `RESTRICT` on `snapshot_id` blocks the snapshots' cascade.
  - Snapshot restore (`routes/project_snapshots.py`): restore deletes and recreates the PIs under
    their own `system_id`s. Read the project's baselines before the delete and insert them again
    afterwards for every PI the snapshot brings back. The others are dropped; their snapshot stays
    as an ordinary snapshot, since a restore must not delete snapshots from the list.
- `services/csv_import.py`: set `project.last_csv_import_at = datetime.now(timezone.utc)` in the
  import's transaction, on every applied import (§4). A dry run (review) does not set it.

Tests (integration): the cascade and by-hand deletes on PI delete, project delete and restore; an
import setting the date, a review leaving it alone.

Status: **done** (10 Dec 2026).
- Migration `c3e5a7b9d1f2`, model `models/pi_plan_baseline.py`; `PI.plan_baseline` leaves the
  delete to the database (`passive_deletes`).
- `services/pi_plan.py` holds the delete, lift and restore helpers the three routes call; the
  test reset deletes baselines before PIs.
- Two deviations from the first draft, now in §4 and above: the import date is set on every
  applied import, not only one that changed rows; a restore keeps the snapshot of a baseline it
  drops.
- The snapshot `DELETE` route has no 409 yet (step 3). Until then a baseline's snapshot is
  protected only by the database's RESTRICT, which no baseline can reach before step 3 saves one.
- Tests: `tests/integration/test_pi_plan_baseline_storage.py` and one migration test.

## Step 2 — The figures (backend)

Pure maths, `backend/app/services/achievement.py`:
- `CompletedItem` gains `committed: bool` (stories only, as the placed split; a bug is never
  committed). `_done_items` selects `PBI.committed`.
- `achieved_split_per_column(columns, items)` returns `achieved_committed` and
  `achieved_uncommitted` per column. It uses the same date attribution as `achievement_per_column`
  (inclusive, earliest start wins, over the full calendar), so the two always sum to Achieved.

The PI view of it, new `backend/app/services/pi_forecast.py`:
- `build_pi_forecast(db, pi) -> PIForecast`:
  - finds the team serving `pi.project_id` (none → the forecast blocks read null);
  - calls `build_achievement_report(db, team, window_from=pi.start_date, window_to=pi.end_date)`
    and keeps the PI's project row. The report already computes over the full calendar, so the
    window does not change a figure;
  - maps each PI sprint to its column by `sprint_id`, or by dates when the column comes from
    another project (sprints of one team's projects share dates, teams.md §6.8);
  - per sprint: share (`shares_shown`), Available = `pd_given`, Forecast = `predicted_velocity`,
    Plan = `effort`, Achieved with its split; a status `closed` (end date before `utc_today()`),
    `running` or `future`;
  - Achieved and its split are null for a sprint that is not closed (§2.2).
- `save_pi_plan(db, pi, user, trigger) -> PIPlanBaseline`:
  - builds the forecast and writes `plan` and `teams` (unrounded);
  - takes a project snapshot named `"{pi.name} plan · {date}"` and points `snapshot_id` at it;
  - upserts on `pi_id`; on a re-save, deletes the snapshot it replaces;
  - does not commit: the caller's transaction holds the state change and the save together.
- Snapshot creation moves out of `routes/project_snapshots.py` into `services/snapshot.py`
  (`take_snapshot(db, project, name, created_by)`), shared by the route and the save.

Tests:
- unit: the achieved split with a committed bug, an unflagged story, an undated item, an item
  on a sprint's first and last day;
- integration: the forecast of a PI whose sprints come from a sibling project's columns; a PI
  with no team; an empty board saving an empty plan (`effort` null, not 0); a re-save replacing
  the baseline and deleting the old snapshot.

Status: **done** (10 Dec 2026).
- `achievement.py`: `CompletedItem.committed`, `AchievedSplit`, `achieved_split_per_column`
  (attributes each part with `achievement_per_column`, so the parts sum to Achieved).
  `achievement_report.py` selects the flag (stories only) and adds `project_achieved_split`.
- `services/pi_forecast.py`: `build_pi_forecast`, `save_pi_plan`, `sprint_status`.
  `services/snapshot.py`: `take_snapshot`, also used by the snapshot route and the restore's
  safety snapshot.
- Deviations from the first draft:
  - Plan and Achieved are computed from the board, over the project's own calendar, with or
    without a team: a project no team serves still has a plan and a Done block. Only the team
    figures come from the Achievement report (unwindowed: the window changes no figure). The
    sprints of one team's projects are aligned (teams.md §6.8), so the project calendar
    attributes a date to the same sprint the team calendar does.
  - Plan is None for a sprint with nothing placed, not only for an empty board (§2.2: "a
    sprint with no plan shows —").
  - A team's sprint entry also stores `share_days` and `remaining`, so the saved share reads
    like the live one. A sprint the team does not cover (no column, no PD) is left out of the
    saved `sprints` and reads null.
  - The snapshot is named `"{pi.name} plan · {dd.mm.yyyy}"`, the app's date format.
  - Every serving team gets an entry, ordered by name: one today (§8).
- Tests: `tests/unit/test_achievement.py` (the split), `tests/unit/test_pi_forecast.py`
  (status, share), `tests/integration/test_pi_forecast.py`.

## Step 3 — The API

`backend/app/schemas/pi_forecast.py` and `backend/app/routes/pi_forecast.py`, registered in
`main.py`:

- `GET /api/v1/pis/{pi_id}/forecast` (`get_current_user`):
  ```
  { pi_id, project_id, effort_unit, last_csv_import_at,
    sprints:  [{ sprint_id, label, start_date, end_date, status }],
    plan:     [effort | null],                         live, per sprint
    achieved: [{ achieved, committed, uncommitted } | null],
    teams:    [{ team_id, team_name,
                 live: [{ share_pct, available_pd, forecast } | null] }],
    baseline: null | { saved_at, saved_by, trigger,
                       plan: [effort | null],
                       teams: [{ team_id, team_name, sprints: [{ share_pct, available_pd, forecast } | null] }] } }
  ```
  Every per-sprint list is in the order of `sprints`. A baseline sprint that no longer exists is
  dropped; a sprint added since reads null in the baseline.
- `POST /api/v1/pis/{pi_id}/plan-baseline` (`require_edit_lock`): *Save plan again*. 409 when
  the PI is closed or a draft (a draft shows live values; its save comes with the start).
- `PATCH /api/v1/pis/{pi_id}` (`routes/pis.py`): a change to `in_progress` calls
  `save_pi_plan(..., trigger="pi_started")` before the commit.
- `DELETE /snapshots/{id}`: 409 `SNAPSHOT_HOLDS_PI_PLAN` naming the PI, when a baseline points at
  it. `GET /snapshots/` marks such a snapshot `pi_plan_of: <PI name>`.
- Events: a save broadcasts `pi:plan_saved` on the project channel. The modal also refetches on
  `pi:state_changed`, `import:completed` and the project's item events, which it already receives.
- Activity log: `pi.plan_saved` with the trigger.
- Run `scripts/openapi.sh`.

Integration tests: RBAC (reader reads, cannot save); start → baseline written with the snapshot;
draft → baseline kept; start again → replaced; save on a draft or closed PI → 409; the snapshot
delete guard; the response's null handling.

Status: **done** (10 Dec 2026).
- `schemas/pi_forecast.py`, `routes/pi_forecast.py` (registered in `main.py`); the response
  builder `pi_forecast_response` and `announce_plan_saved` (activity log + event) live in
  `services/pi_forecast.py`, shared by both saves.
- Additions to the draft: the response carries `pi_state`, and each sprint `sprint_number`;
  a team's sprint figures carry `share_days` and `remaining` (step 2). The save returns the
  whole forecast, so the modal needs no second read.
- The 409s on *Save plan again* are `PI_NOT_STARTED` (draft) and `PI_CLOSED`. The snapshot
  guard's 409 carries `details.pi_name`.
- The start saves only on **draft → in progress**; renaming or closing saves nothing. The save
  runs after the PATCH's other fields, so the snapshot holds the PI as started.
- Tests: `tests/integration/test_pi_forecast_api.py`.

## Step 4 — The modal (frontend)

- `frontend/src/services/piForecast.ts`, `frontend/src/hooks/usePIForecast.ts` (key
  `['pi-forecast', piId]`); `useSavePIPlan` through `@/hooks/useMutation`. `useSSE.ts`
  invalidates the key on `pi:plan_saved`, `pi:state_changed` and `import:completed`.
- `frontend/src/components/PIForecastModal.tsx`, after B1a:
  - side panel: PI forecast (live, and at PI start), Planned, Room left in PI, the forecast's
    basis with *Change window* (opens Edit team, as in the Achievement view), the Team Capacity
    link;
  - chart: planned bar for a sprint not closed (orange above the live forecast), achieved
    committed/uncommitted for a closed one, live forecast line, dotted saved forecast where it
    differs;
  - table: the three blocks of §2.2 with the PI column; the live block shows the change against
    the baseline; the block headers name their source (live, saved date and author, last
    import);
  - *Save plan again* for an editor in edit mode, on an in-progress PI;
  - renders `teams` as a list: one Forecast block per entry (one today).
- `BoardToolbar.tsx`: the Export dropdown becomes **Toolbox** (§2.3):
  - trigger label *Toolbox ▾*; two `DropdownMenu.Group`s with a `DropdownMenu.Label` each,
    *Planning* and *Export*, separated by a `DropdownMenu.Separator`;
  - *Planning* holds *PI forecast…*, calling a new `onForecast` prop that `PIBoardPage.tsx` wires
    to open `PIForecastModal`;
  - *Export* keeps CSV, PNG and Reports as they are; while the CSV export runs, its item reads
    *Exporting…* (today the trigger does);
  - shown for every role, disabled only while the PI is loading (as Export today).
- The half-up formatters move from `AchievementView.tsx` to `src/utils/format.ts`, shared by both
  views.
- The snapshots list shows *PI plan* on a baseline's snapshot, with Delete disabled and the reason
  as its hover text.

Tests (Vitest):
- `PIForecastModal`: the bar mode per status; "—" for nulls and unclosed sprints; the change
  figures; Load against the saved forecast; *Save plan again* hidden for a reader and outside edit
  mode; the PI column totals counting closed sprints only for Done.
- `BoardToolbar` / `PIBoardPage.test.tsx`: the Toolbox lists its two groups in order; *PI
  forecast…* opens the modal, for a reader too; `chooseExport` opens *Toolbox* instead of
  *Export*; the "Exporting…" test reads the CSV item, not the trigger.

Status: **done** (10 Dec 2026).
- `services/piForecast.ts`, `hooks/usePIForecast.ts`, `components/PIForecastModal.tsx`; the
  figure rules (which source the PI Planning block reads, sums, Load, the change figures, the
  share range) are pure functions in `utils/piForecast.ts`. Formatters in `utils/format.ts`.
- `useSSE.ts` invalidates `['pi-forecast']` on every project event that can move a figure
  (items, groups, features, sprints, States, the PI, imports, restores), not only the three
  named above; `pi:plan_saved` also refetches the snapshots list.
- The API gained, per team, `forecast_sprints` and `basis` (Ø capacity, Ø velocity, planning
  factor of the sprint before the PI's first open one), which the side panel's basis box needs.
- Deviations from the draft:
  - *Change window* links to the team's Achievement view, where *Edit team* is, rather than
    opening Edit team over the PI board; *Team Capacity* links to the Capacity view.
  - A PI in progress that was never saved shows live values and offers *Save plan* (the same
    action, named for a first save).
  - A closed PI's PI Planning block reads "—" when it was never saved (§7.2), tagged *No plan
    saved*.
- The Cypress part of step 5 that the rename forces is done here, so E2E stays green: the
  `openExport` helper and its description, and `board-header.cy.ts`.
- Tests: `PIForecastModal.test.tsx`, `utils/__tests__/piForecast.test.ts`,
  `PIBoardPage.test.tsx` (Toolbox), `SnapshotsModal.test.tsx` (PI plan label).

## Step 5 — MCP, docs, E2E

- MCP:
  - `mcp_server/tools/read.py`: `get_pi_forecast(pi_id)`, passing the payload through.
  - `mcp_server/tools/projects.py`: `save_pi_plan(pi_id)`. `update_pi`'s docstring says that
    starting a PI saves its plan.
  - Update `mcp_server/tests/test_contract.py` (no delete is added).
- `spec/specification.md`: the PI section names the saved plan and the modal; link this file.
- ADR `0024-the-pi-plan-is-saved-when-the-pi-starts.md`: the forecast stays computed on read
  (ADR 0023), the plan and its forecast are saved at the start and on demand, latest wins, per
  item through a project snapshot.
- `docs/RELEASE-NOTES.md` `# Unreleased`, under the PI heading: one bullet for the forecast and
  the saved plan, one saying that the PI view's *Export* menu is now *Toolbox*, with the exports
  under its *Export* group.
- The Toolbox rename reaches the E2E helpers: `openExport` in `cypress/support/e2e.ts` clicks
  `/^Toolbox\s*▾$/` (its comment and the `index.d.ts` description too), and
  `board-header.cy.ts` asserts the Toolbox trigger. The specs calling `openExport` need no change.
- `frontend/cypress/e2e/pi-forecast.cy.ts`, over the API, opening the modal through *Toolbox ›
  PI forecast…*: seed a team, a project and a PI with
  placed items; open the modal; start the PI; assert the PI Planning header shows the save; change
  an absence and assert the change figure; import a CSV that completes an item and assert
  Achieved and the import date.
- Before pushing: `scripts/check.sh --with-e2e`.

Status: **done** (10 Dec 2026).
- MCP `get_pi_forecast` (read) and `save_pi_plan` (under the edit lock); `update_pi` and
  `list_snapshots` say what a start saves and what `pi_plan_of` means. Contract test updated,
  tools tested in `mcp_server/tests/test_tools/test_pi_forecast.py`.
- `spec/specification.md` §4.1–4.2, ADR 0024, release notes under *PI forecast and the saved
  plan*.
- The E2E helper rename was done in step 4. `pi-forecast.cy.ts` seeds a PI in 2025, so every
  sprint is closed whatever day the suite runs. It starts the PI and adds the absence over the
  API, and imports the CSV through the import endpoint rather than the dialog, which
  `csv-import.cy.ts` and `csv-refresh.cy.ts` already cover.

## Out of scope

- The per-item comparison view (§6): the snapshot is stored, nothing reads it yet.
- Several teams per project (§8).
- A history of saved plans: only the latest is kept.
- Carrying baselines in the project export and import.
- PIs already in progress when this ships have no baseline. They show live values until someone
  presses *Save plan again*, which the modal offers as *Save plan* when there is none.
