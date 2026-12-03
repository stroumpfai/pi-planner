import { useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { previewError, toEffect } from '@/components/AllocationVersionsDrawer'
import { ChangeEffect } from '@/components/ChangeEffect'
import { DateInput } from '@/components/DateInput'
import { useDiscardGuard } from '@/hooks/useDiscardGuard'
import { useAllocationChangePreview, useAllocationVersions, useChangePeriod } from '@/hooks/useTeamProjects'
import { errorDetail } from '@/services/api'
import { assignmentErrorCode, sprintConflicts } from '@/services/teamProjects'
import type { AllocationChange, TeamAssignment } from '@/types'
import { fmtStart } from '@/utils/assignmentPeriod'

interface Props {
  readonly open: boolean
  readonly teamId: string
  readonly assignment: TeamAssignment
  readonly onClose: () => void
}

const INPUT =
  'mt-1 block w-full rounded-md border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 shadow-sm focus:border-blue-500 focus:ring-blue-500 sm:text-sm'

/**
 * Change the dates a team serves a project between (ADR 0020).
 *
 * Either end may be left open. After the end the project's sprints are left
 * alone: nothing is cleared, and a sprint straddling the end counts only the
 * days served. An end before a later version starts deletes that version on
 * save — said here, by date, before anything is written.
 */
export function ChangePeriodDialog({ open, teamId, assignment, onClose }: Props) {
  const initialFrom = assignment.active_from ?? ''
  const initialTo = assignment.active_to ?? ''
  const [from, setFrom] = useState(initialFrom)
  const [to, setTo] = useState(initialTo)
  const [error, setError] = useState<string | null>(null)

  const save = useChangePeriod(teamId)
  const { data: versions = [] } = useAllocationVersions(teamId, open ? assignment.project_id : null)

  const backwards = from !== '' && to !== '' && to < from
  const dirty = from !== initialFrom || to !== initialTo
  const change: AllocationChange | null =
    dirty && !backwards ? { action: 'period', active_from: from || null, active_to: to || null } : null
  const preview = useAllocationChangePreview(teamId, assignment.project_id, change)
  const dropped = (preview.data?.deletes_version_ids ?? [])
    .map((id) => versions.find((v) => v.system_id === id))
    .filter((v) => v !== undefined)

  const guard = useDiscardGuard({ open, onClose, isDirty: dirty })

  const onSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (change === null) return
    setError(null)
    try {
      await save.mutateAsync({
        projectId: assignment.project_id,
        etag: assignment.etag ?? '',
        body: { active_from: from || null, active_to: to || null },
      })
      onClose()
    } catch (err) {
      const code = assignmentErrorCode(err)
      if (code === 'STALE') {
        setError('This assignment changed while you had it open — the list has been refreshed. Try again.')
      } else if (code === 'SPRINT_DATES_MISALIGNED') {
        const conflicts = sprintConflicts(err)
        setError(
          `${errorDetail(err)?.message ?? 'The sprints do not line up.'}` +
            (conflicts.length > 0 ? ` First: sprint ${conflicts[0].sprint_number} of ${conflicts[0].pi_name}.` : ''),
        )
      } else if (code !== null) {
        setError(errorDetail(err)?.message ?? 'The change was refused.')
      } else {
        setError('Could not change the period — please try again.')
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
          className="fixed z-50 left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 bg-white dark:bg-gray-800 rounded-lg shadow-xl p-6 w-full max-w-md max-h-[90vh] overflow-y-auto"
        >
          <Dialog.Title className="text-base font-semibold text-gray-900 dark:text-gray-100">
            {assignment.project_name} — period
          </Dialog.Title>

          <form onSubmit={onSubmit} className="mt-4 space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="period-from" className="block text-sm font-medium text-gray-700 dark:text-gray-300">From</label>
                <DateInput id="period-from" value={from} onChange={setFrom} className={INPUT} />
                <p className="mt-1 text-xs text-gray-400 dark:text-gray-500">Empty: since ever.</p>
              </div>
              <div>
                <label htmlFor="period-to" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Until</label>
                <DateInput id="period-to" value={to} onChange={setTo} className={INPUT} />
                <p className="mt-1 text-xs text-gray-400 dark:text-gray-500">Empty: open.</p>
              </div>
            </div>

            {backwards && <p className="text-xs text-red-600">The period cannot end before it starts.</p>}

            <p className="text-xs text-gray-500 dark:text-gray-400">
              After the end, {assignment.project_name}&rsquo;s sprints are left as they are. A sprint across
              the end counts only the days served.
            </p>

            {dropped.length > 0 && (
              <p role="status" className="text-xs text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20 rounded-lg px-3 py-2">
                ⚠ Saving deletes {dropped.length === 1 ? 'the version' : `${dropped.length} versions`} from{' '}
                {dropped.map((v) => fmtStart(v.effective_from)).join(', ')}: {dropped.length === 1 ? 'it falls' : 'they fall'}{' '}
                outside the new period.
              </p>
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
                disabled={save.isPending || change === null}
                className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md disabled:opacity-50"
              >
                {save.isPending ? 'Saving…' : 'Save period'}
              </button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
      {guard.confirm}
    </Dialog.Root>
  )
}
