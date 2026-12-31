# CLAUDE.md - PI Planning Application

## Project Overview

**PI Planning Web Application** — A single-tenant, browser-based tool for Product Owners and Product Managers to manage PI (Program Increment) planning and roadmaps.

- **Status**: Phase 1 MVP (deployed)
- **Type**: Web app (React frontend + Python backend, served from a single container)
- **Scope**: Backlog management + PI planning with swimlanes, sprints, grouping
- **Users**: Small team (1 editor + up to 10 readers); roles enforced

---

## Specifications

Before making changes, read:

1. **`spec/specification.md`** — Full Phase 1 product specification (features, workflows, constraints)
2. **`spec/design.md`** — Software architecture, tech stack decisions, database schema, API design

---

## Key Constraints & Decisions

### Single-Writer Pattern
⚠️ **Critical**: Only **ONE user can edit at a time**. All others are read-only.
- Edit lock acquired via "Request Edit Mode" button
- Lock held for 30 minutes after the editor's last input: the 60s heartbeat beats only while
  the tab sees input, and the last 2 minutes show a "Keep editing" countdown
  (`docs/adr/0018-the-heartbeat-beats-only-for-an-active-editor.md`)
- Lock released by **Release** or by timeout — not by logout or closing the tab
- Edit mode follows the lock: every tab of the holder on that project edits, Release in
  one ends it in all, and another project opens read-only (`docs/adr/0015-edit-mode-follows-the-lock.md`)
- Read-only users see live updates via SSE
- No queuing — users wait for editor to finish

### Role-Based Access Control (RBAC)
Three roles enforced at every API endpoint:

| Role | Can do |
|------|--------|
| `admin` | All write operations + user management + API key management + project deletion |
| `editor` | All write operations (features, PBIs, PIs, groups, etc.) except deleting a project |
| `reader` | Read-only; can view everything, cannot modify |

Backend deps: `require_admin`, `require_editor_or_above`, `get_current_user` (any authenticated user). Do not bypass these guards.

### Dual-ID System
⚠️ **Important**: Every Feature and PBI has two IDs:

1. **`system_id`** (UUID) — Database primary key, internal only
   - Never exposed in UI
   - Used for all database relationships
   - Auto-generated, immutable

2. **`user_id`** (1–999,999) — Business identifier, user-visible
   - Optional (can be blank)
   - User-editable anytime
   - Must be unique per project (Features and PBIs share namespace)
   - Shown in UI as `[101] Feature Name`

→ **API responses always include both**. Frontend uses `system_id` for API calls, displays `user_id` in UI.

### Dual Authentication
The backend accepts two authentication paths on every protected endpoint:

1. **Session cookie** (`pi_session`) — standard browser login
2. **Service JWT + `X-MCP-Actor` header** — used by the MCP server to act on behalf of a human user

Both paths are handled transparently by `get_current_user` in `backend/app/middleware/deps.py`.

