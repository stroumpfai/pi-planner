# Achievement View — Sprint Capacity Forecast

> Status: **implemented** (9 Dec 2026), all four steps of Part 2. The review questions are settled
> in §5. Part 1 states the logic; Part 2 is the implementation plan, with what each step changed.
> Extends [`team-achievement.md`](team-achievement.md) (§5, the Achievement view). Section
> references such as "achievement §5.3" point into that file.
> Design: the "Brief" and "Implementation" artboards of the design canvas
> <https://claude.ai/artifact/APonSWpXE39jAd9g1GjnVs>. The Implementation artboard holds the
> worked figures of §4.

---

# Part 1 — Logic

## 1. What changes

The Achievement view stays where it is (team rail, between Capacity and Projects), with the same
sprint columns, the same scrolling six-sprint window across PIs, and the same minimap. **The
Capacity view does not change.**

The view gains a forecast in two parts:

- **Each project block** shows the plan split into committed and uncommitted work. It also shows
  rolling averages over the team's last *N* sprints (a team setting, 5 by default), and from them
  a predicted velocity for each sprint.
- **The team block** gets a total effort in PD and a second Realised row: achieved against effort,
  beside today's achieved against available.

Everything stays **computed on read** (achievement §5.6): nothing new is stored, and nothing is
frozen at a PI's start.

## 2. Rows

Per project, in the project's own unit (`effort_unit`, shown here as SP):

| Row | Definition | Today |
|-----|-----------|-------|
| **Capacity [PD]** | PD the project receives in the sprint: team PD × share. | *PD given*, renamed |
| **Effort [SP]** | Σ `effort` of the stories and bugs placed in the sprint, whatever their State. | *Committed*, renamed |
| ↳ **Committed [SP]** | The part of Effort the team committed to: stories flagged `committed` (§3.2). | new |
| ↳ **Uncommitted [SP]** | Effort − Committed. | new |
| **Velocity [SP]** | Σ `effort` of the stories and bugs completed inside the sprint's dates (by `completed_on`). | *Achieved*, renamed |
| ↳ **Ø capacity [PD]** | Average Capacity over the last *N* sprints (§3.4). | new |
| ↳ **Ø velocity [SP]** | Average Velocity over the *measured* sprints among the last *N* (§3.4). | new |
| ↳ **Predicted velocity [SP]** | Capacity × the previous sprint's Planning factor (§3.5). | new |
| ↳ **Planning factor** | Ø velocity ÷ Ø capacity, in SP per PD. | replaces *Velocity (SP/PD)* |

Team (in PD; projects converted through their factor, §3.6):

| Row | Definition | Today |
|-----|-----------|-------|
| **Available (PD)** | The team's capacity in the sprint. | unchanged |
| **Effort [PD]** | Σ over projects of Effort ÷ `units_per_pd`. | new |
| **Achieved [PD]** | Σ over projects of Velocity ÷ `units_per_pd`. | unchanged |
| **Realised of effort (%)** | Achieved [PD] ÷ Effort [PD]: how much of the plan got done. | new |
| **Realised of available (%)** | Achieved [PD] ÷ Available [PD]: how close reality is to the factor typed. | *Realised*, renamed |

Each row label carries its definition and formula as hover text, as in the Implementation
artboard.

## 3. Rules

### 3.1 Units and rounding

The whole chain is float. Values are rounded **for display only**, half-up: PD to one decimal,
the planning factor to two, and points as today (`fmtPoints`). A figure is never computed from
another figure's rounded value. As in the rest of the view, **unknown is null, never zero**: a
project with no done State, an undated sprint, or a sprint with no Capacity reads "—".

### 3.2 Committed and Uncommitted

The Brief's rule, written against Azure DevOps:

> Committed = if Work Item Type = Product Backlog Item and (Committed or Iteration Path >
> @CurrentIteration and Tags does not contain *Candidate*) then Effort else 0

Mapped onto what the app stores:

- **"Committed"** is `pbis.committed`. The CSV import already writes it from the export's
  `Committed` column (`Yes`/`True`/`1`), and the item modal shows it read-only. No new data.
