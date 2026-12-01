# The heartbeat beats only for an active editor

An editing tab sends its once-a-minute keepalive only if it has seen input (pointer, key, wheel or touch) since its previous beat. An editor who stops working therefore loses the lock 30 minutes after their last input, as the spec has always said ("Lock timeout: 30 minutes of inactivity", specification §2).

`useLockHeartbeat` (`src/hooks/useEditLock.ts`) is the heartbeat. `LockExpiryWarning` warns the editor in the lock's last two minutes:

- **The warning** shows a countdown with **Keep editing** (beat now) and **Release now**. Any input in the tab also keeps the lock. Close to expiry, input beats at once instead of waiting up to a minute for the next tick.
- **Each tab beats on its own input.** Under ADR 0015 one person can edit in several tabs, and any active tab keeps the lock for all of them. A tab left idle sees the expiry its sibling pushed out at the next poll of the lock status, so it shows no warning.
- **The server is unchanged.** `keepalive` still extends to 30 minutes from now, and still refuses a lock that has ended. The behaviour change is all in when the client asks.

## Why

The client beat every minute for as long as `isEditing` was true, whatever the person was doing. A tab left open, whether at lunch, overnight or forgotten behind other windows, held the project indefinitely. That was the opposite of the spec. With no queue and no force-release (CLAUDE.md, "single-writer pattern"), everyone else could only wait or ask the editor to come back.

## Considered options

**Count only writes as activity.** The server would extend the lock on each write, with no heartbeat. But an editor who is reading the board, or thinking with the mouse on it, is working too, and would lose the lock mid-thought.

**Let the server expire idle locks.** This would need the client to report input times anyway, because the server can't see input. It would move the same rule further from the only place that knows.

**Let other editors take over a stale lock.** This deals with the symptom, the lock's holder being away, but not the cause. It also brings in a second way to lose the lock, which needs its own design. It is still open as a later addition.

## Consequences

- An editor idle for 30 minutes leaves edit mode with the existing toast ("Edit mode ended…"). Anything they want to keep must already be saved, which is already the case, because every action saves when it happens.
- Pointer movement counts as activity, so someone with the mouse resting on a jittery trackpad might keep the lock. Being too generous here is the safer error: a false "inactive" takes the lock from someone who is working.
- The countdown uses the browser's clock against the server's `expires_at`. A badly skewed clock moves the warning earlier or later, but never the expiry itself, which the server decides.
- E2E specs don't idle for 30 minutes, and every Cypress action is input, so the suite is unaffected.
