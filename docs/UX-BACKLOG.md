# UX backlog

Frontend UX improvements found in a code review on 2026-12-01. Work through them
over time: tick the box when an item ships and add the commit or PR next to it.
Add new findings at the end of their priority section, with the next free number,
so existing numbers stay stable.

**Priority:** P1 hurts the core planning loop or the single-editor model · P2 a
clear win · P3 polish.

**Not in scope:** undo or trash for deletes. CLAUDE.md rules both out, and the
confirm dialogs already say "permanent".

| # | Priority | Item | Status |
|---|----------|------|--------|
| 1 | P1 | Drag-and-drop shows no progress while saving and fails silently | ☑ |
| 2 | P1 | The edit lock never times out while the editor's tab is open | ☑ |
| 3 | P1 | Errors are easy to miss | ☑ |
| 4 | P2 | Readers can't tell when the lock will be free | ☑ |
| 5 | P2 | Disabled write buttons only explain themselves in a tooltip | ☐ |
| 6 | P2 | Forms lose what you typed on Esc or an outside click | ☑ |
| 7 | P2 | A dropped live connection goes unnoticed | ☑ |
| 8 | P2 | There's no way to find a feature on the board | ☑ |
| 9 | P3 | Show the capacity impact while dragging | ☐ |
| 10 | P3 | Tab titles and header breadcrumb | ☑ |
| 11 | P3 | Board controls are hard to find | ☐ |
| 12 | P3 | The "lock is free" notice can't take the lock | ☐ |
| 13 | P3 | Card delete and Return to feature zone still wait for the server | ☑ |

---

## P1

### 1. Drag-and-drop shows no progress while saving and fails silently

- [x] Done — branch `feat/optimistic-board-drops`: `src/hooks/useBoardDrops.ts`

**Problem.** In `src/pages/PIBoardPage.tsx` (`handleDragEnd`), placing a story,
moving a group and reordering swimlanes all call the API and then invalidate
queries. Nothing updates the cache optimistically. The calls for story placement
and group moves end in `.catch(() => {})`, so a failure is dropped.

**What the user sees.** A dropped card goes back to where it started, then jumps
to its target once the refetch lands. If the save fails (lock lost, validation
error), the card stays where it started and nothing says why. This is read from
the code; check how it looks in the running app before you start.

**Why it matters.** Placing stories in sprints is what people do most in the app.
It should feel immediate, and a failure should always be explained.

**Proposed fix.** Turn these calls into `useMutation` hooks with `onMutate` →
`setQueryData` (move the card in the cache), `onError` → roll back and show a
toast, and `onSettled` → invalidate. Cover story placement, group moves, feature
moves between swimlanes or back to the backlog, and swimlane reorders.

**Done when.** A drop moves the card at once. A forced API error puts it back
and shows a message. A Cypress spec for a successful drop still passes.

### 2. The edit lock never times out while the editor's tab is open

- [x] Done — branch `feat/optimistic-board-drops`: `useLockHeartbeat`, `LockExpiryWarning`, ADR 0018

**Problem.** `src/components/EditLockButton.tsx` sends a keepalive every 60 s
whenever `isEditing` is true, whether or not the person is doing anything. Every
beat pushes `expires_at` 30 minutes further out (`backend/app/routes/edit_lock.py`,
`keepalive_edit_lock`).

**Why it matters.** An editor who leaves a tab open holds the lock indefinitely.
The spec's 30-minute auto-timeout only applies once the tab closes. There is no
queue and no force-release, so everyone else is stuck until that person comes
back.

**Proposed fix.**
- Send the heartbeat only if there was user activity (pointer, keys) since the
  last beat.
- About 2 minutes before expiry, show the editor a "Your edit lock expires
  soon — keep editing?" prompt.
- This changes how the lock behaves, so update
  `docs/adr/0015-edit-mode-follows-the-lock.md` or add a new ADR, and check the
  spec text in `spec/specification.md`.

**Done when.** An idle editor loses the lock after the timeout, sees a warning
first, and an active editor never loses it.

### 3. Errors are easy to miss

- [x] Done — branch `feat/optimistic-board-drops`: `src/services/queryClient.ts`, `src/hooks/useMutation.ts`, sticky error toasts.
  The opt-out is per run, not only per mutation: a `mutateAsync` or a `mutate` with its own `onError` reports
  for itself, since the same hook is fire-and-forget in one place and an inline form error in another.

