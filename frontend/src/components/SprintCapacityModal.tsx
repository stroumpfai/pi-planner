import { useState } from 'react'
import { useDiscardGuard } from '@/hooks/useDiscardGuard'
import * as Dialog from '@radix-ui/react-dialog'
import { useSetTeamAvailable, useUpdateSprint } from '@/hooks/useSprints'
import { fmtDateTime } from '@/utils/dates'
import { teamColor } from '@/utils/teamColors'
import { DateInput } from './DateInput'
import type { Sprint, SprintTeamAvailable } from '@/types'

interface Props {
  readonly open: boolean
  readonly sprint: Sprint
  readonly piId: string
  readonly onClose: () => void
}

const isDerived = (team: SprintTeamAvailable) => team.available_source !== 'manual'
const pushedText = (team: SprintTeamAvailable) =>
  team.pushed_at ? `pushed ${fmtDateTime(team.pushed_at)}` : 'never pushed'

/**
 * Edit one sprint's budget and dates.
 *
 * **Available goes read-only when a team derives it** (§6.4). The dates do not:
 * no team write touches them, and taking the only editor for them away would cost
 * the board something teams never claimed. Writing a derived Available here would
 * earn a 409 `AVAILABLE_IS_DERIVED` and, if it somehow landed, be reverted by the
 * next push with nothing in between to show the plan changed twice.
 *
 * **With several teams, Available is per team** (ADR 0028): each team that types
 * its budget has a field, each that derives it shows its number read-only, and
 * the sprint's Available is their sum — shown, never typed.
 */