- **"Iteration Path > @CurrentIteration … and not Candidate"**: the app stores no tags, so it
  cannot tell a planned item from a candidate. An item placed in a future sprint is therefore
  **uncommitted** unless its own `committed` flag is set (decision 1).
- **"Work Item Type = Product Backlog Item"**: a bug is **never committed**. A bug with an effort
  counts in Effort, so it always lands in Uncommitted, and it counts in Velocity once done, as
  today (decision 2). A bug with no effort counts nowhere, like any item with no effort.
- **Uncommitted = Effort − Committed**, per sprint.

So, for each sprint:

```
Effort      = Σ effort of the stories and bugs placed in the sprint
Committed   = Σ effort of the placed stories with committed = true
Uncommitted = Effort − Committed
```

The rule does not depend on today's date: a sprint's split is the same before, during and after it
runs, and it changes only when the items or their flags change.

### 3.3 Measured sprints

Velocity is only meaningful for a sprint that is over. A sprint is **measured** when:

- its `end_date` is before today (UTC), and
- the project has a done State for the item types it counts (achievement §3.1), and
- its Velocity is greater than 0. This is the Brief's note: *"take the Ø velocity of the Sprint
  before if Velocity = 0"*.

The running sprint is **not measured** (decision 3): its Velocity is shown as it stands, but it is
partial, and averaging it would pull every later forecast down. A note beneath the table says so.

### 3.4 Rolling averages over the team's window

