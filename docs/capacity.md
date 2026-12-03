# Capacity

How much work a team, and each of its members, can actually do in a sprint — and
how that turns into the number written on a sprint header. Source of truth:
[`spec/teams.md`](../spec/teams.md) §5–7 and
[ADR 0005](adr/0005-capacity-membership-is-a-flag-not-a-contract-term.md). This
doc explains the implementation; it does not replace the spec.

## TL;DR

- **Team capacity** = for every member, `(contracted hours − absences and public
  holidays − meetings) × focus`, summed and divided by the team's `normal_day_hours` to get **person-days
  (PD)**. One member's day can be 6h, another's 8h — PD normalises them onto the
  same scale so they can be added.
- A member can be marked **"doesn't count towards capacity"** (POs, SMs,
  stakeholders). Their own numbers still show, but they're excluded from the team
  total, from every project's share, and from any push.
- Team PD flows into a project as **Available** = `team_PD × share% × units_per_pd`,
  rounded to an integer only at that last step, and only written to a sprint when
  someone explicitly **pushes** it — never automatically.
- An assignment can count **only some members** — for people who work on one
  project exclusively. Its PD is then theirs × share%, not the team's
  ([ADR 0009](adr/0009-an-assignment-can-count-only-some-members.md)), and
  over-allocation is judged per member: the sum of the shares of the projects
  that count them.
- A share can be **days a week** — on the assignment, or one member's own:
  "Anna, 2 days a week". Days are a fraction of that member's contract (2 days
  is 40% of a full-timer, 50% of a 4-day contract), so absences reduce them in
  proportion ([ADR 0010](adr/0010-shares-in-days-are-a-proportion-of-the-contract.md)).
- One project per team can take the **remaining capacity**: from every member,
  whatever the team's other projects leave. It is worked out live from those
  shares, never stored as a number
  ([ADR 0012](adr/0012-one-project-can-take-the-remaining-capacity.md)).
- This is a **different feature** from the amber/red bar on the PI board
  (`CapacityBar`), which compares story points *used* against a sprint's Available
  *budget*. The two connect only through the push: team capacity computes
  Available, the board bar then measures usage against it.
- Nothing rounds until that last step. Everything upstream — hours, focus,
  person-days, shares — stays float so the displayed hours and days always agree.

---

## Two things both called "capacity"

| | Team capacity engine | Sprint effort bar |
|---|---|---|
| What it answers | How many person-days can this team actually work? | How much of this sprint's point budget is used? |
| Where | Team → Capacity view (`TeamCapacityView.tsx`) | PI board sprint headers (`CapacityBar.tsx`) |
| Inputs | Working pattern, absences, meetings, focus | Sum of PBI/bug effort vs. the sprint's `available` field |
| Output | Person-days (PD), then a project's Available | A percentage and a color (blue/amber/red) |
| Code | `backend/app/services/team_capacity.py` | frontend only, reads `available` off the sprint |

They meet at exactly one point: pushing a team's capacity computes and writes a
sprint's `available` value, which the effort bar then measures against. The rest
of this document is about the first one — the engine — with a short section on
the bar at the end.

---

## The engine, per member

Everything is computed **per half-day** (morning/afternoon), for every day in a
sprint window, for one member at a time:

```mermaid
flowchart LR
    A["Contracted half-days\n(pattern version)"] -->|− absences| B["Hours after\nabsences"]
    B -->|− meetings, clamped per day| C["Hours after\nmeetings"]
    C -->|× focus| D["Net hours"]
    D -->|÷ normal_day_hours| E["Person-days (PD)"]
```

1. **Contracted half-days.** A member's `MemberPatternVersion` is a dated set of
   14 booleans (`mon_am` … `sun_pm`) plus `hours_per_day` and `focus`. For each
   half-day the version says the member is owed, add `hours_per_day / 2` to
   `contracted_hours`. Versions are dated and half-open — the version in force on
   a given day holds until the next version's `effective_from`, and the earliest
   version extends backwards indefinitely, so no day is ever undefined.