### Passwords
- **Admin-issued passwords are generated, never typed**: creating a user (`POST /users/`) and
  resetting one (`POST /users/{username}/reset-password`) take no password; the server generates
  one with `secrets.token_urlsafe(24)` (`generate_password()`, like an API key's secret) and returns
  it once — the UI shows it in a copy-once dialog. Not stored, not logged. No forced change at first login
- **Chosen passwords** — self-service Change Password and `scripts/create_admin.py` — must pass the
  policy, on both frontend and backend:
  - Minimum 12 characters
  - Must not contain the username
  - Must not relate to the app name (`piplanner`, `piplan`, etc.)
  - Must not appear in the common-passwords list (`backend/app/data/common-passwords.txt`)
- Hashing: **argon2id** (`argon2-cffi`) — never bcrypt, never plain text

---

## Tech Stack

| Layer | Technology | Key Points |
|-------|-----------|-----------|
| **Frontend** | React 19 + Vite + TypeScript | Components in `src/components/`, hooks in `src/hooks/` |
| **State Mgmt** | React Query + Zustand | Server state (Query), UI state (Zustand) |
| **UI** | Radix UI + Tailwind CSS | Unstyled components + utility-first styling |
| **Drag-Drop** | dnd-kit | Feature→Swimlane, Group→Sprint, Swimlane reorder, direct story placement |
| **Testing** | Vitest + Cypress | Unit/integration (Vitest), E2E (Cypress) |
| **Backend** | Python 3.14 + FastAPI | Async, type-safe with Pydantic v2 |
| **Database** | SQLite 3 | File-based at `/data/db.sqlite` (container) or `~/.pi-planning/db.sqlite` (local) |
| **ORM** | SQLAlchemy 2.0 + Alembic | Async ORM, migrations |
| **Real-time** | Server-Sent Events (SSE) | One-way push to all connected clients |
| **MCP Server** | FastMCP | Separate service in `mcp_server/`; uses API keys + service JWT |

---

## Project Structure

```
pi-planner/
├── backend/                 # Python/FastAPI
│   ├── app/
│   │   ├── main.py         # FastAPI app, router registration, SPA serving
│   │   ├── config.py       # pydantic-settings (env vars)
│   │   ├── database.py     # SQLAlchemy async engine + session factory
│   │   ├── models/         # SQLAlchemy ORM models
│   │   │   ├── activity_log.py
│   │   │   ├── api_key.py
│   │   │   ├── edit_lock.py
│   │   │   ├── feature.py
│   │   │   ├── group.py    # includes is_implicit, story_system_id
│   │   │   ├── holiday.py  # Shared holiday calendars, entries, team switch, "works this holiday" exceptions
│   │   │   ├── pbi.py      # includes item_type (pbi|bug)
│   │   │   ├── pi.py
│   │   │   ├── project.py
│   │   │   ├── project_state.py  # State List entries (3 per project: feature|story|bug)
│   │   │   ├── session.py
│   │   │   ├── sprint.py
│   │   │   ├── swimline.py
│   │   │   └── user.py     # Role enum: admin|editor|reader
│   │   ├── schemas/        # Pydantic request/response models
│   │   ├── routes/         # API endpoints (one file per resource)
│   │   │   ├── api_keys.py
│   │   │   ├── auth.py
│   │   │   ├── csv_import.py
│   │   │   ├── edit_lock.py
│   │   │   ├── events.py   # SSE stream
│   │   │   ├── features.py
│   │   │   ├── groups.py
│   │   │   ├── holiday_calendars.py  # App-wide holiday calendars + entries, copy year, .ics import/export
│   │   │   ├── team_holidays.py      # Team switch, exceptions, cleanup, PI sprint holiday chips
│   │   │   ├── pbis.py
│   │   │   ├── pis.py
│   │   │   ├── project_states.py  # State Lists: list/create/rename/reorder/guarded delete
│   │   │   ├── projects.py
│   │   │   ├── sprints.py
│   │   │   ├── swimlines.py
│   │   │   ├── test_utils.py  # Only mounted when ALLOW_TEST_RESET=true
│   │   │   └── users.py    # Admin-only user management
│   │   ├── services/       # Business logic
│   │   │   ├── activity.py # Activity log writes
│   │   │   ├── auth.py     # argon2id hashing, sessions, password policy
│   │   │   ├── csv_import.py
│   │   │   ├── effort.py   # Derived effort calculations
│   │   │   ├── events.py   # SSE broadcaster
│   │   │   ├── holidays.py # A team's effective holidays → the capacity engine's holiday seam
│   │   │   ├── project_state.py  # State dedupe, select-or-create, usage checks
│   │   │   ├── users.py    # User CRUD + seed_from_config
│   │   │   └── validation.py
│   │   ├── middleware/
│   │   │   ├── deps.py     # get_current_user, require_admin, require_editor_or_above
│   │   │   └── mcp_activity.py  # Logs MCP-originated requests to activity_log
│   │   └── data/
│   │       └── common-passwords.txt  # 1M password blocklist
│   ├── migrations/         # Alembic migrations
│   ├── tests/              # pytest tests
│   └── pyproject.toml
│
├── frontend/                # React/Vite
│   ├── src/
│   │   ├── main.tsx
│   │   ├── App.tsx         # Shell: header, routing, UserMenu, UserManagementModal
│   │   ├── components/     # UI components (one file each, named export)
│   │   ├── pages/
│   │   │   ├── LoginPage.tsx
│   │   │   ├── ProjectListPage.tsx
│   │   │   ├── BacklogPage.tsx
│   │   │   └── PIBoardPage.tsx
│   │   ├── hooks/          # Custom hooks (data fetching, SSE, edit lock, etc.)
│   │   ├── stores/
│   │   │   ├── authStore.ts    # user, isEditing, isAdmin(), canEdit()
│   │   │   ├── uiStore.ts      # activeModal (navigation lives in the URL)
│   │   │   ├── dragStore.ts    # draggingId, draggingType
│   │   │   ├── toastStore.ts   # toast notifications
│   │   │   └── settingsStore.ts
│   │   ├── routes/         # paths.ts (every URL), AppRoutes.tsx (route table)
│   │   ├── services/       # Typed API client functions (one file per resource)
│   │   ├── types/
│   │   │   ├── api.generated.ts  # Generated from openapi.json — see scripts/openapi.sh
│   │   │   └── index.ts          # Clean domain type aliases
│   │   ├── utils/
│   │   │   ├── csvParser.ts
│   │   │   ├── dates.ts
│   │   │   └── passwordPolicy.ts  # Frontend password validation (mirrors backend)
│   │   └── data/
│   │       └── common-passwords.json  # Blocklist for frontend validation
│   ├── cypress/            # E2E tests
│   └── package.json
│
├── mcp_server/              # MCP server (FastMCP)
│   ├── server.py           # FastMCP app, mounts read_mcp and projects_mcp
│   ├── auth.py             # APIKeyAuthProvider
│   ├── backend.py          # httpx client to the main app
│   ├── config.py
│   ├── lock.py
│   └── tools/
│       ├── read.py         # Read-only MCP tools
│       ├── holidays.py     # Holiday calendar write tools (no calendar delete)
│       └── projects.py     # Write MCP tools (create PI, update project, etc.)
│
├── scripts/
│   ├── create_admin.py     # Interactive tool to generate config/users.json
│   └── sonar.sh
│
├── config/
│   └── users.json.example  # Seed file template with argon2id hash
│
├── spec/
│   ├── specification.md    # Product specification
│   └── design.md           # Architecture and design
│
├── Dockerfile              # Multi-stage: Vite build → Python image
└── docker-compose.yml      # app + mcp-server services
```

---

## Development Workflow

### Backend Setup
```bash
cd backend
python3.14 -m venv venv  # no system 3.14? uv venv --seed -p 3.14 venv (--seed: pylock.sh needs pip)
source venv/bin/activate
pip install -e ".[dev]" -c requirements-lock.txt
cp .env.example .env      # set SECRET_KEY to anything non-default
alembic upgrade head
uvicorn app.main:app --reload   # http://localhost:8000/docs
```

### Frontend Setup
```bash
cd frontend
npm install
npm run dev               # http://localhost:5173
npm run test              # Vitest
npm run test:watch
npm run e2e               # E2E, headless (isolated backend — see below)
npm run e2e:open          # E2E, interactive
```

### API Contract

`frontend/openapi.json` is a checked-in copy of the FastAPI spec, and
`frontend/src/types/api.generated.ts` is generated from it. Neither is produced by
the build, so **after changing any route signature or schema, regenerate both**:

```bash
scripts/openapi.sh          # rewrite both files
scripts/openapi.sh --check  # fail if either is stale (no writes)
```

Skipping this leaves the frontend typed against an API that no longer exists — a new
query parameter simply won't be visible to `tsc`.

### Python Dependencies

`pyproject.toml` says *what* each service needs (`>=` floors); `backend/requirements-lock.txt`
and `mcp_server/requirements-lock.txt` say *which version*. Every install — CI, both
Dockerfiles, local setup — passes the lock as a pip constraint (`-c requirements-lock.txt`),
so all of them get the versions `scripts/check.sh` passed with. Without it a fresh install
takes whatever PyPI has that day, and CI broke that way.

- **Upgrading**: `pip install -U <pkg>` in the venv, run `scripts/check.sh`, then
  `scripts/pylock.sh` to rewrite the locks; commit them together. Dependabot proposes the
  same bumps monthly as PRs.
- **Raising a floor in `pyproject.toml`**: reinstall the venv and rerun `scripts/pylock.sh`,
  or the CI install fails — a lock that contradicts `pyproject.toml` cannot resolve.
- `scripts/pylock.sh --check` reports whether a venv has drifted from its lock.
- The **Canary** workflow (`.github/workflows/canary.yml`, Mondays) installs both services
  *without* the locks and runs `scripts/check.sh`. A red run opens one issue naming what moved
  (`scripts/pydrift.py`); its `next-major` job also lifts the `<N` caps, as a heads-up only.

### Database
- Local dev: `~/.pi-planning/db.sqlite`
- Container: `/data/db.sqlite`
- Migrations: `backend/migrations/versions/` — always create a new migration, never edit existing ones
- Run them with the venv's alembic: `backend/venv/bin/alembic upgrade head`. A system-wide `alembic` (e.g. `/usr/bin/alembic`) brings SQLAlchemy 1.4 and fails on import
- Foreign keys are enforced on every app connection, not in migrations (`docs/adr/0022-sqlite-enforces-foreign-keys.md`)

---

## Coding Standards

### TypeScript (Frontend)
- **Strict mode**: `strict: true` in tsconfig
- **No `any` types**: Use proper interfaces from `src/types/`
- **Named exports**: All components use named exports
- **Props interface**: `interface Props {}` per component

```typescript
interface FeatureCardProps {
  featureId: string
  title: string
  onEdit?: () => void
}

export const FeatureCard: React.FC<FeatureCardProps> = ({ featureId, title, onEdit }) => {
  // ...
}
```

### Python (Backend)
- **Type hints everywhere**
- **Pydantic v2 models** for all request/response bodies
- **SQLAlchemy async**: always `async def`, `await`
- **No raw SQL** except for complex queries (document why)
- **snake_case** for functions/variables, **PascalCase** for classes
- **"Today" is the UTC date**: `utc_today()` from `app/services/clock.py`, never `date.today()`
  or a naive `datetime.now()` — ruff's `DTZ` rules fail `check.sh` on either

```python
async def get_features(session: AsyncSession, project_id: str) -> list[Feature]:
    result = await session.execute(
        select(Feature).where(Feature.project_id == project_id)
    )
    return result.scalars().all()
```

### API Design
- **Base URL**: `/api/v1/`
- **Response format** (standard envelope):
  ```json
  { "data": { /* payload */ }, "meta": { "timestamp": "ISO-8601" } }
  ```
- **Error format**:
  ```json
  { "error": "ERROR_CODE", "message": "Human-readable", "details": {} }
  ```
- **IDs in responses**: Always include both `system_id` and `id` (user_id)

### State Management (Frontend)
- **Server data** → React Query (`useQuery`, `useMutation`)
- **Where the user is** → the URL. Build paths with `paths.*` (`src/routes/paths.ts`), read them
  with `useRoute()`; never assemble a path by hand (see `docs/adr/0014-every-page-has-a-url.md`)
- **UI state** → Zustand (`uiStore`, `dragStore`, `authStore`, `toastStore`)
- **Never** duplicate server state in Zustand
- **Mutations** → `useMutation` from `@/hooks/useMutation`, never React Query's (ESLint refuses it).
  A failed plain `mutate()` gets an app-wide error toast; a `mutateAsync` caller, a `mutate(v, { onError })`
  caller, or a mutation with `meta: { silentError: true }` reports the failure itself
  (`src/services/queryClient.ts`). Error toasts stay until dismissed

---

## Common Tasks

### Add a New API Endpoint

1. **Schema** (`backend/app/schemas/`):
```python
class ThingCreate(BaseModel):
    title: str = Field(..., max_length=255)
    user_id: Optional[int] = Field(None, ge=1, le=999999)
```

2. **Route** (`backend/app/routes/`):
```python
router = APIRouter(prefix="/api/v1/things", tags=["things"])

@router.post("/", status_code=201)
async def create_thing(
    body: ThingCreate,
    db: AsyncSession = Depends(get_session),
    current_user: User = Depends(require_editor_or_above),  # pick correct guard
) -> ThingResponse:
    ...
```

3. **Register** in `backend/app/main.py` — add to the `for _router in [...]` loop.

### Add a New React Component

```typescript
// src/components/MyComponent.tsx
interface Props {
  title: string
  onSubmit: (value: string) => void
}

export const MyComponent: React.FC<Props> = ({ title, onSubmit }) => {
  return <div>{title}</div>
}
```

### Fetch Data with React Query

```typescript
import { useQuery } from '@tanstack/react-query'
import { api } from '@/services/api'

export const useFeatures = (projectId: string) =>
  useQuery({
    queryKey: ['features', projectId],
    queryFn: () => api.get(`/api/v1/projects/${projectId}/features`),
    staleTime: 5 * 60 * 1000,
  })
```

### Edit Lock Flow

**Backend** (`backend/app/routes/edit_lock.py`):
```python
# POST /api/v1/projects/{id}/edit-lock/acquire
async def acquire(project_id: str, db: AsyncSession, user: User = Depends(require_editor_or_above)):
    lock = await db.get(EditLock, project_id)
    if lock and lock.expires_at > datetime.now(timezone.utc):
        raise HTTPException(status_code=409, detail="Already locked")
    ...
```

**Frontend** (via `useEditLock` hook in `src/hooks/useEditLock.ts`):
```typescript
const { acquire, release } = useEditLock(projectId)
```

### Broadcast SSE Event

```python
from app.services.events import broadcaster

await broadcaster.broadcast(project_id, "feature:updated", {...})  # team data: team_channel(team_id)
```

### Database Migration

```bash
cd backend
alembic revision --autogenerate -m "add my new column"
# Review the generated file in migrations/versions/
alembic upgrade head
```

---

## Testing

Full picture — layers, how to run each, and the current gaps — in
[`docs/TESTING.md`](docs/TESTING.md). Generated pass/fail and coverage numbers per
commit in [`docs/TEST-REPORT.md`](docs/TEST-REPORT.md), rewritten by
`scripts/test-report.sh` (run it before cutting a release).

Cutting a release also means updating [`docs/RELEASE-NOTES.md`](docs/RELEASE-NOTES.md),
shown in the app's Release Notes modal. The file's format is stated in its header
comment: `# Unreleased` and `# X.Y.Z — YYYY-MM-DD` are the only level-1 headings,
`### Group` subheadings and nested `- ` bullets go inside, and `Unreleased` is never
shown in the app. Run `scripts/release-notes.sh` — it appends the raw commit subjects
since the last run under `### Commits to triage` in `# Unreleased` (and advances the
file's marker), then edit that section in place: condense related commits into
bullets filed under `### Group` headings, drop internal-only ones, reword into short
user-facing sentences, and delete the `### Commits to triage` heading. When bumping
the `APP_VERSION` ARG in `Dockerfile` and `mcp_server/Dockerfile`, also rename
`# Unreleased` to `# X.Y.Z — <date>` by hand, add a new empty `# Unreleased` above
it, and commit all together.

**Before you call a change done, run `scripts/check.sh`** (~70s). It is the single
definition of "clean" — ruff, mypy `--strict`, the OpenAPI contract check, ESLint,
`tsc` over `src` and every spec, then all three test suites. Add `--with-e2e` for
Cypress (~1 min more, in 4 parallel isolated stacks), or `--quick` for the static checks alone. CI calls this same
script, so if it passes locally it passes there.

Push `main` with `scripts/check.sh --with-e2e && git push`. A clean `--with-e2e` run
on a committed tree writes `.git/check-passed`, and the `pre-push` hook only checks
the pushed commit matches it. It never runs the suite itself, because GitHub drops a
push connection left idle for that long. The hook gates `main` only, and needs
wiring up once per clone: `git config core.hooksPath scripts/hooks`.

### Frontend (Vitest)

```typescript
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { FeatureCard } from '@/components/FeatureCard'

describe('FeatureCard', () => {
  it('displays feature title', () => {
    render(<FeatureCard featureId="f1" title="Auth" />)
    expect(screen.getByText('Auth')).toBeInTheDocument()
  })
})
```

```bash
npm run test              # once
npm run test:watch        # watch
npm run test:coverage     # coverage
```

### Backend (pytest)

```python
import pytest
from httpx import AsyncClient

@pytest.mark.asyncio
async def test_create_feature(client: AsyncClient):
    response = await client.post(
        "/api/v1/projects/{id}/features",
        json={"title": "Auth", "id": 101},
    )
    assert response.status_code == 201
```

```bash
pytest tests/ -v
pytest --cov=app tests/
```

### E2E (Cypress)

```typescript
describe('Create Feature', () => {
  beforeEach(() => {
    cy.resetDb()
    cy.login()
    cy.request('POST', '/api/v1/projects/', { name: 'Backlog Test' })
  })

  it('creates a feature', () => {
    cy.openProject('Backlog Test')   // clicks through, the way a user arrives
    cy.enterEditMode()               // waits until the page is in edit mode
    cy.contains('button', /\+ feature/i).click()
    cy.get('input[name="title"]').type('Authentication')
    cy.get('button[type="submit"]').click()
    cy.contains('Authentication').should('be.visible')
  })
})
```

Specs select by accessible name, role and label — the app has almost no
`data-testid` attributes (`backlog-panel` and `backlog-list` are the exceptions,
added so E2E can tell the backlog column apart from the board).

```bash
npm run e2e                                      # whole suite, headless, one stack (~4.5 min)
scripts/e2e.sh --parallel 4                      # four isolated stacks (~1 min)
npm run e2e:open                                 # interactive runner
npm run e2e -- --spec cypress/e2e/backlog.cy.ts  # one spec
```

⚠️ **Never point Cypress at your own dev server.** The suite calls
`POST /api/v1/test/reset`, which deletes every project, feature, PBI and PI in the
database. `scripts/e2e.sh` exists so that can't happen: it starts a throwaway
backend on :8901 with its own SQLite file and `ALLOW_TEST_RESET=true`, a production
build of the frontend served on :5901 and proxying to it (`vite preview`; `--open` uses
the dev server), seeds `testuser` and `testuser2`, runs the suite,
then tears it all down. `cypress:run` / `cypress:open` are aliases of it.

Three things the specs must respect, all consequences of how the app works:

1. **Every page has a URL** (ADR 0014), so `cy.location('pathname')` can be asserted
   on and `cy.reload()` stays on the page. URLs carry `system_id`s, which a UI journey
   rarely knows, so reach pages by clicking — `cy.openProject(name)` / `cy.openPI(name)`
   / `cy.openTeam(name)` — and `cy.visit()` a path only when the spec created the ids
   over the API (`routing.cy.ts`).
2. **Enter edit mode with `cy.enterEditMode()`.** `isEditing` follows the lock
   (ADR 0015), but an API acquire reaches an open page only when its lock status
   refetches — until then every write control is disabled and drag-and-drop drops
   are no-ops. `enterEditMode` clicks and waits for "You • Editor".
3. **Match action labels exactly.** Item names collide with button labels — a
   project called "To Delete" is matched by `contains('button', 'Delete')`, and a PI
   called "Export PI" by `contains('button', 'Export')`. Use anchored regexes
   (`/^Delete$/`) and scope modal actions with `cy.get('[role="dialog"]')`.

If Cypress dies with `bad option: --no-sandbox`, `ELECTRON_RUN_AS_NODE=1` is set in
your environment; `scripts/e2e.sh` already unsets it.

---

## Important Notes

### ⚠️ Do NOT
- Expose `system_id` in UI
- Use `bcrypt` — password hashing is **argon2id** (`argon2-cffi`)
- Store plain-text passwords anywhere
- Skip RBAC guards on new endpoints — every route must call `get_current_user`, `require_editor_or_above`, or `require_admin`
- Give MCP a delete for a container — project, PI, feature, swimlane, team, member. Agents delete leaves only (a PBI, a group, an event, an absence…); the rest is a human act in the web UI (see `docs/adr/0021-the-board-tray-takes-whole-features-and-mcp-deletes-only-leaves.md`, `spec/teams.md` §8.2.6). `mcp_server/tests/test_contract.py` pins the list
- Duplicate server state in Zustand
- Let CSV import place anything on the board except through an `Iteration Path` that exactly matches a PI/sprint `iteration_path`, or move anything *to* the backlog, create a PI, or touch named groups, split features or closed PIs. One exception: a feature the CSV moves to another PI loses all its groups, named ones included, and the review must name each one (see `docs/adr/0007-csv-import-places-by-explicit-iteration-paths.md`)
- Let a CSV file with **no** `State` column clear anyone's States (blank cell clears; absent column changes nothing)
- Let the CSV import create or update an item whose parent is missing or wrong — no "Unassigned" fallback. Such rows are set aside and reported for fixing at the source (see `docs/adr/0017-the-csv-import-refuses-parentless-items.md`)
- Copy public holidays into per-member absences — they live in shared holiday calendars that teams enable, so one copy serves every team and new members get them (see `docs/adr/0008-public-holidays-live-in-shared-calendars.md`). Holidays and absences union in the capacity engine; a holiday wins where they overlap
- Read an empty `team_project_allocation_members` list as "the whole team" — the version's `all_members` says that. Scoped-to-nobody is a real state worth 0 PD, and deleting a member or project clears their scope rows by hand, with the foreign keys as backstop (see `docs/adr/0009-an-assignment-can-count-only-some-members.md`)
- Edit a team's project allocation in place across dates, or treat the first project as the team's calendar — allocations are dated versions inside the assignment's period, and the calendar is made of the sprints of the projects served on each date (see `docs/adr/0020-a-team-assignment-has-a-period-and-dated-allocations.md`)
- Assume a project has one team, or write `sprints.available` directly on a project teams serve — a project has up to 12 teams, each with its own Available per sprint (`sprint_team_available`), and `sprints.available` is their stored sum, written only through `services/sprint_available.py`. Push preview and apply name their team (see `docs/adr/0028-a-project-has-several-teams-and-available-is-per-team.md`)
- Let a form or an MCP call set the team of an item that has an Area Path, or compute a team's figures without the owner rule — the owner is the item's `team_id`, else its feature's, else the project's default team; area path rules on the assignment set it for items with an Area Path, applied by CSV import, a rule change and a snapshot restore, each previewed (see `docs/adr/0027-items-have-an-owning-team-set-by-area-path.md`)
- Colour a card by anything but its owning team, or work that colour out in a component — strip, dot and label come from `ownerMark` over `useOwnerTeam`/`useOwnerLookup`, and the name goes with the colour (tooltip, accessible description). The board's filter dims cards, never hides them (see `docs/adr/0029-cards-show-their-owning-team-and-the-pi-board-has-filters.md`)
- Change the team palette in one place — the `TeamColor` literal (`backend/app/schemas/team.py`), `mcp_server/tools/teams.py`, `teamColors.ts` and the `--team-*` tokens in `styles/global.css` must agree, and a token's value changes only with the contrast and colour-vision checks noted beside it (ADR 0016, ADR 0029)
- Pair two projects' sprints by index — sprint alignment pairs them by date: on days a team serves both, overlapping sprints must have identical dates, whatever their numbers or the increments' lengths (see `docs/adr/0025-sprint-alignment-compares-dates-not-indices.md`)
- Assume a PI has five sprints, or count its sprints from anything but its sprint rows — a project's cadence (1–26 sprints, a sprint length, the increment's name) is a default for new PIs; sprints are appended, the last one removed in a draft only, and an index is checked with `require_sprint_index`. The increment's name is display only: user-facing text takes it from `useIncrementTerm` (frontend) or `term_of`/`pi_term` (backend), while routes, error codes, MCP tool names and CSV columns keep saying PI (see `docs/adr/0026-a-project-chooses-its-cadence-and-the-sprint-rows-are-the-truth.md`)
- Let an *item* write create a State List entry — feature/PBI writes take `state_id` only, and MCP rejects unknown names there. Vocabulary is created deliberately: by CSV import, in the States editor, or via the MCP `create_state` tool (see `docs/adr/0003-states-are-managed-explicitly.md`)
- Version something by date without the dated-version rules: start date only, one version per date, a delete hands its days to the previous version, the earliest is undeletable, and every change is previewed. Reuse `services/dated_versions.py`, `VersionsDrawer` and `ChangeEffect` (see `docs/adr/0019-dated-versions-are-managed-as-a-history.md`)
- Allow multiple PIs in `in_progress` state
- Allow undelete/trash (deletions are permanent)
- Commit `.env` or `config/users.json` (contains secrets/hashes)
- Edit existing Alembic migration files — always create a new one
- Turn off SQLite's foreign-key enforcement, or open an engine without `enforce_foreign_keys()` (Alembic's excepted), or write a fixture that points at rows it did not create. Deletes still remove what they take by hand; the database is the backstop (see `docs/adr/0022-sqlite-enforces-foreign-keys.md`)

