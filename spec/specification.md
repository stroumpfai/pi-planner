# PI Planning Application — Product Specification (Phase 1 MVP)

## Vision

A single-tenant web-based application supporting a team's PI (Program Increment) planning and roadmap management. Enables creation and management of Features and PBIs with minimal training. Only one user can edit at a time; others access in read-only mode.

---

## 1. Authentication & Access Control

### 1.1 Authentication

- **Login required** to access the application
- **Single-tenant**: All team members login to the same workspace
- **Credentials**: Username and password (stored hashed in database)
- **Session management**:
  - Session expires after 1 hour of inactivity
  - "Remember me" checkbox persists session for 30 days (optional)
  - Logout clears session
- **User profile**: Username (required, unique), display name (optional)
- **No registration**: Admin creates user accounts (Phase 2)

### 1.2 Edit Mode Lock (Single-Writer Pattern)

- **Only one user can edit at a time**
- **Read-only users**: See live updates, cannot modify
- **Acquiring edit lock**:
  - User clicks "Request Edit Mode" button
  - Server grants lock immediately (no queuing)
  - Edit indicator shows "You • Editor" (green dot)
- **Lock timeout**: 30 minutes of inactivity
  - Auto-save triggered before release
  - Lock released; other users see "Edit mode available"
- **Lock release**: User clicks "Release Edit Mode", or 30 minutes pass without input. Logging out or closing the tab does not release it (see `docs/adr/0015-edit-mode-follows-the-lock.md`)
- **Browser crash/close**: No heartbeat comes, so the lock lapses 30 minutes after the last keepalive, like an idle one
- **Heartbeat**: Client sends ping every 1 minute to reset timeout, but only while the editor is active (input in the tab since the last ping). In the last 2 minutes an idle editor sees a countdown with "Keep editing" and "Release now" (see `docs/adr/0018-the-heartbeat-beats-only-for-an-active-editor.md`)
- **Read-only indicator**: Amber banner: `[Username] is editing · Read-only for you`

### 1.3 Access Control

Every user has one role, enforced by every API endpoint:

| Role | Can do |
|------|--------|
| `admin` | Everything an editor can, plus deleting a project, managing users and managing API keys |
| `editor` | Every write: projects, features, PBIs, PIs, groups, teams, snapshots… except deleting a project |
| `reader` | View everything, change nothing |

- **Whole-project changes respect the edit lock**: renaming or deleting a project and restoring a
  snapshot are refused while someone else holds its lock, like every other write to it.
- **IDs stay in their project**: a write may only name PIs, swimlanes and groups of the item's own
  project; an ID from another project is answered as not found.
- **Deleting a user deletes their API keys**, so a later account with the same username cannot use
  them. Their activity log entries stay.
- Project-level permissions remain out of scope.

---

## 2. Data Model

### 2.1 Core Entities

#### Feature
- **System ID** (`system_id`): Internal UUID primary key, never shown to users
- **User ID** (`user_id`): Optional integer 1–999,999, user-visible, editable anytime, unique per project
- **Title**: Required, max 255 characters
- **Description**: Optional, plain text only, max 2000 characters
- **Effort**: Optional, positive integer story points
- **Location**: `backlog` or `{piId, swimlaneId}`
- **Timestamps**: `created_at`, `modified_at`

#### PBI (Product Backlog Item)
- **System ID** (`system_id`): Internal UUID primary key
- **User ID** (`user_id`): Optional integer 1–999,999, unique per project (shared namespace with Features)
- **Title**: Required, max 255 characters
- **Description**: Optional, plain text only, max 2000 characters
- **Effort**: Optional, positive integer story points
- **Item type**: `pbi` or `bug`
- **Parent Feature System ID**: Required FK to `features.system_id`
- **Location**: `backlog` or `{piId, swimlaneId, groupId}`
- **Timestamps**: `created_at`, `modified_at`

#### PI (Program Increment)
- **System ID**: UUID
- **Name**: Required, max 100 characters (e.g., "Q2-2026")
- **State**: `draft` | `in_progress` | `closed`
- **Start/End Date**: Informational only
- **Sprints**: 1 to 26 per PI, indexed 0 … n-1 without gaps, each with capacity and optional
  dates. A new PI gets the project's *sprints per increment*; afterwards sprints are added at
  the end or, in a draft, the last one removed (§4.1, ADR 0026)