2. **Subtract absences.** If that half-day is covered by an absence, it
   contributes nothing further (`absent_half_days += 1`). Overlapping absences
   union rather than stack — two absences covering the same half-day still cost
   only that one half-day.
3. **Subtract meetings — clamped per day, not per half.** A meeting starts in
   one half and, if it runs longer than that half's remaining hours, spills into
   the day's other half. The day's total is clamped to what's left, so an 8h
   workshop for a 6h/day member costs their whole day and stops at zero — never
   negative. A meeting that starts in an *absent* half costs nothing: absence
   beats meeting.
4. **Apply focus.** `focus` (from the same half-day's pattern version, default
   `1.0`) is applied to whatever survived steps 2–3: `net = (hours − meetings) ×
   focus`. Meetings are subtracted **before** focus, deliberately — meetings are
   booked time the member doesn't have; focus is for the diffuse loss around
   everything else (context switching, interrupts, support duty). Applying focus
   to meeting time too would pay for that overhead twice.
5. **Sum and normalize.** `net_hours = Σ` over every half-day in the window, then
   `person_days = net_hours / normal_day_hours` — the **team's** hours-per-day
   setting, not the member's own. This is what makes person-days comparable
   across members with different contracted hours: an 8h/day and a 6h/day member
   both read in the same unit.

Implementation: [`backend/app/services/team_capacity.py`](../backend/app/services/team_capacity.py)
(`compute_member_capacity`) — a pure function with no DB access, so the
arithmetic is unit-tested against hand-computed fixtures independently of the
ORM. `compute_team_capacity` runs it per member and sums.

### Worked example

Sprint 6–17 Apr 2026 (10 working days), `normal_day_hours = 8.0`:

| | Alice (8h/day, focus 0.8, full-time) | Bob (6h/day, focus 1.0, Mon–Thu + Fri AM) |
|---|---|---|
| Contracted | 20 half-days × 4h = 80.0h | 18 half-days × 3h = 54.0h |
| − absences | 1 day holiday → 72.0h | none → 54.0h |
| − meetings | 2h planning + 1h sync → 69.0h | 2h planning + 2×1h sync → 50.0h |
| × focus | × 0.8 → 55.2h | × 1.0 → 50.0h |
| ÷ 8.0 | **6.9 PD** | **6.3 PD** |

Team: `105.2h / 8.0 = 13.15 PD`, which equals `6.9 + 6.3` (rounded for display) —
the two always agree, because the divisor is shared.

Bob is a good illustration of why **presence and capacity are different
numbers**: he's *present* 9 working days, but contributes 6.3 PD, because his day
is 6h and two of his working days are half-days. The API and UI expose both
(`present_days` vs. `person_days`) rather than conflating them.

Give Bob an 8-hour, full-day workshop instead of his two short meetings, starting
in the morning: it consumes his 3h morning, spills into his 3h afternoon, and
stops there — his day costs 6h, not 8h, and his sprint drops to 44.0h / 5.5 PD.
A per-half clamp would have wrongly billed only 3h and handed back a free
afternoon.

### Public holidays

Public holidays come from **shared holiday calendars** that each team enables
([`spec/public-holidays.md`](../spec/public-holidays.md),
[ADR 0008](adr/0008-public-holidays-live-in-shared-calendars.md)), not from
per-member absences. They enter the engine at step 2, through a second lookup
beside the absence one (`holiday=` on `compute_member_capacity`):

- A half-day is a holiday for a member when an entry of any enabled calendar
  covers it and the member has no "works this holiday" exception for that day.
- Holidays and absences **union**: a half covered by both is removed once. It is
  counted **as a holiday**, because the day was not the member's to take off.
