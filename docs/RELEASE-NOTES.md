<!-- since: 95db89b — scripts/release-notes.sh moves this marker.
     Format (read by backend/app/services/release_notes.py):
     - "# Unreleased" and "# X.Y.Z — YYYY-MM-DD" are the only level-1 headings.
       "Unreleased" is a working area and is never shown in the app.
     - "### Group" subheadings and "- " bullets (nested by 2-space indent) go inside.
     - The script appends raw commits under "### Commits to triage" in Unreleased.
       Condense them into groups, then delete that subheading.
     - To release: rename "# Unreleased" to "# X.Y.Z — date" and open a new empty one. -->

# Unreleased

# 1.16.0 — 2026-12-22

### Several teams per project

- A project can now be served by several teams at once, up to 12. Assign project no longer refuses a project another team serves, and the project's card on the home page names every team
- Each feature, story and bug belongs to one team: its own, else its feature's, else the project's default team. The first team assigned is the default; Edit assignment makes another team the default
- A team's assignment can list area paths. An item whose Area Path is one of them, or below one, belongs to that team; the longest match wins. The rules are applied by the CSV import and when the paths change, and both show first how many items change team
- An item without an Area Path gets a Team field in its form, on projects with several teams. An item with one shows its team read-only
- Import CSV's review has an Ownership block: items per team, how many change team, and each Area Path no team's rule covers
- Available is per team. Each sprint keeps one value per team and shows their sum. The sprint's dialog has a field per team; a team that derives its Available stays read-only there
- The board's sprint header shows, under the sprint's bar, one line per team: the effort of the items it owns against its own Available, in red when over. Effort no team owns has a line of its own
- Update projects writes only the pushing team's Available. Staleness is shown per team, by name
- PI forecast has a Show choice: All teams, or one team with its own forecast, plan and done figures
- Removing a team from a project that other teams serve too takes its Available out of the sprints and hands its items to the team whose area path now covers them, else their feature's team or the default team; the dialog says how many. If it was the default team, the oldest team left becomes the default. A closed increment keeps its Available
- MCP: features and PBIs take team_id; list_project_teams lists a project's teams; assign_project and update_assignment take area_paths and is_default; update_sprint and set_sprint_capacities take team_id
- Not yet per team: the PI team report shows the default team, and the forecast PNG shows all teams together
- Teams have twelve colours to choose from, up from eight, so every team of a project can have its own. The colours are tuned to stay apart for people with a colour-vision deficiency, in light and dark mode; some colours look darker than before
- Two colours are renamed to match how they now look: Amber is Ochre and Lime is Olive. Teams that had them keep the same colour under the new name, and a team file exported earlier imports with it. MCP: create_team and update_team take ochre and olive, no longer amber and lime
- The left strip of every feature, story and group card shows the team that owns it, on the board, in the backlog column and on the Backlog page. A dashed grey strip means no team. The team's name is in the card's tooltip. Cards are no longer coloured by feature
- A group card takes its feature's team; a dot marks each story in it that another team owns
- Assign project and Edit Team say when two teams of one project have the same colour, and name them. Nothing is refused

### PI board