#### Swimlane
- **System ID**: UUID
- **Name**: User-provided, required, max 100 chars, unique per PI
- **PI ID**: FK to parent PI
- **Order index**: Determines visual order, reorderable

#### Group
- **System ID**: UUID
- **Name**: User-provided, required, max 100 chars, unique per swimlane (or auto-generated for implicit groups)
- **Feature ID**: Single Feature (all PBIs in group must belong to same Feature)
- **Sprint Index**: an index of the PI's sprints, or empty (unscheduled)
- **Swimlane ID**: FK to parent swimlane
- **`is_implicit`**: Boolean — `true` when auto-created by direct story placement

#### Project
- **System ID**: UUID
- **Name**: Required, unique per tenant, max 100 chars
- **Cadence** (ADR 0026), a default for new PIs only; changing it never changes an existing PI:
  - **Sprints per increment**: 1–26, default 5
  - **Sprint length**: 1–6 weeks, or none. It fills in a new PI's sprint dates from its start
    date; existing dates are never moved
  - **Increment name**: singular and plural (presets PI, Quarter, Semester, Cycle, Release,
    Increment, or custom, up to 20 characters each), default "PI". Display only: the screens,
    error messages, reports, dashboard and PNG use it; the API, MCP tool names, CSV columns and
    export format keep saying PI

### 2.2 Dual-ID System

Every Feature and PBI has two identifiers:

| Aspect | System ID | User ID |
|--------|-----------|---------|
| Primary key | Yes | No |
| DB FK references | All | None |
| User-visible | No | Yes |
| Mutable | No | Yes |
| Required | Yes | No (nullable) |
| Scope | Global | Per project |
| Format | UUID | Integer 1–999,999 |

- **Display**: `[101] Feature Title` when user_id is set; blank otherwise
- **API calls**: Always use `system_id` in URLs and relationships
- **Uniqueness**: Features and PBIs share the user_id namespace per project

### 2.3 Data Constraints

- User IDs: Optional, 1–999,999, unique per project across Features and PBIs combined
- Effort: Positive integer if provided
- Swimlane names: Unique within a PI
- Group names: Unique within a swimlane
- Only one PI can be `in_progress` at a time
- A Feature can only appear in one swimlane at a time
- Groups contain PBIs from one Feature only
- PBIs can only be in one group at a time

---

## 3. Backlog Area

### 3.1 Structure

- Simple list view: Features (expandable to show child PBIs)
- No grouping or swimlanes in backlog
- PBIs only grouped when moved to a PI

### 3.2 Item Management

#### Create Feature
- Mandatory: Title
- Optional: Description (plain text), Effort, User ID (1–999,999)
- Feature created in backlog

#### Create PBI
- Select parent Feature first
- Mandatory: Title
- Optional: Description, Effort, User ID, Item type (PBI/Bug)
- PBI added to parent Feature in backlog

#### Edit Items
- Editable fields: Title, Description, Effort, User ID (can be changed or cleared)
- Changing user ID validates uniqueness in project
- Requires edit lock; auto-saved on completion

#### Delete Items
- Requires confirmation dialog
- **Delete Feature**: Cascades to all child PBIs; removes Feature from any PI swimlane; deletes all its groups
- **Delete PBI**: Removed from group; if group becomes empty, group is deleted
- Deletions are **permanent** (no undo)

#### Move to PI
- Drag Feature from backlog to a PI swimlane (feature zone)
- All child PBIs remain ungrouped in feature zone initially

#### Return to Backlog
- Drag Feature from PI swimlane back to backlog
- All groups in sprint columns **silently deleted**
- PBIs return to ungrouped state

### 3.3 Text Format

- **Plain text only** (Phase 1)
- Line breaks preserved
- Max 2000 characters per description

### 3.4 Display & Sorting

- **Default sort**: By creation date (newest first)
- **Alternative sort**: By name (A-Z)
- Preference stored in localStorage
- Search deferred to Phase 2