export function SprintCapacityModal({ open, sprint, piId, onClose }: Props) {
  const teams = sprint.team_available ?? []
  const perTeam = teams.length > 1
  const only = teams.length === 1 ? teams[0] : null
  const derived = only !== null && isDerived(only)

  const initialByTeam = () => Object.fromEntries(teams.map((team) => [team.team_id, String(team.available)]))
  const [available, setAvailable] = useState(String(sprint.available ?? 0))
  const [byTeam, setByTeam] = useState<Record<string, string>>(initialByTeam)
  const [startDate, setStartDate] = useState(sprint.start_date ?? '')
  const [endDate, setEndDate] = useState(sprint.end_date ?? '')
  const [error, setError] = useState<string | null>(null)
  const update = useUpdateSprint(piId)
  const setTeamAvailable = useSetTeamAvailable(piId)
  const saving = update.isPending || setTeamAvailable.isPending

  function handleClose() {
    setAvailable(String(sprint.available ?? 0))
    setByTeam(initialByTeam())
    setStartDate(sprint.start_date ?? '')
    setEndDate(sprint.end_date ?? '')
    setError(null)
    onClose()
  }

  const parsed = (text: string) => {
    const value = Number.parseInt(text, 10)
    return Number.isNaN(value) || value < 0 ? null : value
  }
  const total = teams.reduce((sum, team) => sum + (parsed(byTeam[team.team_id] ?? '') ?? 0), 0)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const val = parsed(available)
    if (!perTeam && !derived && val === null) {
      setError('Available must be 0 or greater')
      return
    }
    const typed = teams.filter((team) => !isDerived(team))
    if (perTeam && typed.some((team) => parsed(byTeam[team.team_id] ?? '') === null)) {
      setError('Available must be 0 or greater')
      return
    }
    setError(null)
    try {
      await update.mutateAsync({
        sprintId: sprint.system_id,
        body: {
          // Omitted entirely on a derived sprint: sending the value back
          // unchanged would still be a write the API refuses. Omitted with
          // several teams too — the total is their sum, never typed.
          ...(derived || perTeam ? {} : { available: val ?? 0 }),
          start_date: startDate || null,
          end_date: endDate || null,
        },
      })
      if (perTeam) {
        // Only what moved: a team's unchanged number is not a write.
        for (const team of typed) {
          const value = parsed(byTeam[team.team_id] ?? '') ?? 0
          if (value === team.available) continue
          await setTeamAvailable.mutateAsync({ sprintId: sprint.system_id, teamId: team.team_id, available: value })
        }
      }
      handleClose()
    } catch {
      setError('Failed to update sprint')
    }
  }

  const label = `Sprint ${(sprint.sprint_index ?? 0) + 1}`
  const inputClass = 'w-full border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 rounded-sm px-3 py-2 text-sm focus:outline-hidden focus:ring-2 focus:ring-blue-500'
  const lockedClass = `${inputClass} bg-band/60 text-gray-500 dark:text-gray-400`

  // Esc, an outside click and Cancel ask first when something was entered (UX backlog #6).
  const guard = useDiscardGuard({ open, onClose: handleClose, values: { available, byTeam, startDate, endDate } })

  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) guard.requestClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/30 z-40" />
        <Dialog.Content {...guard.contentProps}
          aria-describedby={undefined}
          className={`fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 bg-white dark:bg-gray-800 rounded-lg shadow-xl p-6 max-h-[90vh] overflow-y-auto ${perTeam ? 'w-96' : 'w-80'}`}
        >
          <Dialog.Title className="text-base font-semibold text-gray-900 dark:text-gray-100 mb-4">
            Edit {label}
          </Dialog.Title>
          <form onSubmit={handleSubmit} className="space-y-4">
            {perTeam ? (
              <fieldset>
                <legend className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                  Available per team
                </legend>
                <ul className="space-y-2">
                  {teams.map((team, index) => {
                    const locked = isDerived(team)
                    const id = `sprint-available-${team.team_id}`
                    return (
                      <li key={team.team_id}>
                        <div className="flex items-center gap-2">
                          <label htmlFor={id} className="flex-1 min-w-0 flex items-center gap-1.5 text-sm text-gray-700 dark:text-gray-300">
                            <span className={`shrink-0 w-2 h-2 rounded-full ${teamColor(team.color).solid}`} aria-hidden="true" />
                            <span className="truncate">{team.team_name}</span>
                          </label>
                          <input
                            id={id}
                            type="number"
                            min="0"
                            value={byTeam[team.team_id] ?? ''}
                            onChange={(e) => setByTeam((current) => ({ ...current, [team.team_id]: e.target.value }))}
                            autoFocus={!locked && teams.findIndex((t) => !isDerived(t)) === index}
                            readOnly={locked}
                            aria-readonly={locked || undefined}
                            className={`${locked ? lockedClass : inputClass} w-24!`}
                          />
                        </div>
                        {locked && (
                          <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                            Derived from the team — {pushedText(team)}. Change it by updating projects from the team.
                          </p>
                        )}
                      </li>
                    )
                  })}
                </ul>
                <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
                  Sprint Available: <span className="font-semibold tabular-nums">{total}</span> — the sum of the teams.
                </p>
              </fieldset>
            ) : (
              <div>
                <label htmlFor="sprint-available" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                  Available (story points)
                </label>
                <input
                  id="sprint-available"
                  type="number"
                  min="0"
                  value={available}
                  onChange={(e) => setAvailable(e.target.value)}
                  autoFocus={!derived}
                  readOnly={derived}
                  aria-readonly={derived || undefined}
                  className={derived ? lockedClass : inputClass}
                />
                {derived && (
                  <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                    Derived from team {only.team_name} — {pushedText(only)}. Change it by updating
                    projects from the team. The dates below are still yours.
                  </p>
                )}
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="sprint-start" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                  Start date
                </label>
                <DateInput
                  id="sprint-start"
                  value={startDate}
                  onChange={setStartDate}
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor="sprint-end" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                  End date
                </label>
                <DateInput
                  id="sprint-end"
                  value={endDate}
                  onChange={setEndDate}
                  className={inputClass}
                />
              </div>
            </div>

            {error && (
              <p className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 rounded-sm px-3 py-2">{error}</p>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={guard.requestClose} className="px-3 py-1.5 text-sm text-gray-600 dark:text-gray-300 hover:text-gray-800 dark:hover:text-gray-100">
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-1.5 text-sm bg-blue-600 text-white rounded-sm hover:bg-blue-700 disabled:opacity-50"
              >
                {saving ? 'Saving…' : 'Save'}
              </button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
      {guard.confirm}
    </Dialog.Root>
  )
}
