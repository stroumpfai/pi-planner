import { useState } from 'react'
import { useDiscardGuard } from '@/hooks/useDiscardGuard'
import * as Dialog from '@radix-ui/react-dialog'
import { OwnershipFields } from '@/components/OwnershipFields'
import { ResourceAllocationField } from '@/components/ResourceAllocationField'
import { useTeamMembers } from '@/hooks/useTeamMembers'
import { useUpdateAssignment } from '@/hooks/useTeamProjects'
import { useTeamOn } from '@/hooks/useTeams'
import { useProjectVelocity } from '@/hooks/useTeamAchievement'
import { errorDetail } from '@/services/api'
import { assignmentErrorCode } from '@/services/teamProjects'
import type { TeamAssignment } from '@/types'
import {
  allocationFields,
  allocationOf,
  remainingOption,
  type Allocation,
} from '@/utils/allocation'
import { activeOn, fmtStart } from '@/utils/assignmentPeriod'
import { fmtDate } from '@/utils/dates'
import { parseAreaPaths } from '@/utils/ownership'

interface Props {
  readonly open: boolean
  readonly teamId: string
  readonly assignment: TeamAssignment
  /** Every project the team serves, for what the remaining capacity would take. */
  readonly assigned: readonly TeamAssignment[]
  readonly onClose: () => void
}

/** How many closed sprints the suggestion measures, and the range it may be set to (§6.3). */
const DEFAULT_SPRINTS = 3
const SPRINT_CHOICES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const

/** Two decimals, without trailing noise: 1.4166… → "1.42", 2 → "2". */
const roundFactor = (value: number) => String(Math.round(value * 100) / 100)

const CHANGED_MESSAGE =
  'This assignment changed while you had it open — the list has been refreshed. Check the current values and try again.'

/**
 * Change a project's allocation, its conversion, or where its Available comes
 * from (§6.3, §6.4).
 *
 * The allocation edited is the **version in force on the row's date**, corrected
 * in place — the dialog says which. A change from a later date is a new version,
 * made in the Versions drawer, so this dialog never splits the history.
 */
