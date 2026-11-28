# Every page has a URL, and the URL names entities by system_id

Where the user is lives in the URL, not in `uiStore`. Each page and sub-view has a path: the project backlog, one PI's board, each of a team's seven views, and the holiday calendars with the open calendar. A bookmark or a reload opens the same page, and Back and Forward retrace the views in the order they were opened. Every view change pushes a history entry. Only the redirects that stand in for a page replace it: a bare team URL opening Members, a bare `/calendars` opening its first calendar, and a deleted PI falling back to the backlog.

```
/                                  projects & teams
/projects/:projectId               backlog
/projects/:projectId/pis/:piId     PI board
/teams/:teamId/:view               members | working-days | absences | meetings | capacity | achievement | projects
/calendars[/:calendarId]           holiday calendars
```

## Why

Before this, the app had a single URL. Back left the app, a reload went back to the project list, and a PI or a team view could not be bookmarked or sent to a colleague.

## Considered options

**Readable slugs** (`/projects/payments/pis/pi-26-1`). These need a unique slug column on projects, PIs, teams and calendars, a migration, collision handling, and a way to deal with renames: either old links break, or old slugs have to be kept for redirects. That is a lot of machinery for URLs that people click and bookmark rather than type.

**A short numeric key per entity**. This needs the same migration, for URLs that are only slightly easier to read.

**`system_id` in the URL**, chosen. No schema change is needed, and links keep working when an entity is renamed. The CLAUDE.md rule against exposing `system_id` is about page text, and the address bar is not page text.

The readable form we would add later is a hybrid, `/projects/payments--3f2a9c1e`, where only the id part is used to find the entity. The name part is decoration, corrected silently when it no longer matches. That is a frontend-only change, and renames cannot break it.

## Consequences

- **One module builds every URL, and one hook reads it.** `src/routes/paths.ts` builds every URL, and `useRoute()` reads where the app is. Components never assemble paths by hand. The hybrid form would change only `toSegment` and `fromSegment`, and old bare-id links would keep resolving.
- **Leaf components take ids as props.** `StateSelect`, `FeatureFormModal` and `PBIFormModal` used to read the active project from the store. They now require a `projectId` prop, so they work outside the router.
- **A stale link says so.** A project or team that returns 404 shows a "no longer exists" page with a way home. A PI missing from its project's list falls back to the backlog with a toast. This covers both an old bookmark and another user deleting the PI while it is open.
- **There is still no `/login`.** With no session, `App` renders the login form at whatever URL was requested, so signing in, including after a session expires, lands on that page. Signing out returns to `/`, so the next person to sign in does not start on someone else's page.
- **Edit mode follows the lock** (ADR 0015). A reload, a bookmark or a new tab on a project whose lock you hold opens in edit mode. Leaving a project leaves its edit mode, and the lock itself stays until Release or timeout.
