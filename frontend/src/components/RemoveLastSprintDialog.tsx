import * as Dialog from '@radix-ui/react-dialog'
import { useRemoveLastSprint, useSprintRemovalPreview } from '@/hooks/useSprints'
import { useEffortUnit } from '@/hooks/useProjects'
import { failureMessage, isAnnounced } from '@/services/api'
import { toast } from '@/stores/toastStore'
import { fmtPoints } from '@/utils/format'
import type { SprintRemovalResult } from '@/types'

interface Props {
  readonly open: boolean
  readonly piId: string
  readonly projectId: string
  readonly onClose: () => void
}

/** What to say once the sprint is gone: which groups lost their sprint, if any. */
export function removedSprintMessage(result: SprintRemovalResult): string {
  const groups = result.unscheduled_groups
  if (groups.length === 0) return `Sprint ${result.removed_sprint_number} removed.`
  const names = groups.map((g) => `“${g.name}”`).join(', ')
  return groups.length === 1
    ? `Sprint ${result.removed_sprint_number} removed. 1 group is now unscheduled: ${names}.`
    : `Sprint ${result.removed_sprint_number} removed. ${groups.length} groups are now unscheduled: ${names}.`
}

/**
 * Removing a PI's last sprint, previewed (plan-sprint-cadence.md, D3; ADR 0019's
 * "every change is previewed"). The groups planned in it are named before anything
 * happens: they stay in their swimlanes with their stories, but lose their sprint.
 */
export function RemoveLastSprintDialog({ open, piId, projectId, onClose }: Props) {
  const preview = useSprintRemovalPreview(piId, open)
  const remove = useRemoveLastSprint(piId)
  const unit = useEffortUnit(projectId)
  const data = preview.data

  const confirm = () => {
    remove.mutate(undefined, {
      onSuccess: (result) => {
        toast.info(removedSprintMessage(result))
        onClose()
      },
      // Reported in place: the dialog stays open on the reason.
      onError: () => undefined,
    })
  }

  const error = remove.error && !isAnnounced(remove.error)
    ? failureMessage(remove.error, 'Could not remove the sprint — please try again.')
    : null

  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) onClose() }}>
      <Dialog.Portal>
        {/* Above Edit PI's z-40 overlay / z-50 content, so this renders on top. */}
        <Dialog.Overlay className="fixed inset-0 bg-black/40 z-60" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed z-70 left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 bg-white dark:bg-gray-800 rounded-lg shadow-xl p-6 w-full max-w-md"
        >
          <Dialog.Title className="text-base font-semibold text-gray-900 dark:text-gray-100">
            {data ? `Remove Sprint ${data.sprint_number}?` : 'Remove the last sprint?'}
          </Dialog.Title>

          <div className="mt-3 text-sm text-gray-600 dark:text-gray-300 space-y-2">
            {preview.isLoading && <p>Checking what is planned in it…</p>}
            {preview.error && <p role="alert" className="text-red-600">Could not read what is planned in it.</p>}
            {data && !data.removable && <p role="alert" className="text-red-600 dark:text-red-400">{data.reason}</p>}
            {data && data.removable && data.groups.length === 0 && (
              <p>Nothing is planned in Sprint {data.sprint_number}.</p>
            )}
            {data && data.removable && data.groups.length > 0 && (
              <>
                <p>
                  {data.groups.length === 1 ? 'This group' : `These ${data.groups.length} groups`} will
                  be unscheduled. They stay in their swimlane with their stories.
                </p>
                <ul aria-label="Groups to unschedule" className="list-disc pl-5 space-y-0.5">
                  {data.groups.map((g) => (
                    <li key={g.system_id}>
                      <span className="font-medium">{g.name}</span>
                      {' '}· {g.feature_id != null ? `[${g.feature_id}] ` : ''}{g.feature_title}
                      {' '}· {fmtPoints(g.effort)} {unit}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>

          {error && <p role="alert" className="mt-3 text-sm text-red-600 dark:text-red-400">{error}</p>}

          <div className="mt-5 flex justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-md hover:bg-gray-50 dark:hover:bg-gray-600"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={confirm}
              disabled={!data?.removable || remove.isPending}
              className="px-4 py-2 text-sm font-medium text-white bg-red-600 hover:bg-red-700 rounded-md disabled:opacity-50"
            >
              {remove.isPending ? 'Removing…' : 'Remove sprint'}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