The window length *N* is a **team setting** (decision 6): `teams.forecast_sprints`, an integer from
1 to 12, default **5** (the Brief's value). It is edited with the team's other settings (Edit team)
and through the MCP `update_team` tool. Changing it changes the figures at once; nothing is stored
per sprint.

The window for sprint *n* is sprint *n* and the *N* − 1 sprints before it, in the **team's
calendar**. That calendar is the same sequence of columns the view scrolls through.

- **Ø capacity(n)** = mean of Capacity over the window, **future sprints included**, as in the
  Brief's sample (its 09.5 value, 37.3, is the mean of 09.1–09.5). Sprints with no Capacity are
  skipped, and a sprint with no Capacity of its own has no Ø capacity ("—", §3.1). At the start of the calendar the window is shorter, and the mean is over the sprints
  there are.
- **Ø velocity(n)**:
  - if *n* is measured: the mean of Velocity over the **measured** sprints in the window. An
    unmeasured sprint is skipped, not counted as 0.
  - if *n* is not measured: **Ø velocity(n − 1)**, carried forward.
  - null if no sprint up to *n* has ever been measured.
- The averages are computed over the **full calendar**, never over the visible window. This is
  the same rule as attribution (achievement §4.5): scrolling must not change a figure.

### 3.5 Planning factor and prediction

```
Planning factor(n)    = Ø velocity(n) ÷ Ø capacity(n)
Predicted velocity(n) = Capacity(n) × Planning factor(n − 1)
```

- Predicted velocity is shown for **every** sprint, past ones included. In a closed sprint it
  sits beside the measured Velocity, so the forecast can be checked against what happened.
- The first sprint of the calendar, or one whose previous Planning factor is null, has no
  prediction ("—").
- The Planning factor measures the same thing as the velocity suggestion in the assignment editor
  (achievement §6.3, Σ achieved ÷ Σ PD), averaged over a different window. It stays a reading: it
  is **not** written to the assignment's `units_per_pd`, and nothing is pushed to sprints.

### 3.6 Team totals in PD

Points of different projects cannot be added (achievement §1 point 3). Each project converts
through its own `units_per_pd`, exactly as the current Achieved (PD) row does:

```
Effort [PD](n)                = Σ_p Effort_p(n)   ÷ units_per_pd_p
Achieved [PD](n)              = Σ_p Velocity_p(n) ÷ units_per_pd_p
Realised of effort(n)    = Achieved [PD](n) ÷ Effort [PD](n)
Realised of available(n) = Achieved [PD](n) ÷ Available [PD](n)
```

- Only projects with a factor count. A `manual` project stays out of the PD totals, with the
  existing note beneath the table naming it (achievement §5.3).
- Both Realised rows are kept (decision 4). They answer different questions and are labelled so:
  *of effort* judges the plan's delivery, *of available* judges the typed factor.
- Each Realised is null where its divisor is null or 0, for example a future sprint with nothing
  placed.

### 3.7 Removed from the view

- **Velocity (unit/PD)**, the per-sprint ratio Achieved ÷ PD given. The Planning factor takes its
  place.
- **The list of items behind an Achieved cell** (achievement §5.4), and the `achieved_items` it
  reads (decision 5). A Velocity figure is plain text.

## 4. Worked example

ISK, share 80%, factor 0.9 SP/PD, team window *N* = 5. Today is 8 Dec 2026, so 09.1 is running. The four sprints before
08.3 had Capacity 45.0, 44.0, 47.0, 42.0 and Velocity 38, 40, 43, 37.

| ISK | 08.3 | 08.4 | 08.5 | 09.1 *(running)* | 09.2 | 09.3 |
|---|---|---|---|---|---|---|
| Capacity [PD] | 46.0 | 49.0 | 46.0 | 43.2 | 45.6 | 45.6 |
| Effort [SP] | 45 | 47 | 44 | 47 | — | — |
| ↳ Committed / Uncommitted | 42 / 3 | 45 / 2 | 40 / 4 | 32 / 15 | — | — |
| Velocity [SP] | 40 | 44 | 39 | 12 | 0 | 0 |
| ↳ Ø capacity [PD] | 44.8 | 45.6 | 46.0 | 45.2 | 46.0 | 45.9 |
| ↳ Ø velocity [SP] | 39.6 | 40.8 | 40.6 | 40.6 ← carried | 40.6 ← carried | 40.6 ← carried |
| ↳ Planning factor | 0.88 | 0.89 | 0.88 | 0.90 | 0.88 | 0.88 |
| ↳ Predicted velocity [SP] | 41 | 43 | 41 | 38 | 41 | 40 |

Checks:
- Ø velocity(08.3) = (38+40+43+37+40)/5 = 39.6.
- Ø capacity(08.3) = (45+44+47+42+46)/5 = 44.8.
- Planning factor(08.3) = 39.6/44.8 = 0.884.
- Predicted(08.4) = 49.0 × 0.884 = 43.3, shown as 43.

Team, with Project B (factor 0.8 pts/PD) achieving 9 pts on an effort of 11 in 08.3:

- Achieved [PD] = 40/0.9 + 9/0.8 = 55.7
- Effort [PD] = 45/0.9 + 11/0.8 = 63.8
- Realised of effort = 55.7 / 63.8 = 87%
- Realised of available = 55.7 / 57.5 = 97%

## 5. Decisions taken

Settled in review on 9 Dec 2026.

| # | Question | Decision | Where |
|---|----------|----------|-------|
| 1 | No tags, so no *Candidate*: how do future sprints count? | Placed items are **uncommitted** unless flagged `committed`. | §3.2 |
| 2 | Bugs? | Counted in Effort when they have an effort, and in Velocity when done; **never committed**. | §3.2 |
| 3 | The running sprint in the averages? | **Out.** Its Ø velocity is carried over from the sprint before. | §3.3 |
| 4 | Realised against effort or against available? | **Both**, as two labelled rows. | §3.6 |
| 5 | The items list behind a Velocity cell? | **Removed.** | §3.7 |
| 6 | Window length? | A **team setting**, 1–12 sprints, default 5. | §3.4 |

---

# Part 2 — Implementation plan

Four steps. Every step ends with `scripts/check.sh` green and the app shippable. Steps 1–3 land in
order; step 4 can run alongside step 3.

## Step 1 — The forecast maths (backend, pure)

`backend/app/services/achievement.py`. These are pure functions over plain data, like the rest of
the module: no session, no ORM.

- `effort_split_per_column(columns, project_sprints)` → `effort`, `committed`, `uncommitted`
  (§3.2).
  - It keeps `committed_per_column`'s matching rule (the column's own sprint, or the project's
    sprints on exactly those dates), now shared through `_sprints_for_column`.
  - `ProjectSprint` gains `committed_effort` beside `placed_effort`, default 0.