- `absent_half_days` stays the total of every half-day removed;
  `holiday_half_days` and `holiday_hours` are the holiday share of it. The
  Capacity cell shows "− public holidays" and "− leave" on separate lines, and
  the minimap draws the holiday share at the foot of each bar
  (`holiday_hours ÷ normal_day_hours`).
- An exception cancels only the holiday: leave booked on the same day still
  counts.

Enabling, disabling or editing a calendar restates capacity for every sprint it
touches, closed ones included. Sprint Available is never rewritten — a derived
project reads stale until someone pushes.

## Who counts towards the team total

Every member's chain above is always computed and shown — but a member has a
`counts_towards_capacity` flag (default `true`), and only members where it's
`true` are added into the team's total, and from there into every project's
share and any push.

This exists for people whose absences matter to the plan but whose hours are not
the team's to spend — a PO, a Scrum Master, a stakeholder. Their holidays and
meetings stay on record (so the team's calendar is complete), but they never
inflate what the team can deliver.

A few things worth knowing about the flag, from
[ADR 0005](adr/0005-capacity-membership-is-a-flag-not-a-contract-term.md):

- It's **undated**, unlike everything else that feeds capacity (which lives on
  the dated pattern version). It describes what kind of row this is, not a
  contract term — it's set once, when the member is added, and almost never
  changes.
- Because it's undated, **flipping it restates every sprint retroactively,
  including closed ones.** If someone's role genuinely changes on a date (PO →
  developer), the correct move is to close the old membership with `active_to`
  and add them again from the next day — not flip the flag.
- It's set only by an explicit action: the add/edit member dialogs, or the MCP
  `create_member` / `update_member` tools. It is never inferred from `role`,
  which stays free text that no calculation reads.
- One engine (`compute_team_capacity`) is shared by the Capacity view, the push
  preview, and the push itself, so they can never disagree about who's counted.

In the UI, every team view (Members, Working days, Absences, Meetings,
Capacity) groups counted members first, then non-counted members below a dashed
rule with a "not counted" chip, and shows a one-line summary such as *"8 members
· 6 count towards capacity · 2 tracked for absences only: Anna (PO), Ben (SM)"*
(`frontend/src/utils/capacityMembers.ts`, `CapacityMembersSummary.tsx`).

## From team person-days to a project's Available

A team can serve several projects, each with its own share:

```mermaid
flowchart LR
    T["Team PD\n(counted members only)"] -->|"× share_pct / 100"| S["Project's share of PD"]
    S -->|"× units_per_pd\n(factor projects only)"| U["Units\n(unrounded)"]
    U -->|"round half-up"| P["proposed_available\n(integer)"]
    P -->|"explicit push"| SP["sprint.available"]
```

- `share_pct` (0–100, default 100) — the fraction of the team's capacity assigned
  to this project; 0 pauses it. It is **dated**: see *Dated allocations* below. Shares across a team's projects may total over 100%; that's
  allowed and only raises an amber over-allocation warning, never a block.
- `available_source`:
  - **`manual`** (default) — Available is typed by hand as always; team capacity
    is shown only as a reference, nothing is derived.
  - **`factor`** — `available = team_PD × share_pct/100 × units_per_pd`, where
    `units_per_pd` is a user-set float (e.g. `1.0` for a project whose unit is
    days, or points-per-day for story points).
  - **`velocity`** — reserved for a future phase; nothing currently writes it.
