import { fmtDate, fmtDateTime } from '@/utils/dates'
import { CapacityBar } from './CapacityBar'
import type { Sprint, SprintHoliday, SprintTeamAvailable } from '@/types'
import { holidaySpan } from '@/utils/holidayGrid'
import { teamColor } from '@/utils/teamColors'

interface Props {
  readonly sprint: Sprint
  readonly usedEffort: number
  readonly unit?: string
  readonly onEditCapacity?: () => void
  /**
   * Holidays from the serving teams' calendars that cost them working time in this
   * sprint (public-holidays.md §8.1). Empty, and nothing is drawn, otherwise.
   */
  readonly holidays?: readonly SprintHoliday[]
  /** Today falls in this sprint: an accent top border, matching the tint down its column. */
  readonly isCurrent?: boolean
}

/**
 * One sprint column's head: its name, its dates, and its budget (§6.4, §6.6).
 *
 * The budget is where team data becomes visible inside a project, and it has two
 * shapes. **Hand-typed** is the pencil, unchanged since before teams existed.
 * **Derived** is read-only, with the team it came from and the timestamp of the
 * push that wrote it — because the number alone cannot say which it is: 14 pts
 * typed and 14 pts pushed read identically, and a stale figure has to read as
 * stale rather than as somebody's current intention.
 *
 * The pencil stays on a derived sprint — the dialog behind it still owns the
 * sprint's **dates**, which no team writes. It is the Available field inside that
 * turns read-only, so the one thing the API would refuse with 409
 * `AVAILABLE_IS_DERIVED` is also the one thing the form stops offering.
 *
 * **Several teams** (ADR 0028): the bar is the sprint as a whole — everything
 * placed against the sum of what the teams give — and one line per team under it
 * sets the load that team owns against its own Available, because a sprint that
 * fits in total can still overload one team. Load no team owns gets a line of
 * its own, so the lines add up to the bar.
 */
export function SprintColumnHeader({ sprint, usedEffort, unit, onEditCapacity, holidays = [], isCurrent = false }: Props) {
  const label = `Sprint ${(sprint.sprint_index ?? 0) + 1}`
  const dates = sprint.start_date ?? sprint.end_date
    ? `${fmtDate(sprint.start_date)} – ${fmtDate(sprint.end_date)}`
    : null
  const teams = sprint.team_available ?? []
  const only = teams.length === 1 ? teams[0] : null
  const derived = only !== null && only.available_source !== 'manual'
  // With several teams the pencil always has something to edit unless all derive.
  const allDerived = teams.length > 0 && teams.every((team) => team.available_source !== 'manual')
  const unowned = sprint.unowned_load ?? 0

  return (
    <div
      data-current={isCurrent || undefined}
      className={`group p-2 border-b border-white/50 space-y-1 border-t-2 ${
        isCurrent ? 'border-t-blue-500 bg-blue-500/6' : 'border-t-transparent bg-canvas'
      }`}
    >
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-gray-700 dark:text-gray-300">{label}</span>
        <span className="flex items-center gap-1.5">
          {derived && (
            <span
              className="text-[10px] text-gray-400 dark:text-gray-500"
              title={`Available is derived from team ${only.team_name} and is read-only here`}
            >
              🔒 {only.team_name}
            </span>
          )}
          {onEditCapacity && (
            <button
              type="button"
              onClick={onEditCapacity}
              className="text-xs text-gray-400 hover:text-blue-500 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity"
              title={allDerived ? 'Edit sprint dates' : 'Edit Available'}
            >
              ✎
            </button>
          )}
        </span>
      </div>
      {/* The chip shares the dates' row, right-aligned, so a sprint with
          holidays is no taller than its neighbours and the bars stay level. */}
      {(dates || holidays.length > 0) && (
        <div className="flex items-center justify-between gap-1 min-w-0">
          <p className="text-xs text-gray-400 dark:text-gray-500 truncate">{dates}</p>
          {holidays.length > 0 && (
            <span
              className="shrink-0 text-[10px] leading-4 px-1.5 rounded-sm bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300"
              title={holidays
                .map((h) => {
                  // Named only where it tells something: several teams, and not all of them.
                  const teamNames = h.team_names ?? []
                  const forTeams = teams.length > 1 && teamNames.length > 0 && teamNames.length < teams.length
                    ? ` · ${teamNames.join(', ')}`
                    : ''
                  return `${h.label} · ${holidaySpan(h)} · ${h.calendar_name}${forTeams}`
                })
                .join('\n')}
            >
              {holidays.length} public {holidays.length === 1 ? 'holiday' : 'holidays'}
            </span>
          )}
        </div>
      )}
      <CapacityBar used={usedEffort} available={sprint.available ?? 0} unit={unit} />
      {derived && (
        <p className="text-[10px] text-gray-400 dark:text-gray-500">
          {only.pushed_at ? `pushed ${fmtDateTime(only.pushed_at)}` : 'never pushed'}
        </p>
      )}
      {teams.length > 1 && (
        <ul aria-label={`${label} by team`} className="space-y-0.5">
          {teams.map((team) => <TeamLine key={team.team_id} team={team} unit={unit} />)}
          {unowned > 0 && (
            <li
              className="flex items-center gap-1.5 text-[10px] text-gray-500 dark:text-gray-400"
              title="Effort placed here that no team owns: it counts in the sprint, in no team's load"
            >
              <span className="shrink-0 w-2 h-2 rounded-full border border-dashed border-gray-400" aria-hidden="true" />
              <span className="truncate">No team</span>
              <span className="ml-auto shrink-0 tabular-nums">{unowned}</span>
            </li>
          )}
        </ul>
      )}
    </div>
  )
}

/** One team's share of a sprint: the load it owns against the Available it gives. */
function TeamLine({ team, unit }: { readonly team: SprintTeamAvailable; readonly unit?: string }) {
  const load = team.load ?? 0
  const over = load > team.available
  const isDerived = team.available_source !== 'manual'
  const how = isDerived
    ? (team.pushed_at ? `derived from the team, pushed ${fmtDateTime(team.pushed_at)}` : 'derived from the team, never pushed')
    : 'typed by hand'
  return (
    <li
      className="flex items-center gap-1.5 text-[10px] text-gray-500 dark:text-gray-400"
      title={`${team.team_name}: ${load} of ${team.available}${unit ? ` ${unit}` : ''} — Available ${how}`}
    >
      <span className={`shrink-0 w-2 h-2 rounded-full ${teamColor(team.color).solid}`} aria-hidden="true" />
      <span className="truncate">{team.team_name}</span>
      {isDerived && <span aria-hidden="true">🔒</span>}
      <span className={`ml-auto shrink-0 tabular-nums ${over ? 'font-semibold text-red-600 dark:text-red-400' : ''}`}>
        {load}/{team.available}
        {over && <span className="sr-only"> over</span>}
      </span>
    </li>
  )
}