- `measured_per_column(columns, velocity, has_done, today)` → `list[bool]` (§3.3).
- `rolling_forecast(capacity, velocity, measured, window)` → `avg_capacity`, `avg_velocity`,
  `planning_factor`, `predicted_velocity` (§3.4–3.5).
- `team_totals` gains `effort_pd` and `realised_of_effort`; `realised` stays, as *of available*
  (§3.6). `ProjectTotalsInput` gains `effort`.
- `velocity()` and `committed_per_column` stay until step 2 switches the report over and removes
  them, so step 1 ships with the app unchanged. The assignment editor's `project_velocity` is
  untouched.

Status: **done** (9 Dec 2026). The tests are in `backend/tests/unit/test_achievement_forecast.py`;
the bug and future-sprint cases move to step 2, where the query decides what is committed.

Tests:
- the §4 table, cell by cell;
- a window of 1, of 3, and a calendar shorter than the window;
- a measured sprint with Velocity 0;
- carry-over across several unmeasured sprints;
- a null Capacity inside the window;
- a committed bug counting as uncommitted; a bug with no effort counting nowhere;
- a future sprint's unflagged story counting as uncommitted;
- `manual` projects kept out of the PD totals;
- both Realised rows with a divisor of 0;
- the same figures whatever the visible window (§3.4).

## Step 2 — The team setting, the report, the API

The team setting:
- A new Alembic migration adds `teams.forecast_sprints`: `Integer`, not null, server default 5.
  Add the column to the model.
- `backend/app/schemas/team.py`:
  - `TeamUpdate` gains `forecast_sprints: int | None = Field(None, ge=1, le=12)`;
  - the team response carries it.
- A change to it broadcasts `team:achievement:changed` (`services/team_events.py`), so an open
  Achievement view refetches.

The report, in `backend/app/services/achievement_report.py`:
- `_project_sprints` sums, per sprint and in one query (`func.sum(case(...))`):
  - `effort` over the stories and bugs placed;
  - `effort` over the stories placed with `committed`.
- Today comes from `utc_today()`; the window is the team's `forecast_sprints`.
- The rolling forecast needs the sprints before the first shown column. When `from`/`to` narrow the
  window, Capacity and Velocity are computed over the full calendar and then sliced, the way
  attribution already works.
- Stop building `achieved_items` (§3.7).
- Switch to `effort_split_per_column`, then remove `committed_per_column` and `velocity()`.

The schema, in `backend/app/schemas/team_achievement.py`:
- `ProjectAchievementRow`:
  - add `effort`, `uncommitted`, `avg_capacity`, `avg_velocity`, `planning_factor`,
    `predicted_velocity`, `measured`;
  - `committed` changes meaning, from all placed effort to the committed part;
  - keep `achieved` (the Velocity row) and `pd_given` (the Capacity row) under their names, so the
    API stays stable where nothing changed;
  - remove `velocity` and `achieved_items`.
- The team row gains `effort_pd` and `realised_of_effort`.
- The response carries the team's `forecast_sprints`, so the view can name its window.
- Run `scripts/openapi.sh` to regenerate `openapi.json` and `api.generated.ts`.

Integration tests:
- the `committed` flag, a bug and a future sprint, through the endpoint;
- `PATCH` the team's `forecast_sprints`: rejected outside 1–12, and the figures follow it;
- the from/to window not changing any figure;
- a project without a done State reading null throughout;
- SSE: a CSV import that changes `committed`, and a change to `forecast_sprints`, each emit
  `team:achievement:changed`.

Status: **done** (9 Dec 2026), with two deviations:
- `committed_per_column` is gone, but `velocity()` and the row's `velocity` and
  `achieved_items` stay until step 3, which removes them together with the UI that reads them,
  so step 2 ships with the view working. Today's Committed row reads `effort` meanwhile.
- A sprint with no Capacity of its own reads "—" for Ø capacity and the Planning factor, so the
  sprint after it has no prediction (§3.4, §3.1). Step 1 had averaged over it.

The tests are in `backend/tests/integration/test_achievement_forecast.py`, plus the round trip in
`test_team_export_import.py`. A CSV import that changes `committed` is already forwarded to the
team channel (`test_team_events.py`), so it needs no test of its own.

## Step 3 — The view (frontend)