**Problem.**
- `src/stores/toastStore.ts` closes every toast after 4 s, errors included.
- `src/components/ToastContainer.tsx` has no `role="status"` or `aria-live`, so
  screen readers don't announce toasts.
- The interceptor in `src/services/api.ts` only shows a toast for 5xx errors and
  edit-lock 409s. A 400, 403, 404 or 422 only shows up if the component that made
  the call handles it, and only 7 of about 68 mutations have an `onError`.

**Why it matters.** A failed write that says nothing looks like a successful one.

**Proposed fix.**
- Keep error toasts until they are dismissed. Leave success and info toasts on
  the timer.
- Add `aria-live="polite"` to the container, and `role="alert"` on error toasts.
- Give the `QueryClient` (`src/main.tsx`) a `MutationCache` with a default
  `onError` that shows a toast unless the mutation opts out with
  `meta: { silentError: true }`. That opt-out is for the business 409s that
  forms already explain inline.

**Done when.** Every failed mutation produces a visible message that stays until
the user dismisses it, and no message appears twice.

---

## P2

### 4. Readers can't tell when the lock will be free

- [x] Done — branch `feat/optimistic-board-drops`: `LockedBy` in `EditLockButton.tsx`, `useLockFreedNotice`

**Problem.** `EditLockButton.tsx` shows "Locked by X" and nothing else, even
though the lock response already carries `locked_at` and `expires_at`.

**Why it matters.** Readers and other editors have no idea whether to wait five
minutes or come back tomorrow.

**Proposed fix.** Show "Locked by X · since 14:05" with the expiry in a tooltip.
When the lock is released (the SSE release event already exists), tell users who
are waiting with a toast: "X stopped editing — Request Edit Mode".

### 5. Disabled write buttons only explain themselves in a tooltip

- [ ] Done

**Problem.** When you aren't in edit mode, write actions are disabled with the
reason in a `title` tooltip, for example in `src/pages/BacklogPage.tsx`
(Clear, Import CSV, + Feature). Tooltips are slow to appear and don't exist on
touch screens.

**Why it matters.** The user hits a dead end and has to work out on their own
that the fix is a button in the header.

**Proposed fix.** For editors and admins, keep these buttons clickable when no
one holds the lock. A click asks "Start editing to add a feature?" and acquires
the lock. Readers, or anyone facing a lock held by someone else, keep the
disabled state with a visible reason.

### 6. Forms lose what you typed on Esc or an outside click

- [x] Done — branch `feat/optimistic-board-drops`: `src/hooks/useDiscardGuard.tsx`.
  Guarded (21): Feature, PBI, Create/Edit PI, Create/Edit Project, Create/Edit Team,
  Change password, PI event, Meeting, Absence, Holiday entry, Add/Edit member, Change
  pattern, Assign project, Edit assignment, Create group, Create swimlane, Sprint capacity.
  Left out on purpose: confirm dialogs, read-only views (reports, release notes, export,
  snapshots), the import wizards (CSV, .ics), which re-read their file in a second,
  States (each change saves at once), and User management, whose tabbed forms would need
  a guard per tab — add it there if it is missed.

**Problem.** `src/components/FeatureFormModal.tsx` resets and closes from
`onOpenChange` without checking `isDirty`. Many other create/edit dialogs do the
same; audit them all. `PBIFormModal` and `EditProjectModal` already track whether
the form is dirty.

**Why it matters.** A long description is easy to lose with one stray click.

**Proposed fix.** Add a shared guard (a hook or a wrapper around Radix
`Dialog.Root`): when the form is dirty, Esc, outside click and Cancel ask
"Discard changes?".

### 7. A dropped live connection goes unnoticed

- [x] Done — branch `feat/optimistic-board-drops`: `useEventStream` in `useSSE.ts`, `LiveConnectionIndicator`.
  Beyond the proposal: the server keepalive became a visible `ping` event so a silently dead
  stream (laptop sleep) is caught by a 45 s watchdog, and a stream the browser gave up on is
  retried with backoff. Streams no longer run while signed out.

**Problem.** `src/hooks/useSSE.ts` relies on the browser reconnecting the
`EventSource` and shows nothing in `onerror`.

**Why it matters.** Readers rely on live updates. After a laptop sleep or a proxy
timeout, the board can go stale while it still looks current.

**Proposed fix.** Show a small "Reconnecting…" indicator in the header while the
connection is down. When it comes back, invalidate the project's queries, since
any events sent in the gap are lost.

### 8. There's no way to find a feature on the board

