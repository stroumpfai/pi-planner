# Edit mode follows the lock, not the tab that asked for it

A tab is in edit mode exactly when the server says the signed-in user holds the edit lock on the project that tab shows. `useEditMode` (`src/hooks/useEditLock.ts`) keeps `authStore.isEditing` equal to that. As a result:

- **A second tab, or a reload, on a project whose lock you hold is in edit mode too.**
- **Release in any tab ends edit mode in all of them.** The release event refetches the lock everywhere. A lock lost any other way, by timing out or by a refused heartbeat, ends edit mode with a toast.
- **Edit mode stays with its project.** Opening another project shows it read-only, because holding project A's lock is not holding project B's.
- **The heartbeat cannot revive a lock that has ended.** `keepalive` refuses a lock that is released or expired, even your own, and the client then re-reads the lock and leaves edit mode.

## Why

Once every page had a URL (ADR 0014), and pages could be opened in a new tab, two existing faults became easy to hit:

1. `isEditing` was one flag, set only by the tab's own Request and Release. It carried from project A to project B, so B offered write controls for a lock you didn't hold. The server accepts those writes, because it only refuses a lock held by *another* user.
2. With two editing tabs, Release in one tab left the other showing "You • Editor", and that tab's next heartbeat brought the released lock back.

## Considered options

**One editing tab only.** Other tabs would show "editing in another tab" with a "take over" button. This is the strictest option, but the server lock belongs to a username, so it would need a per-tab id on the lock and a migration. Two tabs of the same person don't threaten the single-writer rule, which is about people.

**A new tab is read-only until you request edit mode again.** This keeps today's behaviour, plus the fixes. It is confusing to be told "Request Edit Mode" in a tab while holding the lock.

## Consequences

- The single-writer rule between users is unchanged. A lock held by someone else still makes every tab read-only, and the server still refuses those writes.
- Closing the last editing tab does not release the lock. It expires 30 minutes after the last heartbeat, as before. A release on close can't tell whether another of your tabs is still editing.
- E2E: acquiring the lock over the API now does put an open page into edit mode, once its lock status refetches through the release or acquire event or the 30-second poll. `cy.enterEditMode()` is still the reliable way, because it waits for the result.
