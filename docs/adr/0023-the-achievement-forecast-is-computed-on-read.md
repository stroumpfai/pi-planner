# The Achievement forecast is computed on read

The Achievement view forecasts each project's velocity: an average capacity and an average velocity over the team's last *N* sprints, a planning factor from the two, and a predicted velocity for every sprint (spec/achievement-forecast.md). A forecast invites storage: freeze the factor when a PI starts, or keep a row per sprint. We store nothing. The forecast is derived on every request from what the view already reads, like the rest of the view (team-achievement.md §5.6).

## The rules

1. **The window is a team setting.** `teams.forecast_sprints`, 1 to 12, default 5. It is edited in Edit team and through MCP `update_team`, exported with the team, and a change broadcasts `team:achievement:changed` so an open view refetches. Nothing else is stored: no average, factor or prediction is written anywhere.
2. **The averages run over the full calendar, never the visible window.** The report computes Capacity and Velocity for every sprint of the team's calendar, runs the rolling averages over that, and then picks the shown columns. Narrowing `from`/`to` or scrolling never moves a figure. This is the attribution rule again (team-achievement.md §4.5).
3. **Nothing looks ahead.** A sprint's figures depend only on it and the sprints before it. Ø capacity includes future sprints inside the window, as the Brief does, because their capacity is already planned. Predicted velocity uses the previous sprint's planning factor.
4. **Only measured sprints feed Ø velocity.** A sprint is measured when it has ended (`end_date` before the UTC today), its Velocity is known and it is above 0. The running sprint, a future one, and a closed sprint that achieved nothing are skipped, not averaged as 0. An unmeasured sprint carries the previous sprint's Ø velocity.
5. **Unknown is null, never zero.** A sprint with no Capacity of its own has no Ø capacity and no planning factor, so the sprint after it has no prediction. A project with no done State has no Ø velocity. The view shows each as "—".

## Considered options

**Freeze the planning factor when a PI starts.** Rejected. It is the "known-wrong number plus a recompute button" that team-achievement.md §5.6 already turned down. A late CSV import or a corrected State would leave the frozen factor wrong for the rest of the PI.

**Average over the visible columns.** Rejected. The same sprint would show different averages depending on where the reader had scrolled, and the first visible column would always average over too few sprints.

**Write the planning factor into the assignment's `units_per_pd`.** Rejected for now. The factor stays a reading, set beside the typed one, as the §6.3 suggestion in the assignment editor already is. Writing it would make the forecast change the plan it is meant to judge (team-achievement.md §7).

## Consequences

- Correcting data corrects the forecast. A late import or a fixed State moves past averages and predictions too, and every open view refetches through the same SSE event.
- The report reads the whole calendar even when the request asks for a narrow window. The cost is the same per-project queries over a few more sprints.
- Changing the window takes effect at once, for every sprint, past ones included. There is no history of which window a past prediction used.
- The running sprint's Velocity is shown as it stands but kept out of the averages. The view marks the sprint and says so beneath the table.
