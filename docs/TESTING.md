# Testing

How this project is tested, how to run each layer, and where the gaps are.
For the current pass/fail and coverage numbers see **[TEST-REPORT.md](TEST-REPORT.md)**,
which is generated — never edit it by hand.

```bash
scripts/check.sh                  # is this clean? — everything but the browser suite (~70s)
scripts/check.sh --with-e2e       # add Cypress (~1 min more: 4 parallel stacks); stamps main as pushable
scripts/check.sh --quick          # static checks only, no test suites (~10s)
```

`check.sh` is the single definition of "clean": ruff, mypy `--strict`, the OpenAPI
contract check, ESLint, `tsc` over `src` *and* every spec, then the three test
suites with their coverage gates. It stops at the first failure and runs
cheapest-first, so a stale import costs you a second rather than a full test run.
CI calls it and the pre-push hook trusts only its stamp, so there is one place to
change what "clean" means — see [Gates](#gates) below.

For a release, `test-report.sh` runs the same suites but *records* the result:

```bash
scripts/test-report.sh            # run everything, rewrite TEST-REPORT.md
scripts/test-report.sh --no-e2e   # skip the browser suite (~80s faster)
scripts/test-report.sh --reuse-e2e  # quote the check.sh --with-e2e run that stamped this tree
scripts/test-report.sh --check    # same, but exit non-zero if anything failed
```

Use `check.sh` while working and before pushing; use `test-report.sh` when cutting
a release. The difference that matters day to day: `test-report.sh` rewrites
`docs/TEST-REPORT.md` every run, so it dirties the tree, and it does not run lint,
the type-checkers or the OpenAPI check.

## Gates

Nothing here is advisory — three things enforce it.

**The coverage floors**, enforced by each runner itself (see the table below).

**The `pre-push` hook** (`scripts/hooks/pre-push`), which refuses a push of `main`
unless `check.sh --with-e2e` has passed on exactly that tree. Feature-branch pushes
are not gated; work in progress is allowed to be broken. Push `main` with:

```bash
scripts/check.sh --with-e2e && git push
```

The hook does not run the suite itself. Git opens the connection to GitHub *before*
calling `pre-push`, and GitHub drops a connection the hook leaves idle for the
several minutes the suite takes. So the push dies after the checks pass. Instead, a passing `--with-e2e`
run writes the tree hash it tested to `.git/check-passed`, and the hook only
compares the pushed commit's tree with it. No stamp is written if the run started
or ended with uncommitted tracked changes, or with untracked files under `backend/`,
`frontend/`, `mcp_server/` or `scripts/`: a file you forgot to `git add` would pass
locally and break `main`. Rewording a commit keeps its tree, so the stamp still holds.
Any content change needs a new run.

Install the hook once per clone:

```bash
git config core.hooksPath scripts/hooks
```

`.git/hooks/` is not versioned, which is why the hook lives in `scripts/hooks/` and
is wired up with `core.hooksPath` instead. Bypass a single push with
`git push --no-verify`.

**CI** (`.github/workflows/ci.yml`), on every push to `main`, every PR, and on
demand via *Run workflow*. It builds the same `backend/venv`, `mcp_server/.venv`
and `frontend/node_modules` layout a developer has and then runs the very same
`check.sh` and `e2e.sh` (the latter as four matrix slices, `--shard N/4`, followed by a job that merges their summaries) — there is no CI-only variant that can drift from what you
run locally. It is a genuine backstop rather than a duplicate of the hook: it runs
on a clean checkout, so it catches the missing migration or the uncommitted file
that a local venv papers over, and it still fires when someone uses `--no-verify`.

## The four layers

| Layer | Location | Runner | Gate |
|---|---|---|---|
| Backend | `backend/tests/{unit,integration}` | `cd backend && pytest tests/` | 93% lines |
| MCP server | `mcp_server/tests/` | `cd mcp_server && pytest tests/` | 95% lines + branches |
| Frontend unit | `frontend/src/**/__tests__/` | `npm run test` | 88% stmts / 80% branch / 85% functions |
| End-to-end | `frontend/cypress/e2e/` | `npm run e2e` | journeys, not % |

Each gate is enforced by the runner itself, so a suite fails on its own if coverage
regresses. They are floors, not targets, set a few points under the actual figures
so a real regression trips them: raise them as coverage rises, and never lower one
to let a change through. (Until October 2026 they sat 20–30 points under, and the
frontend's was never enforced at all — `check.sh` ran Vitest without `--coverage`.)
The one exception so far: the move to Vitest 5 in December 2026 lowered the frontend's
from 94/85 to 88/80. Nothing regressed — Vitest 5's v8 coverage maps back to the
source more accurately, and lines Vitest 1 counted as covered (the 403 and 412
messages in `api.ts`, for one) had no test at all. That gap is real; closing it and
raising the floors back is open work.

A total in the high 90s can still hide one file at 50%, which is how the MCP
activity log and most of the OAuth provider's rejection paths went untested. So
the code that guards access also has **per-file floors**:
`scripts/coverage-floors.py` for the two Python suites (run by `check.sh` right
after each pytest step, from the `.coverage` data it wrote) and the per-file globs
in `frontend/vite.config.ts`.

Alongside them, `npm run typecheck` type-checks **every spec as well as `src`**.
`npm run build` only checks `tsconfig.app.json`, which excludes `__tests__`, so
without this a spec can drift from the generated API types unnoticed — and several
had: specs were asserting payloads (`{ label }` for a PI event, `current_password`
for a password change) that the backend would reject outright. They passed anyway,
because a spec that mocks the service layer and asserts the call was forwarded is
true for *any* payload. The type-check is the only thing that catches it, so CI
runs it.

It is two `tsc` invocations, not one. The E2E specs live in their own project
(`cypress/tsconfig.json`) because Cypress's ambient globals and Vitest's are
mutually exclusive within a single program — merged into one `include`, `tsc`
reports 724 errors and finds no `cy` at all. Cypress transpiles specs with types
stripped, so until this was wired up nothing checked them, and four errors had
accumulated unseen behind a green suite. Note one Cypress typing trap that turned
up there: its first `contains` overload is `(content, options?) => Chainable<Subject>`
and `cy` is `Chainable<undefined>`, so a bare `cy.contains('x').then(($el) => …)`
types `$el` as `undefined` however well it works at runtime. Pass the element type
(`cy.contains<HTMLElement>('x')`) to select the overload that says what actually
gets yielded.

Both pytest suites also run under `filterwarnings = ["error"]`, so a warning fails
the suite rather than scrolling past — a dependency's new deprecation, an
un-awaited coroutine left by a mock. When one fires, fix it at the source; add a
narrowly scoped `ignore` (matched on category *and* message) only when the
warning is telling you about behaviour you deliberately want, and say so in a
comment — as `mcp_server/tools/features.py` does for its `_UNSET` sentinel.

### Backend
`tests/unit/` covers services in isolation (argon2id hashing and the password
policy, effort rollups, the SSE broadcaster, rate limiting, schema serialization).
`tests/integration/` drives the API through `httpx.AsyncClient` against a real
SQLite database: every route, the RBAC guard on each endpoint, dual-ID uniqueness,
edit-lock enforcement, CSV import, snapshots and diffing, PI export and reports,
and `test_migrations.py`, which walks the Alembic chain so a bad migration fails
here rather than on deploy.

A rule is tested in the file named after it (`test_add_remove_sprint.py`,
`test_sprint_length.py`, …). `test_cadence_seams.py` holds the seams between a
project's cadence (ADR 0026) and the features that existed before it: an increment
of 1, 6, 11 or 26 sprints, or one that just gained or lost a sprint, going through CSV
placement, the team calendar and push, the edit lock, the snapshot diff,
Achievement, the PI forecast, export file names and the saved plan. It also feeds a
term with markup through every renderer that prints it (dashboard, snapshot diff,
Markdown and PDF reports). A new feature that reads sprints
belongs there too.

`check.sh` runs this suite in parallel (`pytest -n auto`, pytest-xdist), which cuts
it from about 3 min to about 30s. Each test builds its own in-memory SQLite engine,
so tests share no state across workers; keep it that way. Plain `pytest tests/`
still runs serially, which is cheaper for a single file.

⚠️ **The daily backend figure is lines only.** `check.sh` measures with
`core = "sysmon"`, which is fast but cannot see branches on Python 3.12.
`test-report.sh` measures lines + branches through `backend/coverage-branch.ini`
(the C tracer with `concurrency = greenlet` — without the greenlet setting it
misses everything SQLAlchemy runs async and under-reports by ~25 points). For a
list of untested branches:

```bash
cd backend && venv/bin/pytest tests/ -q --cov-config=coverage-branch.ini --cov-report=term-missing:skip-covered
```

### MCP server
Auth (API key and the service JWT it exchanges for), the lock helper, and every
read, write and workflow tool. `test_contract.py` is the important one: it holds
the tool schemas against the backend's, so a route signature change that would
silently break an agent fails here.

### Frontend unit
Components, hooks, stores, services and utils with the network mocked. Each spec
declares its own `makeWrapper()` and data factories — there is no shared
`test-utils`, by convention rather than accident, so a spec reads standalone.

⚠️ **A spec that reaches the network fails.** `src/test-setup.ts` replaces the api
client's adapter with one that rejects and records the request; `afterEach` then
fails the test, naming it. Without that, an unmocked query goes to jsdom's origin,
`http://localhost:3000`: refused on CI, so the spec passes, but answered with HTML
on any machine running something on that port — which is how `PIBoardPage` came to
fail on one laptop and nowhere else. When it fires, mock the hook or the service
call in the spec; `useEffortUnit`/`useProject`, `statesApi.list` and
`teamPushApi.status` are the usual culprits, since they sit under many components.

⚠️ **Keep `@testing-library/dom` deduped to a single copy** (`npm ls
@testing-library/dom`). Testing Library registers its `act()` event wrapper on
that package's module-level config, so a second copy — which is what
`@testing-library/react` v14 installed, since it depended on v9 while
`user-event` resolved v10 — leaves every `userEvent` interaction unwrapped and
floods the run with thousands of "not wrapped in act" warnings. Nothing fails, so
the regression is silent; `npm run test 2>&1 | grep -c 'not wrapped in act'`
should print `0`.

### End-to-end
A real browser against a real backend on a throwaway database. This layer exists
for what the other three structurally cannot see: that the pieces are wired
together. Three app-specific rules govern every spec — see the E2E section of
`CLAUDE.md`, which spells out the URL-routing, `isEditing` and label-collision
traps and the `cy.openProject` / `cy.openPI` / `cy.enterEditMode` helpers.

**Never point Cypress at your own dev server.** The suite calls
`POST /api/v1/test/reset`, which deletes every project, feature, PBI and PI.
`scripts/e2e.sh` stands up a throwaway backend on :8901 with its own SQLite file,
seeds `testuser` and `testuser2`, runs the suite and tears it all down.

**Speed: the suite is cut into slices, each on its own stack.** The 217 tests run
about 1 s each and nothing in them is a fixed sleep, so a single stack needs ~4.5 min
and the only real lever is running slices at once. Because every stack has its own
ports, SQLite file and vite cache, the global `test/reset` in one cannot touch another.

**A headless run serves a production build, not the dev server.** Each stack runs
`vite build` (about a second) and `vite preview`, which proxies `/api` the same way. The
dev server sends a page as ~250 separate modules; under parallel stacks it now and then
left a page half-loaded and blank (the app never started, nothing in the console), and
its live-reload client reloaded pages mid-test. The build loads in a few requests, has
no live reload, and cut the suite from ~3 min to ~1 min on four stacks. `--open` keeps
the dev server, so a spec can be edited while it runs. Each stack also has its own
Cypress downloads and screenshots folders, in its temporary directory: shared ones were
emptied by whichever stack started next.

**A failed test explains itself.** `cypress/support/diagnose.ts` prints the page's URL,
the text on screen, its console and uncaught errors and its slow resources to the run's
log, and a failed stack keeps its Cypress, backend and vite logs and screenshots in
`$TMPDIR/pi-planner-e2e-failed/stack-<port>/`. A "never found" timeout then comes with a
reason: that is how a 404 retry losing its query function was found (`useIncrementTerm`).

```bash
scripts/e2e.sh --parallel 4          # four stacks (ports 8901–8904 / 5901–5904), ~1 min
scripts/e2e.sh --shard 2/4           # one slice — what each CI matrix job runs
scripts/e2e.sh --summary out.json    # also write counts and per-spec times as JSON
```

Slices come from `scripts/e2e-shard.py`, which deals specs out longest-first using
`scripts/e2e-timings.json`. A new spec weighs the average until you refresh that file
(`scripts/e2e-summary.py --update-timings <summary.json>`), which is worth doing when
a spec changes size noticeably; stale weights only cost balance, never correctness.
Every run reduces to one summary JSON (`scripts/e2e-summary.py`); CI merges the four
shards' summaries into the job summary and `test-report.sh` reads the same file, which
is how the report gets its wall-clock and slowest specs.

When a scenario's outcome is a backend rule that the UI merely relays, test it in
pytest and keep the Cypress spec for what only a browser can show (ticks, layout,
drag, the review panel). `csv-refresh.cy.ts` lists the three it handed down.

#### Journeys covered

| Spec | Journey |
|---|---|
| `auth` | Login, bad password, no session, logout |
| `routing` | Each page's URL (ADR 0014): reload stays put, Back/Forward, a bookmarked team view, signing in from a deep link, a deleted PI or project behind a bookmark |
| `projects` | Project CRUD, duplicate-name error, Azure DevOps work-item links, JSON export/import round-trip |
| `backlog` | Feature and PBI/bug create, edit, delete; persistence across reload; Clear backlog vs everything |
| `feature-split` | Split PBIs into another PI, continuation lineage, cancel continuation |
| `backlog-search` | Filter by ID and title, clear, drag while filtered |
| `csv-import` | Preview, validation errors, confirmed import, empty file; completion dates from a real export, and the date-format question |
| `csv-refresh` | Re-import into a project that already has data, including the dry-run review and its rollback: rename and new story, reconcile keep vs remove, removing a feature planned on a board, a rename reaching a split feature's later PI, a partial file's Parent, a changed Parent, a changed work item type |
| `edit-lock` | Acquire, release, heartbeat, lock held by another user |
| `swimlanes` | Swimlane CRUD, collapse/expand all, focus mode |
| `pi-planning` | PI create, state transitions, single-in-progress rule, feature drag, grouping, group and PBI drops onto sprint cells |
| `sprint-cadence` / `add-remove-sprint` | A project's sprints per increment, sprint length and increment name; a Quarter project from creation to a group a shorter Quarter cannot hold; a 26-sprint increment used at its far end; adding a sprint and removing the last one behind its preview |
| `snapshots-and-states` | Snapshot create and restore; State lists add, separation, guarded delete |
| `snapshot-diff` | The server-rendered diff page in a browser, and its auto-refresh |
| `admin-users` | User management, generated passwords on create and reset, reader and editor RBAC |
| `api-keys` | Issue, reveal, cycle and revoke an API key |
| `teams` | Team CRUD from the home page, empty state, duplicate name, a project and a team of the same name |
| `team-members` | Add a member with a working pattern or for absences only, contract changes from a date, reorder, delete warning, duplicate name |
| `team-capacity` | Assign and unassign a project, member scope (ADR 0009), shares (ADR 0010), remaining capacity (ADR 0012), the cell breakdown, over-allocation warning, the minimap |
| `team-push` | Pushing team capacity to a project's board: only on an explicit push, absences lowering it, derived Available read-only, hand-typed projects left alone |
| `absences` | Whole-team day off, series delete, a fortnightly pattern with preview, `.ics` import and re-import, narrowing a team file, reader view |
| `meetings` | Meetings as columns, schedule in words, whole-team attendance, per-sprint totals, hours capped at a member's day, reorder, series delete |
| `holidays` | Enabling a calendar for a team, "works this holiday", chips on the board; managing calendars and entries on the Calendars page |
| `achievement` | Stories counted in the sprint they were completed in, pre-calendar work in the footer, measured velocity suggestion |
| `export-png` / `export-report` | Modal options mapped to export query params |
| `sse-updates` | A second session's writes arriving over the event stream, including a CSV import and who ran it |
| `theme` | Light/dark/system switching, repaint and persistence |
| `smoke` | The app boots |

## Where the gaps are

Ranked by risk, not by percentage. A low number on a file nobody edits matters
less than an untested path through code that changes every week.

### 1. Journeys deliberately left to the cheaper layers
Every journey that has a browser surface has an E2E spec. What is left out is left
out on purpose: sprint capacity editing and column resize are unit-tested rather
than driven through a browser, which is where the guidance below would put them
anyway. PI events were on that list until the event modal gained a calendar
popover inside its dialog: focus moving between two Radix layers is exactly what
jsdom can't vouch for, so `board-header.cy.ts` now adds, reopens and re-dates an
event through the UI.

⚠️ **Read that per-journey claim narrowly.** It says nothing about *sub-journeys*
or about what happens where two journeys meet, and that is where a whole class of
defects lived undetected: `csv-import.cy.ts` only ever imported into an empty
project, `feature-split.cy.ts` only ever planned on a board, and no spec did both.
Every bug found in the CSV-refresh review — a 500 deleting a planned feature,
continuations drifting from the source, partial files orphaning, silent parent
changes — sat in that gap, with the backend and unit layers green on either side
of it. `csv-refresh.cy.ts` exists to hold that crossing; when adding a spec, ask
what it does *not* cross into rather than whether the journey has a spec at all.

The one journey without a browser surface is the **snapshot diff** — it is an API
consumed by the MCP server, rendered server-side, with no in-app UI. Its semantics
live in `backend/tests/integration/test_snapshot_diff.py`; `snapshot-diff.cy.ts`
covers only the two things pytest structurally cannot see, namely that the page
loads in a browser under session-cookie auth and that its auto-refresh script —
inert unless actually served over http — really re-fetches and swaps content. If
a diff UI is ever added to the app, that is when the spec grows a real journey.

### 2. Holidays end to end
Every layer below the browser now covers holiday calendars fully (October 2026:
the three holiday dialogs had no spec, the MCP holiday tools were at 74%), but
`holidays.cy.ts` is two tests against `meetings.cy.ts`'s thirteen. The `.ics`
import, copy-a-year and duplicate-absence cleanup dialogs are wired only in unit
specs, with the network mocked.

### 3. Thin spots, none of them load-bearing
- **Untested branches**, now that the release report counts them: the most
  partial branches sit in `services/csv_import.py`, `services/pi_report.py`,
  `services/absence_ics.py` and `routes/features.py` — use the command under
  [Backend](#backend) to list them.
- **Frontend functions** sit at 83% against 97% of statements: mostly inline
  handlers no spec fires.
- `useSwimlinesAndGroups` sits near 76%, `services/states.ts` has most of its
  functions covered only through the hooks that call them, and
  `continuation.py`'s cycle guard in the split lineage has no test. All small,
  stable and exercised end to end.
- **act() warnings are back**: `npm run test 2>&1 | grep -c 'not wrapped in act'`
  prints 4 — `App.test.tsx` and `PIBoardPage.drag.test.tsx`. Nothing fails, which
  is the problem; see [Frontend unit](#frontend-unit).
- **Test files are not linted.** `check.sh` runs `ruff check backend/app` only;
  `ruff check backend/tests` reports 15 errors.

## Adding coverage well

- **Prefer the cheapest layer that can catch the bug.** A pure helper extracted
  from a drag handler beats an E2E test that simulates a drag.
- **E2E is for wiring, not for logic.** If a case can fail in a unit test, put it
  there; the browser suite should stay a thin layer over the journeys that matter.
- **Check a new spec fails for the right reason.** A passing test proves nothing
  until you have seen it go red. Revert the fix it guards — in the source, not the
  spec — run it, confirm exactly the expected tests fail, then restore. The
  `csv-refresh` specs were written this way, and it caught that one of them
  depended on a different fix than the one it was written for.
- **Test the error branch.** Most of the remaining gap in this codebase is failure
  handling, not happy paths.
- **Match the existing style.** Backend tests use the fixtures in `conftest.py`;
  frontend specs declare local wrappers and factories; E2E specs select by
  accessible name, role and label rather than `data-testid`.
- **Create what a row points to.** The test engines enforce foreign keys, as the
  app does (ADR 0022), so a fixture can no longer insert a group on a `"dummy"`
  swimlane or log against a key that does not exist. Make the referenced rows,
  through the API or the ORM. A migration test that seeds rows pointing at
  nothing must upgrade to its own revision, not `head`: `fff14f033a26` repairs
  such rows away.
- **Stub a hook with `mockImplementation`, not `mockReturnValue`.** A component
  spec that does `vi.mock('@/hooks/useEditLock')` and hands back one frozen object
  gives the component a referential stability React Query never provides — every
  `useMutation` render returns a *new* result object (only `mutate` is stable). The
  edit-lock heartbeat depended on that identity in an effect's dep array and so
  never fired in production, for as long as the spec that stubbed it passed. If a
  component reads a hook result across renders, hand it a fresh object per call.
- **Test the interceptor by swapping the adapter, not the service.** Mocking
  `@/services/*` skips `services/api.ts` entirely, where the 401 session clear, the
  409 lock toast and the 5xx toast live. `src/services/__tests__/api.test.ts`
  replaces `api.defaults.adapter` instead, so everything above the wire — services,
  hooks, the stores the interceptor writes to — is the real thing.
