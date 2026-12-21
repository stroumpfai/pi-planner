import { useEffect, useRef, useState } from 'react'
import { useDiscardGuard } from '@/hooks/useDiscardGuard'
import * as Dialog from '@radix-ui/react-dialog'
import { Controller, useForm } from 'react-hook-form'
import { useQueryClient } from '@tanstack/react-query'
import type { AxiosError } from 'axios'
import { useUpdatePI } from '@/hooks/usePIs'
import { useProject } from '@/hooks/useProjects'
import { useAddSprint, useSprints } from '@/hooks/useSprints'
import { useTeamCapacityStatus, statusesFor } from '@/hooks/useTeamPush'
import { pisApi } from '@/services/pis'
import { sprintsApi } from '@/services/sprints'
import { DateInput } from './DateInput'
import { sprintDates, weeksLabel } from '@/utils/sprintDates'
import { termOf } from '@/utils/incrementTerm'
import { RemoveLastSprintDialog } from './RemoveLastSprintDialog'
import type { PI, Sprint } from '@/types'

type PIFormValues = {
  name: string
  description?: string
  start_date: string
  end_date: string
  iteration_path: string
}

/** A PI has 1 to 26 sprints (plan-sprint-cadence.md, D1). */
const MAX_SPRINTS = 26

type SprintRow = {
  system_id: string
  sprint_index: number
  available: string
  start_date: string
  end_date: string
  iteration_path: string
}

interface Props {
  readonly open: boolean
  readonly pi: PI
  readonly projectId: string
  readonly onClose: () => void
}

function toSprintRow(s: Sprint): SprintRow {
  return {
    system_id: s.system_id,
    sprint_index: s.sprint_index ?? 0,
    available: String(s.available ?? 0),
    start_date: s.start_date ?? '',
    end_date: s.end_date ?? '',
    iteration_path: s.iteration_path ?? '',
  }
}

/** The server's reason when it gives one — a clashing iteration path names itself. */
function saveError(err: unknown): string {
  const detail = (err as AxiosError<{ detail?: { message?: string } }>)?.response?.data?.detail
  return detail?.message ?? 'Could not save every change. Check the sprint dates and try again.'
}