export function EditAssignmentModal({ open, teamId, assignment, assigned, onClose }: Props) {
  const update = useUpdateAssignment(teamId)
  const { data: teamOn } = useTeamOn(teamId, open ? assignment.as_of : '')
  const { data: members } = useTeamMembers(teamId)

  const [allocation, setAllocation] = useState<Allocation>(() => allocationOf(assignment))
  const [source, setSource] = useState<'manual' | 'factor'>(
    assignment.available_source === 'factor' ? 'factor' : 'manual',
  )
  const [unitsPerPd, setUnitsPerPd] = useState(String(assignment.units_per_pd))
  const initialPaths = assignment.area_paths ?? []
  const wasDefault = assignment.is_default ?? false
  const [areaPaths, setAreaPaths] = useState(initialPaths.join('\n'))
  const [isDefault, setIsDefault] = useState(wasDefault)
  const [error, setError] = useState<string | null>(null)
  const [sprintCount, setSprintCount] = useState(DEFAULT_SPRINTS)

  // Fetched only while the factor input it belongs to is on screen.
  const velocity = useProjectVelocity(
    teamId,
    assignment.project_id,
    sprintCount,
    open && source === 'factor',
  )
  const measured = velocity.data
  const usedSprints = measured?.sprints.length ?? 0

  const loads = teamOn?.member_loads ?? []
  const remaining = remainingOption(
    assigned.filter((a) => activeOn(a, assignment.as_of)),
    loads,
    assignment.project_id,
  )
  const versions = assignment.allocation_count ?? 1

  const onSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    setError(null)
    const order = (members ?? []).map((m) => m.system_id)
    const nameOf = (id: string) => members?.find((m) => m.system_id === id)?.name ?? 'a member'
    const allocated = allocationFields(allocation, order, nameOf)
    if (!allocated.ok) {
      setError(allocated.error)
      return
    }
    const paths = parseAreaPaths(areaPaths)
    const pathsMoved = paths.join('\n') !== initialPaths.join('\n')
    // The allocation only when it moved, so a conversion edit stays one.
    const initial = allocationFields(allocationOf(assignment), order, nameOf)
    const moved = !initial.ok || JSON.stringify(initial.fields) !== JSON.stringify(allocated.fields)
    try {
      await update.mutateAsync({
        projectId: assignment.project_id,
        // The tag of the row this form was opened on, not a fresh one (§4.2).
        etag: assignment.etag ?? '',
        body: {
          // The date the row was read on, already moved into the period: the
          // version shown is the version edited (ADR 0020).
          as_of: assignment.as_of,
          ...(moved ? allocated.fields : {}),
          available_source: source,
          units_per_pd: Number(unitsPerPd),
          // Only when moved: sending the paths back re-applies the rules to every item.
          ...(pathsMoved ? { area_paths: paths } : {}),
          ...(isDefault && !wasDefault ? { is_default: true } : {}),
        },
      })
      onClose()
    } catch (err) {
      const code = assignmentErrorCode(err)
      setError(
        code === 'STALE'
          ? CHANGED_MESSAGE
          : code === 'REMAINING_TAKEN' || code === 'AREA_PATH_TAKEN'
            ? (errorDetail(err)?.message ?? 'Another project already takes the remaining capacity.')
            : 'Could not save the assignment — please try again.',
      )
    }
  }

  // Esc, an outside click and Cancel ask first when something was entered (UX backlog #6).
  const guard = useDiscardGuard({ open, onClose: onClose, values: { allocation, source, unitsPerPd, areaPaths, isDefault } })

  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) guard.requestClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/40 z-40" />
        <Dialog.Content {...guard.contentProps}
          aria-describedby={undefined}
          className="fixed z-50 left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 bg-white dark:bg-gray-800 rounded-lg shadow-xl p-6 w-full max-w-md max-h-[90vh] overflow-y-auto"
        >
          <Dialog.Title className="text-base font-semibold text-gray-900 dark:text-gray-100">
            {assignment.project_name}
          </Dialog.Title>

          <form onSubmit={onSubmit} className="mt-4 space-y-4">
            <p className="text-xs text-gray-500 dark:text-gray-400">
              {versions > 1
                ? `Corrects the allocation version from ${fmtStart(assignment.allocation_from)}, in force on ${fmtDate(assignment.as_of)}. `
                : 'Corrects the allocation. '}
              For a change from a later date, add a version in Versions.
            </p>
            <ResourceAllocationField
              teamId={teamId}
              value={allocation}
              onChange={setAllocation}
              remaining={remaining}
            />

            <fieldset>
              <legend className="text-sm font-medium text-gray-700 dark:text-gray-300">Available</legend>
              <label className="mt-2 flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
                <input
                  type="radio"
                  name="available_source"
                  value="manual"
                  checked={source === 'manual'}
                  onChange={() => setSource('manual')}
                />
                Typed by hand
              </label>
              <label className="mt-2 flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
                <input
                  type="radio"
                  name="available_source"
                  value="factor"
                  checked={source === 'factor'}
                  onChange={() => setSource('factor')}
                />
                Derived from the team
              </label>
            </fieldset>

            {source === 'factor' && (
              <div>
                <label htmlFor="edit-units" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                  {assignment.effort_unit} per person-day
                </label>
                <input
                  id="edit-units"
                  name="units_per_pd"
                  type="number"
                  step="any"
                  value={unitsPerPd}
                  onChange={(e) => setUnitsPerPd(e.target.value)}
                  className="mt-1 block w-32 rounded-md border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 shadow-xs focus:border-blue-500 focus:ring-blue-500 sm:text-sm"
                />

                {/* A suggestion only (§6.3, §7): it fills the input, never saves or pushes.
                    With nothing measured there is nothing to suggest, so nothing shows. */}
                {measured != null && measured.velocity != null && (
                  <div
                    role="group"
                    aria-label="Measured velocity"
                    className="mt-3 rounded-xl bg-canvas shadow-soft-inset px-3 py-2"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <p className="text-xs text-gray-600 dark:text-gray-300">
                        Last {usedSprints} closed sprint{usedSprints === 1 ? '' : 's'}
                        {usedSprints < measured.sprints_requested && ` (of ${measured.sprints_requested} asked)`}
                        {': '}
                        <span className="font-semibold tabular-nums text-gray-900 dark:text-gray-100">
                          {measured.velocity.toFixed(2)} {measured.effort_unit}/PD
                        </span>
                      </p>
                      <button
                        type="button"
                        onClick={() => setUnitsPerPd(roundFactor(measured.velocity ?? 0))}
                        className="shrink-0 px-2.5 py-1 text-xs font-medium text-gray-700 dark:text-gray-200 bg-canvas shadow-soft-sm hover:shadow-soft-hover rounded-md"
                      >
                        Use this value
                      </button>
                    </div>
                    <div className="mt-1.5 flex items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400">
                      <label htmlFor="edit-velocity-sprints">Closed sprints to measure</label>
                      <select
                        id="edit-velocity-sprints"
                        value={sprintCount}
                        onChange={(e) => setSprintCount(Number(e.target.value))}
                        className="rounded-md border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 py-0 pl-2 pr-7 text-xs"
                      >
                        {SPRINT_CHOICES.map((n) => (
                          <option key={n} value={n}>{n}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}
              </div>
            )}

            <p className="text-xs text-gray-400 dark:text-gray-500">
              Changing either writes nothing to {assignment.project_name}. Capacity reaches a sprint
              only through an explicit update.
            </p>

            <OwnershipFields
              idPrefix="edit-assignment"
              teamId={teamId}
              projectId={assignment.project_id}
              areaPaths={areaPaths}
              onAreaPaths={setAreaPaths}
              isDefault={isDefault}
              onDefault={setIsDefault}
              wasDefault={wasDefault}
              initialAreaPaths={initialPaths}
            />

            {error && <p role="alert" className="text-xs text-red-600">{error}</p>}

            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={guard.requestClose}
                className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-md hover:bg-gray-50 dark:hover:bg-gray-600"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={update.isPending}
                className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md disabled:opacity-50"
              >
                {update.isPending ? 'Saving…' : 'Save'}
              </button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
      {guard.confirm}
    </Dialog.Root>
  )
}