- A press on a feature card opens the feature, read-only without the edit lock; a press held and moved still drags it. With the keyboard, Enter opens it and Space picks it up. The ✎/👁 button is gone, and on the Backlog page a click on a feature's title opens it
- The backlog column of the PI view opens a feature the same way, and a toggle lists its stories and bugs, so you can check what a feature holds without placing it
- The backlog column starts half as wide again and can be resized: drag its right edge or use the arrow keys, and double-click to reset. The width is kept per browser; the feature column gains the same double-click reset
- Card text stays on its card in narrow sprint columns: a story's line and a group's header wrap, and a long word in a feature title breaks instead of being cut off
- "+ New Group (empty)" is gone: a group always holds at least one story. MCP: create_group requires pbi_ids, and an unknown story id is refused instead of being dropped
- Next PI… and Move to PI can create the swimline the work lands in: pick "+ New swimline…" under Target Swimline and name it. When the target PI has no swimline named like the one the work leaves, as in a PI that is still empty, it is preselected with that name
- The board has a Filter button: by team, state, committed, type, at risk, placement and carried over. Cards that do not match are dimmed, not hidden, in the lanes and in the backlog column. Values of one group widen the selection, groups narrow it, and the filter combines with the board's find
- Each active filter shows as a chip beside the button, with the number of matching stories and Clear. On a narrow header the chips move into the menu and the button keeps the count
- At risk lights the stories and bugs that are not done in a sprint that has ended. Once the PI's last sprint has ended it lights every story and bug not done, placed in a sprint or not. Carried over lights the features continued from an earlier PI, with their stories
- The filter is kept per PI in your browser. It does not change the figures in the sprint headers
- The sprint header no longer shows a 🔒, the team's name or the push time when a team derives its Available. The sprint's dialog still shows the field read-only and says where the figure came from
- The backlog column's feature card now looks like the board's feature card
- A sprint cell takes a dropped story or group over the whole height of its feature's row, and right up to the neighbouring cells; it used to take it only on the cell's own cards, or on a card-sized spot when empty
- MCP: carry_feature_to_pi and split_feature take new_swimline_name in place of a target swimline

### Fixes

- Work only moves forward along a feature's continuations. Moving a continuation's stories back with Move to PI, or dragging it through the backlog onto the earlier board, left a duplicate of the feature in the earlier PI. Next PI…, Move to PI and placing a feature on a board now refuse a PI that holds an earlier or later part of the same feature, or whose dates are out of order with one; the dialogs leave such PIs out and, on a continuation, say that cancelling it is how its stories go back. Splitting a feature twice into the same later PI is still allowed
- The "sprints differ from the team" warning on a project's home-page card now shows its tooltip, naming the team, and a click opens that team's Projects tab, where Update projects resolves it; it used to open the project. Inside a project, the PI list marks each PI whose sprints differ, with the count
- Every open/close toggle is the same grey triangle; the swimlane toggle no longer shows as a blue Play emoji on Windows and macOS

### User management

- Add User no longer asks for a password, and Reset password no longer takes one: the app generates a strong random password and shows it once, to copy and hand over. Reset password asks first, and signs the user out everywhere
- scripts/create_admin.py now also refuses a password from the common-passwords list, as the app does

# 1.15.5 — 2026-12-21

### Planning cadence

- A project chooses how many sprints its PIs get, from 1 to 26 (5 by default), in New project and Edit project. A new PI takes that number, which New PI lets you change; existing PIs keep their sprints
- Edit PI adds a sprint at the end, and in a draft removes the last one. The removal names the groups placed in that sprint first; they become unscheduled and wait under their feature card to be dragged onto a sprint again
- A project can set a sprint length, from 1 to 6 weeks. New PI then fills in the sprint dates from the start date, and Edit PI offers Fill sprint dates from the start date. Dates already set are never moved
- A project can call its increments something else: Quarter, Semester, Cycle, Release, Increment, or a word of your own. Screens, messages, reports, the dashboard and PNG exports use it; team views say "increment"
- A group that ends up past a PI's last sprint, when its feature moves or is carried to a shorter PI or a snapshot or project file is loaded, becomes unscheduled, and you are told which
- Teams serving several projects: sprints now have to match by date, not by number. Projects with different sprint counts, or PIs that start a sprint apart, align as long as their overlapping sprints have the same dates
- MCP: create_pi takes a sprint count, update_project the cadence settings and the increment name, and add_sprint adds a sprint. Removing a sprint is done in the web UI

### Team achievement

- The Achievement view forecasts each project's sprints: Effort split into Committed and Uncommitted, the average capacity and velocity over the team's last sprints, a planning factor and a predicted velocity, with each row's definition on hover. The team block adds Effort in PD and a second Realised row, against effort. The running sprint is marked and kept out of the averages
  - How many sprints are averaged is a team setting, Forecast window in Edit team (1 to 12, 5 by default)
  - The list of items behind an Achieved figure is gone

### PI forecast and the saved plan

