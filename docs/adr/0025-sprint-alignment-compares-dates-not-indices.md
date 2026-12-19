# Sprint alignment compares dates, not indices

A team serving several projects has one sprint calendar, made of the sprints of the projects it serves on each date (ADR 0020, spec/teams.md §6.8, §7.0.1). `team_calendar.load_calendar` builds it by merging the projects' sprints **by date**: a sprint overlapping a column another project already holds is taken to be that column again, and is not counted twice. The alignment check exists to make that assumption true.

Until now the check compared sprints **by index**: for two overlapping PIs of different projects, sprint *k* of one had to carry the same dates as sprint *k* of the other. That was the wrong question:

- Two five-sprint PIs offset by one sprint conflicted on every index, although their calendars line up exactly.
- A six-sprint quarter and a five-sprint PI on the same two-week rhythm conflicted as soon as their boundaries differed. Once a project can choose its sprints per increment (plan-sprint-cadence.md), that is the normal case.
- Two coinciding sprints at different indices were never compared, so the rule did not even guarantee what the calendar relies on.

## The rule

**On days a team serves two projects, a sprint of one that overlaps a sprint of the other must have identical start and end dates.**

1. Sprints are paired by date. Every pair of dated sprints from two different projects whose ranges share a day on which the team serves both projects (both periods, ADR 0020) must be equal. A partial overlap is a conflict.
2. A sprint facing a gap in the other project's calendar, or an undated sprint, conflicts with nothing.
3. Different sprint counts, different increment boundaries and increments offset by a sprint are all accepted.
4. Enforcement is unchanged: a write that breaks alignment is refused with `409 SPRINT_DATES_MISALIGNED`, and pre-existing misalignment blocks the assignment of a second project. The conflict payload gains `other_sprint_number`, because the two sprints no longer share a number.

## Considered options

**Keep index pairing and require equal sprint counts.** Rejected: it forbids exactly the teams this change is for (quarters beside PIs), and still refuses offset increments.

**Require only that sprint boundaries fall on the same rhythm (same length, same weekday).** Rejected: a shorter innovation sprint or a holiday-shifted sprint is legitimate, and the calendar needs equal ranges, not a common period.

## Consequences

- The rule is looser in one respect: two sprints with the same index that both fall in a gap of the other project no longer need to match. They are never merged into one column, so nothing depends on them matching.
- Amends ADR 0020 and spec/teams.md §6.8.