---

## 4. PI Planning

### 4.1 PI Lifecycle

- States: **Draft → In Progress → Closed**
- Can move backwards: In Progress ↔ Draft, Closed ↔ In Progress (requires confirmation)
- **Closed PIs**: Read-only (no modifications)
- **Only one PI can be "In Progress"** at a time; transitioning a new PI auto-closes the previous one (requires confirmation)
- Multiple Draft PIs allowed
- **Sprints of a PI** (ADR 0026): *Edit PI* adds a sprint at the end (draft or in progress, up
  to 26) and removes the last one (draft only, never the only sprint). The removal is previewed:
  groups placed in that sprint are named, then become unscheduled in their swimlane, shown
  under their feature card. With a sprint length set, *Fill sprint dates from the start date*
  rewrites the rows in the form; nothing is saved until Save
- **A group past a PI's last sprint** — after moving or carrying its feature to a shorter PI,
  restoring a snapshot or importing a project — becomes unscheduled, and the user is told which
- **Starting a PI saves its plan**: Draft → In Progress stores the effort placed per sprint
  and the team's forecast, with a project snapshot of the items. *Save plan again* replaces it
  mid-PI; only the latest save is kept. See [`pi-plan-baseline.md`](pi-plan-baseline.md)

### 4.2 PI Board Structure

#### PI Header
- Shows: Name, State, Date range
- Actions (edit mode): state transition buttons, edit PI details
- **Toolbox** menu, for every role: *Planning › PI forecast…* (the forecast against the plan,
  sprint by sprint, and what was done; [`pi-plan-baseline.md`](pi-plan-baseline.md) §2) and
  *Export › CSV file, PNG image…, Reports…* (the PNG layouts, the Forecast one included, and the
  dialog: [`png-export.md`](png-export.md))
- **Filter**, for every role: one menu with seven groups (ADR 0029)
  - **Team** (each serving team, No team; only on a project teams serve), **State** (Not
    started, In progress, Done, No state — the State categories), **Committed** (Yes, No),
    **Type** (PBI, Bug), **At risk** (a story not done in a sprint that ended before today;
    once the PI's last sprint has ended, every story not done, placed or not), **Placement** (To place, All placed), **Carried over** (a feature continuing one
    from an earlier PI, and its stories)
  - Values of one group are ORed, groups are ANDed. Type, Committed and At risk test
    stories; Placement and Carried over test features. A feature's row is lit when the
    feature or one of its stories matches
  - Cards that do not match are dimmed, never hidden, on the board and in the backlog
    column; they still open and drag. A card must also pass the board's find to be lit.
    Sprint headers and capacity bars keep counting everything
  - Each active group is a chip beside the button; its name lists its values, its ×
    removes the group. Beside them: how many stories match, and Clear. When the chips do
    not fit the row they move into the menu, under "Active"; when the count does not fit
    either, it and Clear move there too. The button keeps the number of selected values
  - The selection is kept per PI in the browser; it is not in the URL

#### Sprint Column Headers (one column per sprint of the PI)
- Sprint number and date range
- **Capacity**: User-set story points
- **Total effort**: Sum of all group efforts (derived)
- **Utilization bar**: `[used]/[capacity]pts [%]`
  - Gray (< 85%), Amber (85–100%), Red (> 100%)

#### Feature Zone
- Fixed width ~90–110px
- Shows Features placed in swimlane with ungrouped PBIs
- Drop target for Features from backlog
- **Owner strip**: the left strip of a feature card, a story card and a group card is
  the colour of the team that owns it (`spec/teams.md` §6.1); a dashed grey strip means
  no team. A group card takes its feature's team and marks each story another team owns
  with a dot in that team's colour. The team's name is in the tooltip. Cards are not
  coloured by feature
- A feature card handles like a story card: a click on its header opens the
  feature (read-only for readers and in a closed PI), a press held and moved
  drags it; Enter opens it and Space picks it up. It has no separate Edit or
  View-details button. Its "also in" links, "▸ PBIs" toggle and "← Backlog"
  keep their own clicks