- The PI view's Export menu is now Toolbox. Its Planning group opens the new PI forecast; CSV, PNG and Reports are under its Export group. While a CSV export runs, its item reads Exporting…
- PI forecast shows a PI's sprints with a chart and three blocks: the team's live share, available person-days and forecast; the saved PI plan with its Load; and what was done, committed and uncommitted, once a sprint is closed, with the date of the last CSV import. Every role can open it
- Starting a PI saves its plan: the effort planned per sprint and the forecast at that moment, so the live forecast shows what changed since. An editor can Save plan again mid-PI; only the latest save is kept, with its date and author
- Each saved plan keeps a project snapshot of its items, labelled PI plan in the snapshots list. It cannot be deleted on its own; it goes with its PI
- PIs already in progress have no saved plan: open PI forecast and Save plan to record one
- MCP: get_pi_forecast reads a PI's forecast and saved plan; save_pi_plan saves it again
- PI forecast has Export PNG…, which opens the PNG dialog on a new Forecast layout: the chart and table, with export date, summary panel and provenance tags as options. The PNG dialog now shows the layouts as a gallery and keeps one size whatever is selected


### Fixes

- The Release Notes modal opens again; in 1.15.0 it showed a server error
- Restarting the MCP server lets a tool call already running finish instead of cutting it off
- Dark mode now covers the whole app. These used to stay light or show dark text on a dark background:
  - The Edit Feature, Edit PBI, CSV import, Clear backlog, New group, New swimlane and absence import dialogs
  - The values in PI forecast
  - Checkboxes, radio buttons, and the text fields in Change password and New PI
  - The card you drag on the board, and the highlight where it will drop
  - Scrollbars, dropdown lists and date pickers

# 1.15.0 — 2026-12-07

### Before you upgrade

- Both containers now run as a non-root user (default uid 10001 or set through .env). An existing ./data directory on the host must be writable by that user: run chown -R 10001 data, or set APP_UID/APP_GID in .env to the directory's owner. With plain docker run, pass --user UID:GID
- The API docs (/docs, /redoc, /openapi.json) are only served when DEBUG is set, and /health now returns only the status. Keep DEBUG unset in production
- CSV files must have a Parent column, and every feature row needs its Epic as Parent. Items without a parent are no longer imported (see CSV import below)
- Back up the database before upgrading. The first start repairs records that point at something deleted long ago, deleting or unlinking them, and lists each one in the container log

### Links and tabs

- Every page has its own address: projects, PI boards, each team view and the holiday calendars can be bookmarked, survive a reload, and Back/Forward step through them
- Navigation items are real links, so middle-click opens them in a new tab
- A link to a deleted project or team says so; a link to a deleted PI opens the backlog
- Signing in from a link lands on that page; signing out returns to the home page
- Edit mode follows your edit lock: a new tab or a reload on a project you hold the lock for opens in edit mode, Release in one tab ends it in all of them, and another project opens read-only
- A lock that times out, or is released elsewhere, can no longer be revived by another tab's heartbeat
- The browser tab names the page you are on, most specific first, and the header shows where you are as links (Payments › PI 26.1, Teams › Team Blue › Absences): from a board in Focus, that is the way back to the backlog

### Editing together

- An edit lock now lapses after 30 minutes without input, as it always should have; a tab merely left open no longer holds the project. In the last two minutes you get a countdown with Keep editing and Release now
- "Locked by X · since 14:05" says how long the lock has been held, and its tooltip when it lapses if they stop
- When the person holding the lock stops editing, an editor waiting on that project is told: "X stopped editing — you can request edit mode now"
- A form you have typed into asks "Discard your changes?" before Esc, a click beside it or Cancel closes it; saving never asks
- Every failed save now says so, in the server's words when it gives them, and error messages stay until you dismiss them
- When live updates drop for more than a few seconds the header says "Reconnecting…", and the page catches up with what it missed once they return

### Accounts and permissions

- Only admins can delete a project; editors no longer see Delete… in the project menu
- Renaming or deleting a project and restoring a snapshot now wait while someone else is editing the project, like every other change to it
- Deleting a user deletes their API keys, so a new account with the same name cannot use them; their activity stays in the log
- A change can no longer place a feature, story or group on another project's board

