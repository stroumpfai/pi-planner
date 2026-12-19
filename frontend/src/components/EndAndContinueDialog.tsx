import { useMemo, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { previewError, toEffect } from '@/components/AllocationVersionsDrawer'
import { ChangeEffect } from '@/components/ChangeEffect'
import { DateInput } from '@/components/DateInput'
import { ResourceAllocationField } from '@/components/ResourceAllocationField'
import { useDiscardGuard } from '@/hooks/useDiscardGuard'
import { useProjects } from '@/hooks/useProjects'
import { useTeamMembers } from '@/hooks/useTeamMembers'
import { useAllocationChangePreview, useEndAndContinue } from '@/hooks/useTeamProjects'
import { useTeamOn } from '@/hooks/useTeams'
import { errorDetail } from '@/services/api'
import { assignmentErrorCode, sprintConflicts, type SprintConflict } from '@/services/teamProjects'
import type { AllocationChange, TeamAssignment } from '@/types'
import { allocationFields, allocationOf, remainingOption, type Allocation } from '@/utils/allocation'
import { activeOn, dayAfter } from '@/utils/assignmentPeriod'
import { fmtDate } from '@/utils/dates'

interface Props {
  readonly open: boolean
  readonly teamId: string
  /** The project that ends, as listed on the tab's date. */
  readonly assignment: TeamAssignment
  readonly assigned: readonly TeamAssignment[]
  /** The tab's date, the end's default when the period has none yet. */
  readonly asOf: string
  readonly onClose: () => void
}

const INPUT =
  'mt-1 block w-full rounded-md border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 shadow-xs focus:border-blue-500 focus:ring-blue-500 sm:text-sm'

/**
 * End one project and continue with the next — the handover a team makes when
 * one project ends and a new one starts (ADR 0020).
 *
 * One write: the first assignment gets its end, the next one is created with
 * its own period and first allocation, carrying the ended one's allocation and
 * conversion over as a starting point. The next may start later than the day
 * after: a gap is allowed, and shows as "no project assigned" in Capacity.
 */
export function EndAndContinueDialog({ open, teamId, assignment, assigned, asOf, onClose }: Props) {
  const { data: projects } = useProjects()
  const { data: members } = useTeamMembers(teamId)
  const submit = useEndAndContinue(teamId)

  const [endsOn, setEndsOn] = useState(assignment.active_to ?? asOf)
  const [startsOn, setStartsOn] = useState(dayAfter(assignment.active_to ?? asOf))
  const [startsTouched, setStartsTouched] = useState(false)
  const [projectId, setProjectId] = useState('')
  const [allocation, setAllocation] = useState<Allocation>(() => allocationOf(assignment))
  const [source, setSource] = useState<'manual' | 'factor'>(
    assignment.available_source === 'factor' ? 'factor' : 'manual',
  )
  const [unitsPerPd, setUnitsPerPd] = useState(String(assignment.units_per_pd))
  const [error, setError] = useState<string | null>(null)
  const [conflicts, setConflicts] = useState<readonly SprintConflict[]>([])

  const options = useMemo(() => {
    const taken = new Set(assigned.map((a) => a.project_id))
    return (projects ?? []).filter((p) => !taken.has(p.system_id))
  }, [projects, assigned])

  const { data: teamOn } = useTeamOn(teamId, open && startsOn ? startsOn : '')
  const remaining = remainingOption(
    assigned.filter((a) => a.project_id !== assignment.project_id && activeOn(a, startsOn)),
    teamOn?.member_loads ?? [],
  )

  const nameOf = (id: string) => members?.find((m) => m.system_id === id)?.name ?? 'a member'
  const fields = allocationFields(allocation, (members ?? []).map((m) => m.system_id), nameOf)
  const gap = endsOn !== '' && startsOn !== '' && startsOn > dayAfter(endsOn)
  const overlap = endsOn !== '' && startsOn !== '' && startsOn <= endsOn
  const ready = projectId !== '' && endsOn !== '' && startsOn !== '' && !overlap && fields.ok

  const body = ready && fields.ok
    ? {
        ends_on: endsOn,
        project_id: projectId,
        starts_on: startsOn,
        ...fields.fields,
        available_source: source,
        units_per_pd: Number(unitsPerPd),
      }
    : null
  const change: AllocationChange | null = body ? { action: 'continue', ...body } : null
  const preview = useAllocationChangePreview(teamId, assignment.project_id, change)

  const guard = useDiscardGuard({ open, onClose, values: { endsOn, startsOn, projectId, allocation, source, unitsPerPd } })

  const setEnd = (iso: string) => {
    setEndsOn(iso)
    // The next project starts the day after, until the user says otherwise.
    if (!startsTouched && iso) setStartsOn(dayAfter(iso))
  }

  const onSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    setError(null)
    setConflicts([])
    if (projectId === '') {
      setError('Choose the project to continue with.')
      return
    }
    if (!fields.ok) {
      setError(fields.error)
      return
    }
    if (body === null) return
    try {
      await submit.mutateAsync({ projectId: assignment.project_id, etag: assignment.etag ?? '', body })
      onClose()
    } catch (err) {
      const code = assignmentErrorCode(err)
      if (code === 'STALE') {
        setError('This assignment changed while you had it open — the list has been refreshed. Try again.')
      } else if (code !== null) {
        setError(errorDetail(err)?.message ?? 'The change was refused.')
        setConflicts(sprintConflicts(err))
      } else {
        setError('Could not end and continue — please try again.')
      }
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) guard.requestClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/40 z-40" />
        <Dialog.Content
          {...guard.contentProps}
          aria-describedby={undefined}
          className="fixed z-50 left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 bg-white dark:bg-gray-800 rounded-lg shadow-xl p-6 w-full max-w-lg max-h-[90vh] overflow-y-auto"
        >
          <Dialog.Title className="text-base font-semibold text-gray-900 dark:text-gray-100">
            End {assignment.project_name} and continue
          </Dialog.Title>

          <form onSubmit={onSubmit} className="mt-4 space-y-4">
            <div>
              <label htmlFor="continue-ends" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                {assignment.project_name} ends on <span className="text-red-500">*</span>
              </label>
              <DateInput id="continue-ends" value={endsOn} onChange={setEnd} className={INPUT} />
            </div>

            <div>
              <label htmlFor="continue-project" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                Continue with <span className="text-red-500">*</span>
              </label>
              <select
                id="continue-project"
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className={INPUT}
              >
                <option value="">Choose a project…</option>
                {options.map((project) => (
                  <option key={project.system_id} value={project.system_id}>{project.name}</option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="continue-starts" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                Starting on <span className="text-red-500">*</span>
              </label>
              <DateInput
                id="continue-starts"
                value={startsOn}
                onChange={(iso) => { setStartsTouched(true); setStartsOn(iso) }}
                className={INPUT}
              />
              {gap && (
                <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                  No project from {fmtDate(dayAfter(endsOn))} until then, unless another one is served.
                </p>
              )}
              {overlap && <p className="mt-1 text-xs text-red-600">The next project starts after this one ends.</p>}
            </div>

            <ResourceAllocationField teamId={teamId} value={allocation} onChange={setAllocation} remaining={remaining} />

            <fieldset>
              <legend className="text-sm font-medium text-gray-700 dark:text-gray-300">Available</legend>
              <label className="mt-2 flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
                <input type="radio" name="continue_source" value="manual" checked={source === 'manual'} onChange={() => setSource('manual')} />
                Typed by hand
              </label>
              <label className="mt-2 flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
                <input type="radio" name="continue_source" value="factor" checked={source === 'factor'} onChange={() => setSource('factor')} />
                Derived from the team
              </label>
            </fieldset>
            {source === 'factor' && (
              <div>
                <label htmlFor="continue-units" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                  Effort units per person-day
                </label>
                <input
                  id="continue-units"
                  type="number"
                  step="any"
                  value={unitsPerPd}
                  onChange={(e) => setUnitsPerPd(e.target.value)}
                  className="mt-1 block w-32 rounded-md border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 shadow-xs focus:border-blue-500 focus:ring-blue-500 sm:text-sm"
                />
              </div>
            )}

            {change !== null && (
              <ChangeEffect
                effect={preview.data ? toEffect(preview.data) : undefined}
                loading={preview.isFetching}
                error={preview.error ? previewError(preview.error) : null}
                unit="PD"
              />
            )}

            {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
            {conflicts.length > 0 && (
              <ul className="text-xs text-red-600 dark:text-red-400 space-y-1 pl-4 list-disc">
                {conflicts.map((c) => (
                  <li key={`${c.pi_name}-${c.sprint_number}-${c.other_project_id}-${c.other_pi_name}-${c.other_sprint_number}`}>
                    Sprint {c.sprint_number} of {c.pi_name} runs {fmtDate(c.start_date)} to {fmtDate(c.end_date)},
                    but sprint {c.other_sprint_number} of {c.other_project_name}&rsquo;s {c.other_pi_name} runs {fmtDate(c.other_start_date)}{' '}
                    to {fmtDate(c.other_end_date)}.
                  </li>
                ))}
              </ul>
            )}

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
                disabled={submit.isPending}
                className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md disabled:opacity-50"
              >
                {submit.isPending ? 'Saving…' : 'End and continue'}
              </button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
      {guard.confirm}
    </Dialog.Root>
  )
}