- A feature's PBIs and bugs (under "▸ PBIs") are story cards, as in a sprint
  cell, with the same state icon, Bug badge and effort: a click opens one
  (read-only for readers), a drag moves it to a sprint or the tray; Enter opens
  it and Space picks it up. Only the checkbox beside a card selects it for
  "+ Group" and "→ Move to PI". A planned story is greyed and cannot be selected
  or dragged, but still opens.
- "Hide placed stories" (user menu, per browser, on by default) lists only the
  stories still to place: a story slides out of its feature's list when placed
  in a sprint and back in when unplanned (no motion with reduced motion asked
  for), and the list reads "All PBIs placed" once none is left. Off, placed
  stories stay listed, greyed.
- The toggle counts what is left whatever the setting: "▸ 3 to place",
  "▸ All placed" once every story is placed (beside the header's ✓), or
  "▸ No PBIs" for a feature without stories. The
  feature's effort badge stays the total of all its stories, placed or not.
- A story ticked and then placed is no longer counted by "+ Group" or
  "→ Move to PI".
- The Backlog page lists a feature's stories as the same cards: a click opens
  one, and in edit mode a Delete button sits beside it. A click on a feature's
  title there opens the feature, the same way. Feature rows and story cards there
  carry the owner strip too.

#### Backlog Column
- Lists the project's backlog features (with search), to drag onto a swimlane
- A feature card there handles like one on the board: a click on its title
  opens the feature (read-only for readers), a press held and moved drags it
  onto a swimlane; Enter opens it and Space picks it up
- Its effort is the same purple badge as on the board, right-aligned beside
  the title
- The card has the board's feature card layout: the same frame, type size and
  owner strip. It keeps its own action row
- A toggle under the title counts its children ("▸ 3 PBIs · 1 bug", or
  "No PBIs") and lists them as story cards, so a feature's content can be
  checked without placing it. A click opens one (read-only for readers); they
  neither drag nor select, the feature being in no PI
- 288 px wide by default; the board's sprint columns share what remains. Its
  right edge resizes it (drag, or ← / → in 8 px steps) between 192 and 576 px,
  and a double-click puts it back to 288 px. The width is kept per browser, as
  is the board's feature column's (120–480 px, default 192 px, whose edge also
  resets on a double-click)

#### Action Tray
Dragging an item to the bottom edge of the board, under its middle, raises a
tray of drop targets (ADR 0021). The tray (and the rail kept visible by "Keep
action rail visible") takes the middle 60% of the board's width, never less than
440 px. The bottom corners either side stay board: a feature dragged there
auto-scrolls the board down to the lanes below, and they read "Scroll" while it
is dragged. Its targets depend on what is dragged:

| Dragged | Targets |
|---|---|
| Story or group card from a sprint | Return to feature zone · Next PI… · Delete… |
| Feature card | Backlog · Next PI… · Delete… |
| PBI or bug from the feature zone (unplanned only) | Next PI… · Delete… |

- **Next PI… on a feature** lists every story. Unplanned, unfinished ones are ticked; a done one can be ticked; planned ones (in a sprint or a group) stay and cannot be ticked. What goes becomes a continuation in the target PI, or the feature moves when nothing stays.
- **Work only moves forward along a feature's continuations.** Next PI…, → Move to PI and placing a feature on a board refuse a PI that holds an earlier part of the same feature or starts before one, and a PI that holds a later part or starts after one (`LINEAGE_ORDER`). The dialogs leave such PIs out, and on a continuation they say that cancelling it is how its stories go back. Splitting one feature twice into the same later PI stays allowed.
- **The target swimline**, in Next PI… and in → Move to PI, defaults to the target PI's swimline named like the one the work leaves. When it has none — a later PI is often still empty — "+ New swimline…" is preselected with that name, which can be edited; the dialog refuses a name the PI already has. The swimline is created in the same request as the move, so a refused move leaves no empty lane behind.
- **Delete… on a feature** names its stories and cards, and warns about each continuation in a later PI, which is deleted with it. It starts on Cancel.
- A planned PBI is not draggable from the feature zone; it moves or is deleted with its card.
- One item per drag; the feature card's checkbox selection keeps its own buttons.

#### Swimlanes
- Span entire PI (Feature zone + every sprint column)
- **Header** (collapsible): name, feature count, capacity bar, context menu (rename, delete, reorder)
- **Body**: Feature zone + sprint columns with groups

### 4.3 Swimlane Management

- **Reorder**: Drag swimlane header up/down, or use "Move up"/"Move down" in context menu
- **Reorder allowed**: Draft and In Progress states only
- **Delete empty swimlane**: No confirmation
- **Delete non-empty swimlane**: Requires confirmation; Features return to backlog; groups deleted

### 4.4 Grouping & Sprint Assignment

#### Create Group
1. Multi-select PBIs from same Feature (checkbox or Ctrl+click)
2. "Create Group" action → enter group name (required, max 100 chars).
   A group is never created empty: the action is offered only once at least
   one story is ticked, and the API (and MCP `create_group`) refuses a group
   without stories (422) or with an unknown story id (400 `PBI_NOT_FOUND`)
3. Group appears in Feature zone (unassigned)
4. User drags group to a sprint column

#### Group Operations
- **Edit**: Rename, reorder PBIs within group, move PBIs between groups
- **Assign to sprint**: Drag to sprint column
- **Move between sprints**: Drag to different sprint column (same swimlane only)
- **Ungroup**: PBIs return to feature zone ungrouped; group deleted (not allowed in Closed PI)
- **Delete**: Group deleted; PBIs return to feature zone ungrouped (no confirmation)

### 4.5 Direct Story Placement in Sprints

Stories (PBIs/Bugs) can be dragged directly from the feature zone into a sprint column without creating a named group first.

#### Implicit Groups
- System auto-creates an **implicit group** wrapping the single story
- Renders with the story's title as the header
- Behaves identically to named groups in all other respects
- User can rename it → it becomes a regular named group (`is_implicit = false`)
- One implicit group per directly-placed story; no auto-aggregation

#### Constraints
- Source story must be ungrouped (in feature zone)
- Parent feature must be in the PI (not backlog)
- Drop target must be a sprint column within the feature's own swimlane
- Cross-swimlane placement not allowed

#### Merge
- Story from implicit group can be dragged into a named group (implicit group auto-deleted when empty)
- Merging into another implicit group requires renaming the target first

### 4.6 Effort & Capacity Tracking

- **Group effort** = sum of child PBI efforts (blank = 0)
- **Feature zone effort** = sum of ungrouped PBI efforts
- **Swimlane effort** = sum of all group efforts across all sprints
- **Sprint effort** = sum of all group efforts in that sprint (across all swimlanes)
- **PI total effort** = sum of all group efforts
- **PI total capacity** = sum of all sprint capacities

Sprint capacity: Set by clicking sprint header (integer, required, positive)

---

## 5. Item Movement & Drag-and-Drop

### 5.1 Movement Table

| What | From | To | Result |
|------|------|----|--------|
| Feature | Backlog | Swimlane feature zone | Feature placed in swimlane |
| Feature | Feature zone | Different swimlane | Feature moves swimlane |
| Feature | Feature zone | Backlog | Returns to backlog; all groups deleted |
| Group (named or implicit) | Feature zone | Sprint column | Group assigned to sprint |
| Group | Sprint column | Different sprint (same swimlane) | Group moves sprint |
| Story | Feature zone | Sprint column | Implicit group created (direct placement) |
| PBI | Within group | Reorder | PBI position changes |
| PBI | Group A | Group B (same feature) | PBI moves group |
| Swimlane | Position N | Position N' | Swimlane reordered |

### 5.2 Visual Feedback

- Source: dimmed ghost
- Valid drop targets: accent border highlight + "Drop here"
- Invalid targets: dimmed, no highlight
- Escape key cancels drag
- Auto-scroll near viewport edge

### 5.3 Constraints

- Feature in one swimlane at a time only
- Groups in one sprint at a time only
- PBIs in one group at a time (or ungrouped)
- PBIs in a group must come from same Feature

---

## 6. Multi-select & Batch Operations

- **Selection**: Checkbox or Ctrl+Click (Cmd+Click on Mac)
- **Selectable**: Features, PBIs, Groups (not swimlanes)
- Selected items highlighted with accent background
- **Batch actions**: Delete selected (with confirmation), Move to PI, Create group (from PBIs of same Feature)

---

## 7. UI/UX Interactions

### 7.1 Confirmation Dialogs Required

| Action | Confirmation |
|--------|-------------|
| Delete Feature (with PBIs) | Yes |
| Delete swimlane (with content) | Yes — "Content will return to backlog" |
| Delete PBI | Yes |
| Delete group | No |
| Move Feature to backlog | No |
| Move group to different sprint | No |
| Transition PI state (Draft ↔ In Progress) | Yes |
| Close PI | Yes — "PI will become read-only" |

### 7.2 Edit Indicator

- **You are editing**: "You • Editor" (green dot)
- **Someone else editing**: Amber banner: `[Username] is editing · Read-only for you` + expiry countdown
- **Available**: "🔓 Request Edit Mode" button
- Banner dismissible (doesn't affect lock state)

---

## 8. Data Persistence & Export

### 8.1 Auto-save

- Trigger: Every user action (create, edit, delete, move)
- Debounce: 100ms
- Optimistic updates: UI updates before server response
- Save indicator: Brief checkmark at bottom-right (disappears after 2 seconds)

### 8.2 Edit Lock Timeout Behavior

- **On 30-min inactivity**: auto-save → lock released → notification: "Edit session expired. Save completed. Read-only mode."

### 8.3 Project Export

- **Format**: JSON
- **Scope**: All PIs (including closed), swimlanes, backlog items, all Features and PBIs, metadata
- **Trigger**: "Export Project" button
- **Output**: Browser downloads `[ProjectName]_[Date].json`
- **No user data**: No usernames, edit history, or access logs included

### 8.4 Project Import (Phase 2)

- Creates new project (no overwriting existing)

---

## 9. CSV Import

### 9.1 Entry Point

"Import CSV" button in the backlog view (requires edit access). Imports into the currently open project.

### 9.2 CSV Format

Expected columns (any order): `State`, `ID`, `Work Item Type`, `Title 1`, `Title 2` (and `Title 3` when the export includes Epics), `Effort`, `Parent`, and optionally `Iteration Path`, `Committed`, `Area Path`, `State Change Date`

Both Azure DevOps tree-query exports are accepted: with or without `Epic` rows.

| CSV value | Application entity |
|-----------|-------------------|
| `Feature` | Feature |
| `Product Backlog Item` | PBI |
| `Bug` | Bug (story with `item_type = bug`) |
| `Epic` | Not an entity — its title is stored on the features whose `Parent` names it |

### 9.3 Import Rules

- **Row filtering**: Rows where `State = Removed` are silently discarded
- **Title resolution**: the deepest non-empty `Title N` column (a tree query writes each title at the item's depth)
- **Azure DevOps fields**: a feature's Epic (`Parent` ID + the Epic row's title), Area Path, a story's Committed flag and State Change Date are stored and shown read-only. A missing column changes nothing; a blank cell clears
- **Effort**: Blank or `0` → null; positive integer → stored as-is; non-numeric → validation error
- **Parent column**: required — a story's `Parent` is its feature, a feature's is its Epic.
  A file without it is refused
- **Parent format**: the cell must start with the parent's ID, optionally `#`-prefixed and
  optionally followed by its title (`101`, `#101`, `101: Auth`, `101 - Auth` all read as 101).
  A blank cell means no parent. Anything else — a cell holding only a title, or an ID out of
  the 1–999,999 range — is a validation error
- **Parent resolution**: a story's `Parent` is matched first against the Feature rows in the
  file, then against Features already in the project. A partial export — this sprint's new
  stories, with no Feature rows at all — therefore links correctly
- **Items without a parent** (ADR 0017): a story or bug whose `Parent` is blank, matches
  nothing, or names an Epic or a story, and a feature with no Epic (or a feature or story as
  its parent), is **not imported**: nothing is created, and an item already in the project
  is not updated. The review and the summary list each one with its reason and a link to the
  tracker, and the list can be copied as IDs or downloaded as CSV. The PO fixes them at the
  source and imports again. A story under a set-aside new feature waits with it; a story
  under an existing feature whose row waits still imports
- **"Unassigned" placeholders** left by earlier versions are flagged (`is_placeholder`). A
  story in one moves to the feature the file names automatically, and an emptied
  placeholder is deleted
- **Duplicate IDs** (user_id already exists in project): existing item is **updated** (title,
  effort and type overwritten)
- **Changed type**: an ID the project holds as a story arriving as a `Feature` is a
  *promotion* — reported in the preview and applied only if the user opts in, which deletes
  the story (taking any sprint placement) and creates a Feature carrying its ID, title and
  description. State does not carry across: Features draw from a different State List, so
  the new Feature takes whatever the file's `State` column says, or none. The reverse — a
  Feature arriving as a story — is reported but **never** applied automatically, because a
  Feature can hold stories, groups and continuations with nowhere to go. A type change that
  is not applied leaves the item untouched and skips the row, so it can never put one
  business ID on two items
- **Changed Parent**: a story whose `Parent` names a different Feature than the one holding it
  is reported in the preview and moved only if the user opts in. A Feature in the same
  continuation lineage is not a change — that split was made on the board and the CSV cannot
  express it. Applying a move takes the story out of its group and onto the new parent's PI
  and swimlane; declining leaves it where planning put it and reports the divergence

- **Iteration placement** (opt-out, ticked by default): an `Iteration Path` matching the
  iteration path set on a PI or sprint places the item there. Only an exact match (after
  normalising case and separators) places anything; a blank or unmatched cell leaves existing
  items where they are and new items in the backlog, and nothing is ever moved *to* the backlog.
  Features are placed first; a feature new to a PI lands in its **Needs Swimlane** lane (created
  on demand), and one moving between PIs keeps a same-named lane and loses its sprint groups.
  A story stays in its feature's PI, and only directly placed stories change sprint — named
  groups, split features and closed PIs are left alone. No PI is created. Full rules:
  `docs/csv-import-logic.md`, `docs/adr/0007-csv-import-places-by-explicit-iteration-paths.md`

### 9.4 Validation (All-or-Nothing)

Import is atomic: any validation error cancels the entire import. User sees all errors before confirming.

| Rule | Error message |
|------|---------------|
| Missing title | Row {n}: missing title |
| Unknown Work Item Type | Row {n}: unknown type "{value}" |
| Non-numeric Effort | Row {n}: effort must be a number |
| Duplicate ID within file | Row {n}: ID {id} appears more than once in this file |
| ID outside 1–999,999 | Row {n}: ID out of allowed range |
| Parent naming no ID | Row {n}: Parent "{value}" does not name an ID |
| Parent outside 1–999,999 | Row {n}: Parent ID {id} is out of range |

An ID the project holds under the *other* entity type is **not** a validation error.
It is a type change, reported in the preview and decided there — see 9.3.

### 9.5 Import Flow

1. User selects `.csv` file
2. Client-side parse + preview summary (total rows, removed, features, stories, items that
   need a parent, errors)
3. If Removed rows match items in the project, the user decides which to delete
4. **Review**: the backend runs the import and rolls it back, returning the plan it would
   carry out — created, updated with the fields that change, deleted (including the
   continuations and stories a cascade reaches), moved, left alone — and, above it, the rows
   set aside for want of a parent. This is the
   outcome of the import rather than an estimate of it, because it is the same code path
5. If the user confirms, the identical request is sent again without `dry_run`, so what was
   reviewed is what runs
6. Backend re-validates and executes in a single transaction
7. Post-import report: created/updated counts, and the items that need a parent

### 9.6 Limitations

- Only `.csv` files accepted
- No swimlane or named-group assignments; PI and sprint placement only through a matched `Iteration Path`
- Imported items have no description (not in CSV format)

---

## 10. Data Limits

| Entity | Maximum |
|--------|---------|
| Features per project | 999 |
| PBIs per Feature | 999 |
| Swimlanes per PI | 99 |
| Groups per sprint column | 99 |
| PBIs per group | 100 |
| Concurrent readers | 10 (1 writer + 9 readers) |
| Edit lock timeout | 30 minutes |
| Description length | 2000 characters |
| User ID range | 1–999,999 (optional) |
| User ID uniqueness | Per project (Features and PBIs share namespace) |

---

## 11. Design System

### Colors
- **Accent (active)**: Blue or amber for active states, in-progress PI, drag highlights
- **Warn**: Amber for capacity at 85–100%
- **Error**: Red for over-capacity (> 100%)
- **Neutral**: Grays for inactive states, borders
- **Team**: twelve team colours, tuned for colour-vision deficiencies, each with a light and a dark value (ADR 0016, ADR 0029). On a card, colour means the owning team

### Typography
- **Headings**: Bold, 18–20px (PI name, swimlane name)
- **Labels**: Regular, 12–14px (sprint headers, feature zone)
- **Body**: Regular, 14px (item titles, descriptions)

### Spacing
- **8px base unit**: All margins/padding multiples of 8px
- **Swimlane padding**: 16px
- **Group card padding**: 12px

### Capacity Bar
- **Height**: 3px
- **Colors**: Gray (< 85%) → Amber (85–100%) → Red (> 100%)
- **Label**: `[used]/[capacity]pts [%]`

---

## 12. Screens (Phase 1)

1. **Login**: Username/password, "Remember me", submit
2. **Home**: two perspectives — Projects (cards A–Z with the current PI and the serving team's colour pill) and Teams (one lane per team with its projects); see `spec/teams.md` §7.0
3. **Backlog Panel**: Features list, expandable PBIs, create/import buttons
4. **PI Board**: Swimlanes, sprint columns, groups, feature zone, drag-drop
5. **Edit Lock Indicator**: Status bar with editor name or "Request Edit Mode" button

---

## 13. PI Board Layout Diagram

```
┌──────────────────────────────────────────────────────────────────────────────┐
│  PI: Q2-2026 (In Progress) | Apr 1 – May 30, 2026                           │
├─────────────┬──────────────┬──────────────┬──────────────┬──────────────────┤
│ FEATURE ZONE│  SPRINT 1    │  SPRINT 2    │  SPRINT 3    │  ...             │
│             │  Cap: 40 pts │  Cap: 40 pts │  Cap: 35 pts │                  │
├─────────────┼──────────────┼──────────────┼──────────────┼──────────────────┤
│ SWIMLANE: Backend                                                            │
├─────────────┼──────────────┼──────────────┼──────────────┼──────────────────┤
│ [101] Auth  │ Group:       │ Group:       │              │                  │
│ 45 pts      │ Login UI     │ Session Mgmt │              │                  │
│ ○ PBI-102   │ 13 pts       │ 13 pts       │              │                  │
│ ○ PBI-103   │ • PBI-101    │ • PBI-104    │              │                  │
│ [Create Grp]│ • PBI-102    │ • PBI-105    │              │                  │
├─────────────┼──────────────┼──────────────┼──────────────┼──────────────────┤
│ SWIMLANE: Frontend                                                           │
├─────────────┼──────────────┼──────────────┼──────────────┼──────────────────┤
│ [201] Dash  │              │              │ Group:       │                  │
│ 38 pts      │ (empty)      │ (empty)      │ Charts       │                  │
│ ○ PBI-203   │              │              │ 8 pts        │                  │
│ ○ PBI-204   │              │              │ • PBI-205    │                  │
│ [Create Grp]│              │              │ • PBI-206    │                  │
└─────────────┴──────────────┴──────────────┴──────────────┴──────────────────┘
```

---

## 14. Deferred to Phase 2

| Feature | Reason |
|---------|--------|
| Advanced authentication (registration, roles, admin panel) | Out of MVP scope |
| Dependency management (predecessor/successor) | Graph complexity |
| Advanced search & filtering | Full-text indexing |
| Rich text descriptions | Editor library + sanitization |
| Notifications (email, in-app) | External service integration |
| Audit logs & change history | Data retention policies |
| Real-time concurrent editing (CRDT) | Architecture complexity |
| Burndown charts, velocity tracking | Analytics infrastructure |
| Azure DevOps / Jira integration | Third-party API work |
| Keyboard shortcuts | Phase 1 not needed |
| Project import from JSON | Complements export |