### CSV import

- Stories and bugs without a parent feature, and features without an Epic, are no longer imported: they are listed for you to fix in Azure DevOps or Jira, then import again
- The list says what is wrong with each item (no parent, parent not found, parent is an Epic or a story, parent being removed), links each ID to your tracker, and can be copied as IDs or downloaded as CSV
- An item already in the planner whose row has no parent is left as it is, not updated, until it is fixed at the source
- Features called "Unassigned" from earlier imports are marked "Placeholder". Once a file names the right feature, their stories move there on their own, and an emptied placeholder is deleted
- Rows without an ID are listed as "No ID" with the items to fix, instead of being created again on every import
- A story your tracker turned into a feature is no longer lost when the feature's row can't be imported yet (no Epic, say): the story stays until the row imports
- For a feature split across PIs, a story's Iteration Path now picks the part it belongs to, so a story carried over to the next PI in Azure DevOps follows on the board instead of being skipped

### Reports

- New Team report in the PI Reports menu: the team's members, working days and absences for the PI, with leave shown only as "Absent"

### Team projects over time

- A team's project assignment now has a period: when the team starts and stops serving it. Outside the period the project gets nothing, and after the end its sprints keep the Available they hold
- The allocation (share, members, remaining capacity) is dated: open Versions on a project to change it from a date, move a version to another date, or delete one entered by mistake. A 0% version pauses a project
- End and continue hands the team from one project to the next in one step, the day after or with a gap
- The Projects tab reads everything as of a date you choose, and warns ahead of time when a later change overloads someone ("From 01.03.2027 Dario is at 120%")
- Every change shows its effect on the sprints of every project the team serves before you save it
- The team's sprint calendar now follows the projects it serves on each date, instead of the first project assigned. The Capacity view marks sprints a project serves only in part, sprints with several allocations, and spans with no project
- Remove now deletes an assignment with its whole history; to stop serving a project, change its period
- The Capacity and Achievement views label each project with the shares its shown sprints are counted with: "60%", or "100% → 60% from 04.01.2027" when it changes within the view
- MCP agents can do the same: add, change and delete allocation versions, change a period, end and continue, and preview any of these
- The Capacity and Achievement views label each project with the share its shown sprints are counted with, and name a change inside them ("100% → 60% from 04.01.2027"). They showed today's share before, which contradicted the figures once a later version applied

### PI Board

- A story placed on its own now shows as one compact row, with its title once
- Click a story, or a story inside a group, to open it; the hover-only pencil is gone
- Double-click a group's name to rename it
- The sprint dropdown is gone from sprint cards: drag is how cards move
- Drag a story or group back onto its feature to return it to the feature zone
- Drag a card to the bottom of the board for an action tray: return it, carry it to a later PI, or delete it. The tray takes the middle of the bottom edge; the corners still scroll the board while you drag
- "Keep action rail visible" in the user menu keeps a slim version of the tray docked
- The tray also takes a feature card: send it to the backlog, carry it to a later PI, or delete it
- Next PI for a feature lists its stories: unfinished ones are ticked, a done one can be added, and stories planned in a sprint stay where they are
- Deleting a feature from the tray lists everything that goes with it, and warns when it continues in a later PI
- A story or bug in the feature zone can be dragged to the tray to carry it to a later PI or delete it
- Stories show a progress icon from their State: not started, in progress or done ("Show progress icon" turns it off)
- Dragging a story or group no longer scrolls the board up and down, and the other swimlanes fade while you drag
- Move to PI now preselects the next PI and the swimline with the same name, and no longer offers closed or earlier PIs
- A tidier board toolbar on its own raised strip, apart from the sprint headers: a Backlog/Focus switch, one Collapse/Expand button, an Export menu (CSV, PNG, Reports), and "+ Event" / "+ Swimlane" for whoever holds the edit lock
- The PI capacity is labelled, and a badge says when a PI has "Not started" or has "Ended"; during the PI the tinted current sprint says where it stands
- A feature's stories are cards, as in a sprint: drag the whole card, click to open it, tick its checkbox to select it. A planned story is greyed and stays put. The Backlog page lists stories the same way
- "Hide placed stories" (user menu, on by default): a story leaves its feature's list once placed and comes back when unplanned, and the list says how many are left to place
- The events row is now a Timeline under the sprint headers that stays in view while you scroll: each event sits at its own date, close events stack instead of overlapping, and public holidays show as a band over their days
- A dashed line runs from each event down through the swimlanes ("Show event lines" in the user menu turns it off)
- The current sprint's column is tinted, so you can see "now" anywhere on the board
- The sprint pencil only appears when you point at the sprint header
- Cards and events stay under their sprint header at any window width; below about 1024 px the board scrolls sideways instead of squeezing
- Ungroup now sends stories back to the feature zone, the same as Unplace
- Find a feature on the board by ID or title from the magnifying glass in the Swimlane / Features header: matches are ringed, the rest dimmed, Enter and Shift+Enter step through them, and a collapsed swimlane opens for its match
- Drops land at once instead of snapping back until the board refreshes; a drop the server refuses goes back where it came from and says why. Returning or deleting a card from the tray takes it off the board at once too
- While you drag, only the places the card can actually go light up, and a drop lands where the pointer is