export function EditPIModal({ open, pi, projectId, onClose }: Props) {
  const updatePI = useUpdatePI(projectId)
  const { data: sprints } = useSprints(pi.system_id)
  const { data: pushStatuses } = useTeamCapacityStatus(projectId)
  const [sprintRows, setSprintRows] = useState<SprintRow[]>([])
  const [error, setError] = useState<string | null>(null)
  const [removing, setRemoving] = useState(false)
  const addSprint = useAddSprint(pi.system_id)
  const qc = useQueryClient()

  // Available is the team's to write when one derives it (teams.md §6.4); the
  // dates stay ours. Sending it back — even unchanged — earns a 409
  // AVAILABLE_IS_DERIVED that would take this dialog's date edits down with it.
  // With several teams it is a sum of theirs, typed per team in the sprint's
  // own dialog (ADR 0028) — here it would earn AVAILABLE_IS_PER_TEAM instead.
  const teamStatuses = statusesFor(pushStatuses, projectId)
  const derived = teamStatuses.length === 1 ? teamStatuses[0] : null
  const perTeam = teamStatuses.length > 1
  const availableIsDerived = perTeam || (derived != null && derived.available_source !== 'manual')

  // Sync sprint rows whenever the fetched sprints change. A row the user typed
  // into keeps what was typed: adding or removing a sprint refetches the list, and
  // must not throw away unsaved dates on the others. Every other row follows the
  // server, so a refetch never makes a row look edited. `shownFrom` is the server
  // copy each row was taken from; the dialog mounts afresh on each open.
  const [shownFrom, setShownFrom] = useState<SprintRow[]>([])
  const shownFromRef = useRef<SprintRow[]>([])
  useEffect(() => {
    if (!sprints) return
    const before = shownFromRef.current
    const next = sprints.map(toSprintRow)
    shownFromRef.current = next
    setShownFrom(next)
    setSprintRows((rows) => next.map((fresh) => {
      const row = rows.find((r) => r.system_id === fresh.system_id)
      const was = before.find((r) => r.system_id === fresh.system_id)
      return row && was && JSON.stringify(row) !== JSON.stringify(was) ? row : fresh
    }))
  }, [sprints])

  const canAdd = pi.state !== 'closed' && sprintRows.length < MAX_SPRINTS
  const canRemove = pi.state === 'draft' && sprintRows.length > 1

  const { register, handleSubmit, reset, control, watch, formState: { errors, isSubmitting, isDirty } } =
    useForm<PIFormValues>({
      defaultValues: {
        name: pi.name,
        description: pi.description ?? '',
        start_date: pi.start_date ?? '',
        end_date: pi.end_date ?? '',
        iteration_path: pi.iteration_path ?? '',
      },
    })

  const handleClose = () => { reset(); setError(null); onClose() }

  // D5: rewrite the rows from the start date in the form, not on the server.
  // Nothing is saved until Save, so an alignment 409 reaches the user as usual.
  const { data: project } = useProject(projectId, { enabled: open })
  const weeks = project?.sprint_length_weeks ?? null
  const t = termOf(project)
  const formStart = watch('start_date')
  function fillSprintDates() {
    if (weeks == null || !formStart) return
    const dates = sprintDates(formStart, weeks, sprintRows.length)
    setSprintRows((rows) => rows.map((row, i) => ({ ...row, ...dates[i] })))
  }

  function updateSprintRow(index: number, field: keyof Omit<SprintRow, 'system_id' | 'sprint_index'>, value: string) {
    setSprintRows((rows) => rows.map((r, i) => i === index ? { ...r, [field]: value } : r))
  }

  const onSubmit = async (values: PIFormValues) => {
    setError(null)
    try {
      // Paths first, all in one request: they are unique across the PI and its
      // sprints, so saving them row by row cannot move a path from a sprint to
      // the PI or swap two sprints'. A clash here refuses the save before
      // anything else is written.
      await pisApi.setIterationPaths(pi.system_id, {
        iteration_path: values.iteration_path || null,
        sprints: sprintRows.map((row) => ({
          system_id: row.system_id,
          iteration_path: row.iteration_path || null,
        })),
      })

      await updatePI.mutateAsync({
        piId: pi.system_id,
        body: {
          name: values.name,
          description: values.description || null,
          start_date: values.start_date || null,
          end_date: values.end_date || null,
        },
      })

      await Promise.all(
        sprintRows.map((row) =>
          sprintsApi.update(row.system_id, {
            ...(availableIsDerived
              ? {}
              : { available: Number.parseInt(row.available, 10) || 0 }),
            start_date: row.start_date || null,
            end_date: row.end_date || null,
          })
        )
      )
    } catch (err) {
      // The PI header may already have saved, so keep the dialog open on its
      // current values rather than closing over a half-applied edit.
      setError(saveError(err))
      return
    } finally {
      qc.invalidateQueries({ queryKey: ['sprints', pi.system_id] })
      qc.invalidateQueries({ queryKey: ['swimlines'] })
      qc.invalidateQueries({ queryKey: ['pis'] })
    }

    onClose()
  }

  const inputClass = 'block w-full rounded-md border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 shadow-xs focus:border-blue-500 focus:ring-blue-500 sm:text-sm'

  // Esc, an outside click and Cancel ask first when something was entered (UX backlog #6).
  // Only rows that differ from the server copy they were taken from count: a sprint
  // added or removed here is already saved, and closing loses nothing of it.
  const editedRows = sprintRows.filter((row) => {
    const was = shownFrom.find((s) => s.system_id === row.system_id)
    return !was || JSON.stringify(was) !== JSON.stringify(row)
  })
  const guard = useDiscardGuard({ open, onClose: handleClose, isDirty, values: editedRows })

  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) guard.requestClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/40 z-40" />
        <Dialog.Content {...guard.contentProps}
          aria-describedby={undefined}
          className="fixed z-50 left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 bg-white dark:bg-gray-800 rounded-lg shadow-xl p-6 w-full max-w-3xl max-h-[90vh] overflow-y-auto"
        >
          <Dialog.Title className="text-base font-semibold text-gray-900 dark:text-gray-100">Edit {t.One}</Dialog.Title>

          <form onSubmit={handleSubmit(onSubmit)} className="mt-4 space-y-5">
            {/* ── PI fields ── */}
            <div>
              <label htmlFor="pi-edit-name" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                Name <span className="text-red-500">*</span>
              </label>
              <input
                id="pi-edit-name"
                {...register('name', { required: 'Name is required' })}
                autoFocus
                className={`mt-1 ${inputClass}`}
              />
              {errors.name && <p className="mt-1 text-xs text-red-600">{errors.name.message}</p>}
            </div>

            <div>
              <label htmlFor="pi-edit-desc" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                Description
              </label>
              <textarea
                id="pi-edit-desc"
                {...register('description')}
                rows={2}
                className={`mt-1 ${inputClass}`}
              />
            </div>

            <div>
              <label htmlFor="pi-edit-iteration" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                Iteration path
              </label>
              <input
                id="pi-edit-iteration"
                {...register('iteration_path')}
                placeholder={`e.g. Project\\${t.One} 08`}
                aria-describedby="pi-edit-iteration-hint"
                className={`mt-1 font-mono ${inputClass}`}
              />
              <p id="pi-edit-iteration-hint" className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                The Azure DevOps iteration this {t.one} is. CSV import places items whose Iteration Path
                matches it, or a sprint&apos;s path below.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label htmlFor="pi-edit-start" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                  {t.One} start date
                </label>
                <Controller
                  name="start_date"
                  control={control}
                  render={({ field }) => (
                    <DateInput id="pi-edit-start" value={field.value} onChange={field.onChange} className={`mt-1 ${inputClass}`} />
                  )}
                />
              </div>
              <div>
                <label htmlFor="pi-edit-end" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                  {t.One} end date
                </label>
                <Controller
                  name="end_date"
                  control={control}
                  render={({ field }) => (
                    <DateInput id="pi-edit-end" value={field.value} onChange={field.onChange} className={`mt-1 ${inputClass}`} />
                  )}
                />
              </div>
            </div>

            {/* ── Sprint table ── */}
            {sprintRows.length > 0 && (
              <div>
                <h3 className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">Sprints</h3>
                {availableIsDerived && (
                  <p className="mb-2 text-xs text-gray-500 dark:text-gray-400">
                    {derived
                      ? `Available is derived from team ${derived.team_name}. Change it by updating projects from the team — the dates below are still yours.`
                      : 'Available is the sum of what each team gives. Set a team’s part from the sprint’s own ✎ on the board — the dates below are still yours.'}
                  </p>
                )}
                <div className="border border-gray-200 dark:border-gray-700 rounded-md overflow-hidden">
                  <table className="w-full text-sm">
                    <thead className="bg-gray-50 dark:bg-gray-700 text-xs text-gray-500 dark:text-gray-400 uppercase">
                      <tr>
                        <th className="px-3 py-2 text-left w-20">Sprint</th>
                        <th className="px-3 py-2 text-left w-24">Available</th>
                        <th className="px-3 py-2 text-left">Start date</th>
                        <th className="px-3 py-2 text-left">End date</th>
                        <th className="px-3 py-2 text-left">Iteration path</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                      {sprintRows.map((row, i) => (
                        <tr key={row.system_id}>
                          <td className="px-3 py-2 text-gray-600 dark:text-gray-300 font-medium">
                            Sprint {row.sprint_index + 1}
                          </td>
                          <td className="px-3 py-2">
                            <input
                              type="number"
                              min="0"
                              value={row.available}
                              onChange={(e) => updateSprintRow(i, 'available', e.target.value)}
                              readOnly={availableIsDerived}
                              aria-readonly={availableIsDerived || undefined}
                              className={
                                availableIsDerived
                                  ? 'w-20 border border-gray-300 dark:border-gray-600 bg-band/60 text-gray-500 dark:text-gray-400 rounded-sm px-2 py-1 text-sm focus:outline-hidden'
                                  : 'w-20 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 rounded-sm px-2 py-1 text-sm focus:outline-hidden focus:ring-1 focus:ring-blue-500'
                              }
                            />
                          </td>
                          <td className="px-3 py-2">
                            <DateInput
                              id={`sprint-start-${i}`}
                              value={row.start_date}
                              onChange={(v) => updateSprintRow(i, 'start_date', v)}
                              className="w-full border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 rounded-sm px-2 py-1 text-sm focus:outline-hidden focus:ring-1 focus:ring-blue-500"
                            />
                          </td>
                          <td className="px-3 py-2">
                            <DateInput
                              id={`sprint-end-${i}`}
                              value={row.end_date}
                              onChange={(v) => updateSprintRow(i, 'end_date', v)}
                              className="w-full border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 rounded-sm px-2 py-1 text-sm focus:outline-hidden focus:ring-1 focus:ring-blue-500"
                            />
                          </td>
                          <td className="px-3 py-2">
                            <input
                              aria-label={`Sprint ${row.sprint_index + 1} iteration path`}
                              value={row.iteration_path}
                              onChange={(e) => updateSprintRow(i, 'iteration_path', e.target.value)}
                              className="w-full border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 rounded-sm px-2 py-1 text-sm font-mono focus:outline-hidden focus:ring-1 focus:ring-blue-500"
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-3">
                  {pi.state !== 'closed' && (
                    <button
                      type="button"
                      onClick={() => addSprint.mutate()}
                      disabled={!canAdd || addSprint.isPending}
                      title={canAdd ? undefined : `${t.AOne} has at most ${MAX_SPRINTS} sprints`}
                      className="px-3 py-1.5 text-sm font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-md hover:bg-gray-50 dark:hover:bg-gray-600 disabled:opacity-50"
                    >
                      {addSprint.isPending ? 'Adding…' : '+ Add sprint'}
                    </button>
                  )}
                  {weeks != null && pi.state !== 'closed' && (
                    <button
                      type="button"
                      onClick={fillSprintDates}
                      disabled={!formStart}
                      title={formStart ? `Back to back, ${weeksLabel(weeks)} each` : `Give the ${t.one} a start date first`}
                      className="px-3 py-1.5 text-sm font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-md hover:bg-gray-50 dark:hover:bg-gray-600 disabled:opacity-50"
                    >
                      Fill sprint dates from the start date
                    </button>
                  )}
                  {canRemove && (
                    <button
                      type="button"
                      onClick={() => setRemoving(true)}
                      className="px-3 py-1.5 text-sm font-medium text-red-700 dark:text-red-400 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-md hover:bg-red-50 dark:hover:bg-gray-600"
                    >
                      Remove last sprint…
                    </button>
                  )}
                  {pi.state === 'in_progress' && (
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      Sprints of a running {t.one} can be added but not removed. To remove one, move the {t.one} back to Draft.
                    </p>
                  )}
                </div>
                <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                  Adding or removing a sprint takes effect at once; the rest of this form is saved with Save.
                </p>
              </div>
            )}

            {error && (
              <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>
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
                disabled={isSubmitting}
                className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md disabled:opacity-50"
              >
                {isSubmitting ? 'Saving…' : 'Save'}
              </button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
      {guard.confirm}
      {removing && (
        <RemoveLastSprintDialog
          open
          piId={pi.system_id}
          projectId={projectId}
          onClose={() => setRemoving(false)}
        />
      )}
    </Dialog.Root>
  )
}