### ✅ Do
- Include both `system_id` and `id` (user_id) in API responses
- Use `require_editor_or_above` (not just `get_current_user`) for any write operation
- Use `require_admin` for user management and API key admin endpoints
- Use `selectinload` for eager-loading SQLAlchemy relationships (avoid N+1)
- Broadcast SSE events after any state-changing operation
- Log write operations to `activity_log` for MCP-originated requests (handled automatically by `MCPActivityMiddleware`)
- Test: create → edit → move → delete flows end-to-end
- Validate user IDs (1–999,999 range, uniqueness per project)
- Handle edit lock 409 errors gracefully in the frontend

### 🔄 Common Workflows
1. **Create Feature** → Create PBIs → Move to PI → Create Groups → Assign to Sprints
2. **Edit Lock Request** → User edits → Auto-save on each action → Release lock
3. **Read-only User** → Sees live updates via SSE → Waits for editor → Requests lock
4. **MCP agent** → Authenticates with API key → Backend validates service JWT → Acts as named user
5. **New user account** → Admin uses UI (User Management modal) or `scripts/create_admin.py` for first boot

---

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `SECRET_KEY` | `change-me` | **Required.** Session signing key — app refuses to start with the default |
| `DATABASE_URL` | `sqlite+aiosqlite:////data/db.sqlite` | SQLite path |
| `ALLOWED_ORIGINS` | `http://localhost:5173` | CORS origins (comma-separated) |
| `USERS_FILE` | `/config/users.json` | One-time user seed file (read only when DB is empty) |
| `RELEASE_NOTES_FILE` | `../docs/RELEASE-NOTES.md` (`/app/docs/RELEASE-NOTES.md` in the container) | Release Notes modal content — served empty if missing |
| `MCP_SIGNING_SECRET` | `""` | Shared HS256 secret between app and MCP server |
| `ALLOW_TEST_RESET` | `false` | Mounts `/test/reset` endpoint — **never true in prod** |
| `DEBUG` | `false` | FastAPI debug mode |