### MCP

- New tools carry a feature's unfinished, unplanned stories to a later PI and show first what goes and what stays (preview_carry_feature, carry_feature_to_pi)
- delete_pbi deletes a single story or bug
- preview_team_capacity now keeps to the dates it is given; it listed every sprint before, while the push over the same dates changed only some
- get_team_capacity names the shares the returned sprints are counted with (shares_shown), beside the share in force today
- delete_feature and delete_swimline are gone: deleting a feature or a swimlane is now done in the app only
- The MCP server runs on FastMCP 4 and version 2 of the MCP SDK. The tools are unchanged, and Claude, ChatGPT and Claude Code connections made before the update keep working without connecting again

### PI Events

- An event now has a colour instead of a type: pick one of six in the event dialog. Existing events keep the colour they had
- Events can carry notes (up to 500 characters); an event with notes shows a small icon on the Timeline
- Point at an event to see its name, weekday and date, and its notes
- In the event dialog the calendar shades the PI's dates, and a date outside the PI gets a warning
- Event notes appear in the Readout report's Milestones table (replacing the Type column) and on the dashboard

### Export

- The Export PNG and Reports dialogs show a live preview of what Export will save, updating as you change the options; click it to see it full size
- Report previews show the real PDF, or the Markdown formatted (with a "Show source" toggle)
- Exports are named "Project - PI - Type", e.g. "Demo - PI 2027.1 - Heatmap.png", instead of "PI_2027.1.png"
- In Chrome and Edge, Export opens a Save dialog that starts in the folder you last used; Firefox and Safari save to the download folder under the new name
- The HTML dashboard and PDF reports carry the PI Planner logo
- PNG exports no longer draw swimlane bars over the sprint header, cut off event labels or the last row, or leave uneven margins
- The PNG export's Events option now draws the board's Timeline under the sprint headers: events at their dates, stacked when close, and the team's holidays as named bands
- A new "Event lines" option in the PNG export draws a dashed line from each event down the chart; it starts from your "Show event lines" setting

### Dates

- Every date field now has a calendar button; the calendar starts on Monday and marks today
- Dates can be typed short: 5.3.26 and 05.03.2026 both work
- A date that can't be read, or doesn't exist (31.02), stays in the field with a message under it instead of silently reverting
- One date format everywhere: 05.03.2026 in fields, lists, tooltips, holiday and absence descriptions, error messages, reports, the dashboard and the PNG export (board chips included)
- Times read 05.03.2026 16:05 (snapshots, last push, user accounts); API keys show their date
- Sprint headers show their days as 06.04.–17.04., on the board, in the team views and in the PNG export
- The absence dialog's From and To dates each get their own row, so the whole date shows
- "Today" is the same date wherever the server runs (UTC), so current team assignments, the Team report and the PNG export's date no longer shift around midnight

### Look

- PI Planner has a logo, in the header, on the login page and as the browser tab's icon, and is called "PI Planner" everywhere