- [x] Done — branch `feat/optimistic-board-drops`: `BoardFindBox`, `useBoardFind`, `cypress/e2e/board-find.cy.ts`.
  Only the current match's lane is opened (and stays open, like a manual expand); other collapsed
  lanes keep their state and show "n found" in their header, so typing one letter doesn't fold the board open.
  Revised: the find started as a box in the toolbar; it is now a magnifying glass at the right of the
  Swimlane / Features header, opening a box beneath it, as the backlog column's search does. Escape or the
  glass closes and empties it. Unlike the backlog it dims rather than hides non-matches, so the lanes stay
  lined up with the sprints.

**Problem.** The backlog panel has a search (`BacklogPanel.tsx`,
`utils/featureSearch.ts`), but the board and `BoardToolbar.tsx` don't.

**Why it matters.** On a board with many swimlanes, finding "[1042]" means
scrolling. Ctrl+F misses content in collapsed lanes.

**Proposed fix.** Add a find box to the toolbar that reuses
`matchesFeatureQuery`. It highlights matching feature cards, dims the rest,
expands collapsed lanes that contain a match, and scrolls to the first match.
Enter jumps to the next match.

---

## P3

### 9. Show the capacity impact while dragging

- [ ] Done

**Problem.** While a group or story is dragged over a sprint, nothing shows what
the drop would do to that sprint's capacity. The `CapacityBar` only updates
after the drop.

**Proposed fix.** While the sprint cell is hovered, show its projected
`used + dragged / available` in the column header, with the amber/red colour it
would end up in.

### 10. Tab titles and header breadcrumb

- [x] Done — branch `feat/optimistic-board-drops`: `usePageLabels`, `Breadcrumb`.
  Titles run most specific first ("PI 26.1 · Payments · PI Planner"); team pages include the
  view ("Absences · Team Blue · Teams · PI Planner"). Decided against an edit-mode marker or
  lock countdown in the title. Not done: a PI switcher on the PI level of the breadcrumb.

**Problem.** `document.title` is never set, so every tab looks the same. That
matters because edit mode follows the lock into every tab (ADR 0015). In
`src/App.tsx`, the project name in the header isn't a link and the current PI
isn't shown at all.

**Proposed fix.** Set the tab title from the route (for example
"PI 26.1 · Project · PI Planner"). Make the breadcrumb Project → PI, with each
level a link built from `paths.*`.

### 11. Board controls are hard to find

- [ ] Done

**Problem.**
- The capacity pencil in `SprintColumnHeader.tsx` is invisible until hover.
- Return to feature zone, Next PI and Delete for a card are only reachable by
  dragging it into a tray that appears near the bottom edge (`ActionTray.tsx`).
  "Keep action rail visible" helps, but it's buried in the user menu.
- Settings that change the board (PI events, event lines, progress icon, feature
  name in card) live in `UserMenu.tsx`, away from the board.

**Proposed fix.**
- Add a "View" popover to `BoardToolbar` holding the board display toggles.
- Add a ⋯ menu on each group card with the same three tray actions.
- Show the pencil at low opacity instead of hiding it completely.

### 12. The "lock is free" notice can't take the lock

- [ ] Done

**Problem.** Since #4, a waiting editor gets "X stopped editing — you can request
edit mode now" (`useLockFreedNotice` in `src/hooks/useEditLock.ts`). It is an info
toast, so it vanishes after 4 s, and the user still has to find Request Edit Mode
in the header.

**Proposed fix.** Let a toast carry one action (`toast.info(message, { action })`
in `src/stores/toastStore.ts`), and give this one "Request edit mode". Keep a
toast that has an action on screen until it is used or dismissed, as error
toasts already are (#3).

### 13. Card delete and Return to feature zone still wait for the server

- [x] Done — branch `feat/optimistic-board-drops`: `useReturnCard`, `useDeleteCard` in `useBoardDrops.ts`.
  Both apply to the feature-zone drop as well as the tray. The confirm dialogs (named group, delete) stay.

**Problem.** #1 made placing, moving and reordering optimistic
(`src/hooks/useBoardDrops.ts`). Deleting a card and returning it to the feature
zone from the action tray (`PIBoardPage.tsx` `deleteCard`,
`useReturnToFeatureZone`) still refetch before the card moves. Both report a
failure, so this is about feel, not lost errors.

**Proposed fix.** Turn both into mutations in `useBoardDrops.ts` using the
same snapshot, patch and roll-back pattern.