---

## MCP Server

The `mcp_server/` directory is a separate FastMCP service that exposes PI Planning operations to Claude and other MCP clients.

- **Auth**: MCP clients authenticate with API keys (managed in the app's API Keys UI tab)
- **Backend calls**: MCP server calls the main app using a short-lived HS256 JWT (`MCP_SIGNING_SECRET`) + `X-MCP-Actor` header to impersonate the human user
- **Activity logging**: `MCPActivityMiddleware` records all MCP-originated write operations to `activity_logs`
- **Tools**: Read tools (`read_mcp`) and write tools (`projects_mcp`) — see `mcp_server/tools/`
- **Port**: 8010 (configurable via `PORT` env var)

---

## Debugging

```bash
# API docs and interactive testing
open http://localhost:8000/docs

# Health check
curl http://localhost:8000/health

# Tail logs (Docker)
docker compose logs -f app
docker compose logs -f mcp-server

# SQLite (local)
sqlite3 ~/.pi-planning/db.sqlite ".tables"
```

### Common Issues
- **`SECRET_KEY` not set**: App refuses to start — set a real value in `.env`
- **"Already locked" (409)**: Another user holds the edit lock — show "locked by X" in UI
- **Missing SSE updates**: Check `EventSource` connection in browser Network tab
- **Duplicate user_id (409)**: DB unique constraint — show error dialog in UI
- **MCP JWT rejected**: Check that `MCP_SIGNING_SECRET` matches on both services