### Home page

- The home page has two views, switched at the top: Projects and Teams. The choice is kept in the address, so a link or a reload opens the same view
- Projects: every project A–Z as a card showing the PI it is in today with its dates, and a pill in its team's colour with the team's share; the pill opens the team
- Teams: one lane per team, A–Z, with the team's card in its colour, a bar per member (amber when over 100%) and the projects it serves; projects without a team are gathered at the end
- Project and team cards keep their actions behind a ⋯ menu (Edit, Export, Delete, and Snapshots for projects), and one Import menu takes a project or a team file
- Every team has a colour, picked automatically for new teams and changeable in the team's edit dialog
- Click anywhere on a project or team card to open it; middle-click still opens a new tab
- A project card shows its team on a line of its own, with a short ⚠ count when sprint dates differ from the team's (the full sentence is in its tooltip)

### Working days

- Each member's working days have a Versions button: a side panel lists every version with its dates and notes, where you add a version, move one to another date or delete one (never the first)
- Every change shows first which days it touches and each sprint's capacity before and after, with a warning for past dates and closed PIs

### Under the hood

- The app, the MCP server and their container images now install the exact dependency versions they were tested with, so a rebuild can no longer pick up an untested release
- Updated throughout: the web app runs on React 19 and current versions of its libraries, the server on the latest FastAPI and SQLAlchemy
- Security: the Markdown sanitiser (DOMPurify) is updated for a published advisory; the app did not use the affected option
- The database now checks that every reference points at something that exists, so a fault can no longer leave orphaned records behind
- Live updates are capped at 30 connections per user (opening another closes the oldest), and a connection that falls far behind is reconnected and catches up instead of piling up events

# 1.14.0 — 2026-10-11

### CSV Import

- Import both ADO CSV exports queries and keep their Epic, Area Path and Committed
- Place imported items on the PI board from their Iteration Path

### Teams and Capacity

- Teams can now be exported to and imported from JSON
- Let one project take the team's remaining capacity, and give each allocation one share field
- Import absences from an .ics calendar file, and update them on re-import
- Make a long .ics file workable in the absence import
- Let a share be days/week, on the team assignment or for one member
- Let a project assignment count only some of the team's members
- Add shared holiday calendars that teams enable, counted in capacity
- Let meetings follow the sprint calendar, and give way to the sprint change

### Documentation

- Add docs/capacity.md explaining the team capacity computation. Check source code repo.

### Improvements in testing coverage

- Bring TESTING.md up to date, and measure frontend coverage over src only
- Raise the coverage floors, enforce the frontend's, and add per-file floors
- Measure branch coverage in the release report
- Cover holiday calendars in every layer, and the MCP workflow error paths
- Test the OAuth provider's rejection paths
- Test the MCP activity log and its guard against forged entries
- Fix two failing E2E specs: stale PBI modal and team-row selector
- Fix the CI failures: mypy shadowing and four flaky Cypress specs
- Fix and extend the CSV samples, add ICS samples, and pin both with tests

### Security improvements

- Refuse weak signing secrets, and end OAuth grants with the API key behind them
- Treat a 404 from the backend's key endpoints as unavailable, not as a revoked key
- Document OAUTH_ALLOWED_REDIRECT_HOSTS, and refuse an unlisted redirect with a clear reason
- Limit open OAuth registration, revoke a deleted user's keys, and hide which usernames exist

### Improve the release note generation

- Read any heading level in release notes, and move the file's marker on --since
- Stop release-notes.sh dropping commits when Unreleased is missing

### Technical updates

- Clean-up Docker image
- Reduce Docker image size by replacing matplotlib with a small Pillow-based renderer for PI PNG/PDF exports

# 1.13.0 — 2026-09-26

### Earlier changes

- Show who counts towards capacity in every team view
- Cover the velocity suggestion end to end, and give the test projects their units
- Suggest a measured velocity in the assignment editor
- Serve a project's measured velocity from the Achievement grid
- Keep a completion date when the CSV's date cells are blank
- Add a Release Notes page, generated from commit history