`frontend/src/components/AchievementView.tsx`:
- The project block follows the Implementation artboard:
  - nine rows; the detail rows (Committed, Uncommitted, the averages, Predicted, Planning factor)
    indented under Effort and Velocity;
  - labels with their unit in brackets;
  - each label's hover text taken from one table of definitions, the Brief's field description
    (the artboard's `tips`);
  - the window is named once, in the toolbar ("Forecast window: last 5 sprints") and in the Ø rows'
    hover text, not in their labels;
  - the hover text is the browser's own tooltip, with the default pointer.
- The team block: Available, Effort [PD], Achieved [PD], Realised of effort, Realised of available.
- The running sprint's column is marked, with a note beneath the table saying that its Velocity is
  partial and kept out of the averages.
- `AchievedCell` and its items list are removed; a Velocity figure is plain text.
- Unchanged: the minimap (it already shows achieved PD), the window, the scrolling.

`frontend/src/components/EditTeamModal.tsx`:
- A "Forecast window" field: a number of sprints, 1–12, with the hint "Sprints averaged for the
  Achievement forecast".

Tests:
- extend `AchievementView.test.tsx` with:
  - the row order and the labels with their units;
  - "—" for nulls;
  - the hover text;
  - the running-sprint note;
  - the team rows in PD, both Realised rows;
  - no items list;
- add the new field and its bounds to the Edit team modal's tests.

Status: **done** (9 Dec 2026). Beyond the list above:
- The API drops the row's `velocity` and `achieved_items` (deferred from step 2), with
  `velocity()`, the items list in `achievement_per_column` and the `AchievedItem` schema. The
  assignment editor's measured velocity (`project_velocity`) is untouched.
- The toolbar names the window ("Forecast window: last 5 sprints") and, for an editor, opens Edit
  team from there. A team update also refreshes the report in the tab that saved it.
- Display precision follows the Implementation artboard: PD and Ø velocity to one decimal,
  Predicted velocity in whole units, the Planning factor to two decimals, all half-up.
- `TeamResponse.forecast_sprints` is required, since the column is never null.
- The `get_team_achievement` description and its test fixture describe the new fields now, as
  they no longer matched the API. The two Achievement E2E tests read the Velocity row instead of
  the removed items list. The rest of step 4 is still to do.

## Step 4 — MCP, spec, docs, E2E

- MCP:
  - `mcp_server/tools/read.py` `get_team_achievement`: update the docstring to the new fields; it
    passes the payload through.
  - `mcp_server/tools/teams.py` `update_team`: add `forecast_sprints` (1–12).
  - Adjust both tests.
- `spec/team-achievement.md`: replace the §5.3 row tables with §2 here, record the two Realised
  rows and the removed items list (§5.4), and link this file.
- ADR `0023-the-achievement-forecast-is-computed-on-read.md`: rolling averages over the team's
  window and the full calendar, the running sprint unmeasured, no stored forecast.
- `docs/RELEASE-NOTES.md` `# Unreleased`: one user-facing bullet.
- `frontend/cypress/e2e/achievement.cy.ts`, one spec over the API:
  - seed two projects and six sprints with completed items;
  - open the team's Achievement view;
  - assert one sprint's Predicted velocity and both Realised rows;
  - scroll the window and assert the figures did not move;
  - change the team's forecast window and assert a Ø figure changes.
- Before pushing: `scripts/check.sh --with-e2e`.

Status: **done** (9 Dec 2026). `update_team` takes `forecast_sprints`; `team-achievement.md`
§5.3–5.4, §8 and the edge cases name the new rows; ADR 0023 records the computed-on-read forecast;
the release notes carry it under `# Unreleased`. The E2E spec seeds **one** project at 2 pts/PD
rather than two: a second project would have to repeat the first one's sprint dates exactly
(teams.md §6.8), and the conversion to PD is tested just as well. The Committed flag is not
seeded there, since only the CSV import writes it; the integration tests cover it.

## Out of scope

- Writing the Planning factor into `units_per_pd` or into the sprints' Available (achievement §7).
- Storing Azure DevOps tags: without them a future sprint's unflagged items are uncommitted
  (decision 1).
- The Capacity view and the PI board.