- **Rounding happens exactly once**, half-up (`Decimal(...).quantize(...,
  ROUND_HALF_UP)` — deliberately *not* Python's `round()`, which rounds `2.5` down
  to `2` via banker's rounding), on the final per-sprint value for `factor`
  projects only. Every sprint rounds independently, so a PI total is the sum of
  the stored integers, not a re-rounded sum of the floats.
- The result is only ever written to `sprint.available` through an **explicit
  push** (`POST /api/v1/teams/{team_id}/push`, previewed via
  `GET/POST /api/v1/projects/{project_id}/team-capacity/preview`) — never as a
  side effect of editing a team or a member, since that write could land in a
  project someone else is holding the edit lock on. Sprints belonging to
  `closed` PIs are never written.

Worked from the example above: 70% share, 1.5 pts/PD →
`13.15 × 0.70 = 9.205 PD`, `9.205 × 1.5 = 13.808` → rounds to **14 pts pushed**.

## Resource allocation: whose capacity a project gets

The diagram above is the simple case: the whole team at one percentage. An
assignment's **Resource allocation** has three modes (`spec/teams.md` §6.3), and
all three reduce to one question per member and half-day: *what fraction of this
member does the project get?* That fraction is a **weight against the member's
contract, taken per pattern version**, so absences reduce every share in
proportion and a contract change mid-sprint is exact.

| Mode | Stored as | Weight of member `m` |
|---|---|---|
| **Whole team** | `all_members = 1`, `share_pct` or `share_days`, optional per-member overrides | the member's override, else the assignment's share |
| **Specific members** | `all_members = 0` + `team_project_allocation_members` rows | as above for the ticked members; 0 for everyone else ([ADR 0009](adr/0009-an-assignment-can-count-only-some-members.md)) |
| **Remaining capacity** | `share_remaining = 1`, `all_members = 1`, no member rows; `share_pct`/`share_days` ignored | `max(0, 1 − Σ weight of m's shares in the team's other projects)` |

A share in **days a week** is a fraction of that member's contract: 2 days is 40%
of a full-timer and 50% of a 4-day contract
([ADR 0010](adr/0010-shares-in-days-are-a-proportion-of-the-contract.md)).

The code lives in
[`assignment_scope.py`](../backend/app/services/assignment_scope.py):
`load_scopes` reads a team's assignments once, `share_for(assignment, scope,
member)` answers the question above, and the Capacity view, push preview, push
and staleness check all go through it.

- **The uniform fast path.** When every counted member gives the same percentage
  (`is_uniform_pct`), project PD is computed as before per-member shares
  existed: counted members' PD × share. The Specific members dialog normalises to
  this on submit — if every ticked member has the same percentage it sends that
  as `share_pct` with no overrides — so existing numbers stay identical down to
  the last digit of the float.
- **How the remainder is worked out.** The scope of the remaining project carries
  `remaining_from`, the team's other assignments with their scopes, and
  `share_for` builds `Share(remaining_of=…)` from them. Remainders sit there and
  never in `overrides`, so they don't leak into the API's `member_shares`. A
  remainder never depends on another remainder (one per team), so there are no
  cycles and order doesn't matter. `load_scope` for a single remaining assignment
  (push, staleness) has to load its sibling assignments for the same reason.
- **One per team on any date**, checked date by date by `remaining_clash` in
  `services/allocation_timeline.py`, so the remainder can pass from a project that
  ends to the next one. A second one on the same date gets a readable
  `409 REMAINING_TAKEN` naming the holder and the date. Sending a
  share or members with `remaining: true` is a plain 422 from the schema. Giving
  the remaining project a share or a scope later turns `remaining` off.

### Worked example

Portal has Anna and Bruno to itself (Specific members, 100%); Billing books Carla
for 2 days a week and Dario at 50%; Search takes the remaining capacity. Everyone
is full-time (5 days).

| Member | Portal | Billing | Search (remaining) | Load |
|---|---|---|---|---|
| Anna | 100% | — | 0 | 100% |
| Bruno | 100% | — | 0 | 100% |
| Carla | — | 2 d | 3 d | 100% |
| Dario | — | 50% | 50% | 100% |

Now raise Dario's Billing share to 70%: Search's Dario drops to 30% at once, with no
edit to Search. That is the point of a live remainder — a figure filled in once
would drift and leave slack nobody sees.

### Load and over-allocation

`member_loads` gives each counting, still-active member's load across every
project that counts them, converted to days against the contract in force
**today** — it describes the week being planned now:

- `days_per_week` and `share_pct` — the total booked, all projects included;
- `remaining_days` — `max(0, contracted − days booked by the non-remaining
  projects)`. It is always reported, even when no project takes the remainder,
  so the dialog can say who is fully booked without another request.

A remaining project brings a load up to exactly 100% and never past it. A member
whose fixed shares already exceed their contract gets nothing from the remainder
and stays flagged over 100% by name — the remainder neither causes nor hides that.

### Staleness

Changing project Y's share moves the numbers of the team's remaining project X
too. Push status is worked out on demand, so X reads stale at its next check, as
long as the client asks again: every assignment write invalidates
`teamCapacityStatus` and `teamCapacityPreview` for **all** projects of the team,
not only the one edited (`useTeamProjects.ts`). As with every share, nothing is
written to `sprint.available` until someone pushes.

## Dated allocations and periods

An assignment has a **period** (`active_from` – `active_to`, inclusive, either
open) and a list of **allocation versions** inside it — mode, share, members and
their own shares — under the dated-version rules of ADR 0019
([ADR 0020](adr/0020-a-team-assignment-has-a-period-and-dated-allocations.md)).
The Available source and `units_per_pd` are not dated.

`project_window` (`services/allocation_timeline.py`) computes one project's PD for
one sprint: the sprint is **cut at every change date** inside it — a version
start, a period start, the day after a period end — and each piece is counted
with the allocations in force on it, the remainder taking what the others leave
on that piece. A sprint only partly inside the period has `coverage = part`; one
wholly outside has `none` and is not fed: the push leaves its Available alone.

The **team calendar** (`services/team_calendar.py`) is made of the sprints of the
projects served on each date. There is no anchor project: a sprint overlapping a
column already taken from another project is skipped, the earlier-starting
assignment winning. A span with no project served is reported as `unserved`.

Every change — a version, a period, an end-and-continue — is planned in memory by
`allocation_changes.plan_change`; the preview runs the report before and after the
plan over every served project, and the write stores the same plan.

## API

`GET /api/v1/teams/{team_id}/capacity` returns `TeamCapacityResponse`
([`backend/app/schemas/team_capacity.py`](../backend/app/schemas/team_capacity.py)):

```
TeamCapacityResponse
├── normal_day_hours: float
├── has_projects: bool                 # false ⇒ team serves no project ⇒ no sprint calendar
├── unserved: [DateSpan]               # spans inside the window with no project served
├── sprints: [CapacitySprint]          # the columns
│     ├── label ("{PI}.{n}"), start_date, end_date
│     └── computable: bool             # false if either date is missing
├── members: [MemberCapacityRow]
│     ├── counts_towards_capacity: bool
│     └── cells: [CapacityBreakdown | null]   # positional, one per sprint
├── team: [CapacityBreakdown | null]   # totals over counting members, per sprint
└── projects: [ProjectCapacityRow]
      ├── share_pct, available_source, units_per_pd, active_from, active_to
      ├── coverage: ["full" | "part" | "none"], allocation_counts: [int]   # per sprint
      └── person_days / units / proposed_available: lists, one per sprint
```

`CapacityBreakdown` carries the full chain from the diagram above —
`contracted_half_days`, `contracted_hours`, `absent_half_days`, `holiday_half_days`, `holiday_hours`,
`hours_after_absences`, `meeting_hours`, `hours_after_meetings`, `net_hours`,
`person_days`, `present_days` — so any figure in the UI is traceable back to the
inputs that produced it.

A cell is `null`, never `0`, when its sprint is missing a start or end date:
unknown and "no capacity" are different facts, and a `0` would misreport a team
that just hasn't dated a sprint yet as a team with nothing to give.

## Frontend: the Capacity view

`frontend/src/components/TeamCapacityView.tsx` — a table of members × sprints (6
sprint columns per page), with a "Team" total row and, below it, one row per
served project. Non-counted members appear last, dimmed, under a dashed rule.

Each cell (`CapacityCell.tsx`) shows the summary collapsed:

```
6.9 PD
55.2 h
9 d present · 6.9 PD
```

and expands on click into the full chain — contracted → absences → meetings →
focus → ÷ `normal_day_hours` — so a surprising number is always one click from
its explanation. There is deliberately **no bar or color-coding here**: this
view is about how much capacity exists, not about whether it's been used up.

A minimap above the table (`capacityMinimap.ts`) shows, per calendar month,
person-days *lost* to absences and meetings — explicitly excluding focus, since
focus is a standing property of a member's contract rather than something that
happened in a given month. A sprint that straddles a month boundary splits its
loss proportionally.

## The other bar: sprint effort vs. Available

Separately, every sprint header on the PI board shows a thin bar
(`frontend/src/components/CapacityBar.tsx`) comparing **used** effort (the sum of
placed PBI/bug points) against that sprint's **Available** budget — the value the
team-capacity push (above) may have written, or a value typed by hand for
`manual` projects. Color thresholds:

| Condition | Color |
|---|---|
| `available <= 0` and `used > 0` | red — over-committed against no budget |
| `available <= 0` and `used == 0` | gray — nothing set yet |
| `used / available > 1` | red — over capacity |
| `used / available >= 0.85` | amber — near capacity |
| otherwise | blue |

This is the feature described in `spec/specification.md` §11 (Design System);
it has no relationship to `counts_towards_capacity` or to the per-member engine
beyond the fact that a push can populate the number this bar measures against.

## The PI Team report

The PI board's Reports modal has a **Team** type (Markdown and PDF, and
`export_pi_report(report_type="team")` over MCP), specified in
[`spec/teams.md`](../spec/teams.md) §7.7 and built in
[`backend/app/services/team_report.py`](../backend/app/services/team_report.py).
It reads this engine and nothing else. Each per-sprint cell is one
`compute_member_capacity` call with the Capacity view's absence and holiday
lookups and **no meeting lookup**, reported as `absent_half_days / 2` over
`contracted_half_days / 2`, with `holiday_half_days` split out. The report and
the view therefore agree by construction, and
`tests/integration/test_team_report.py` checks them against
`GET /teams/{id}/capacity`. An absence's `label` is never read. Leave shows only
as "Absent", and a test plants a distinctive label and asserts that it reaches
neither the Markdown nor the PDF.

## See also

- [`spec/teams.md`](../spec/teams.md) §3 (members, pattern versions), §5
  (capacity computation, the authoritative formula), §6 (projects, shares,
  Available; §6.3.4 remaining capacity), §7.6 (Capacity view UI spec)
- [ADR 0005](adr/0005-capacity-membership-is-a-flag-not-a-contract-term.md) —
  why `counts_towards_capacity` is undated
- [ADR 0009](adr/0009-an-assignment-can-count-only-some-members.md),
  [ADR 0010](adr/0010-shares-in-days-are-a-proportion-of-the-contract.md),
  [ADR 0012](adr/0012-one-project-can-take-the-remaining-capacity.md) — specific
  members, shares in days, the remaining capacity
- [`backend/app/services/assignment_scope.py`](../backend/app/services/assignment_scope.py) —
  who a project counts, each member's share, loads
- [`backend/app/services/team_capacity.py`](../backend/app/services/team_capacity.py) —
  the pure arithmetic
- [`backend/app/services/team_capacity_report.py`](../backend/app/services/team_capacity_report.py) —
  loads ORM rows and assembles the API response
- [`backend/app/services/team_report.py`](../backend/app/services/team_report.py) —
  the PI Team report, over the same engine
- [`backend/tests/unit/test_team_capacity.py`](../backend/tests/unit/test_team_capacity.py) —
  the worked examples as tests
