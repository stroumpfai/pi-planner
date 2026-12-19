import { useEffect } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { useDiscardGuard } from '@/hooks/useDiscardGuard'
import { Controller, useForm } from 'react-hook-form'
import type { AxiosError } from 'axios'
import { failureMessage, isAnnounced } from '@/services/api'
import { useCreatePI } from '@/hooks/usePIs'
import { useProject } from '@/hooks/useProjects'
import { termOf } from '@/utils/incrementTerm'
import { DateInput } from './DateInput'
import { fmtDate } from '@/utils/dates'
import { sprintDates, weeksLabel } from '@/utils/sprintDates'

type FormValues = {
  name: string
  description?: string
  start_date: string  // ISO YYYY-MM-DD
  end_date: string
  sprint_count: string
  generate_sprint_dates: boolean
}

/** A PI has 1 to 26 sprints (plan-sprint-cadence.md, D1). */
const MIN_SPRINTS = 1
const MAX_SPRINTS = 26
const DEFAULT_SPRINTS = 5

interface Props {
  readonly open: boolean
  readonly projectId: string
  readonly onClose: () => void
}

export function CreatePIModal({ open, projectId, onClose }: Props) {
  const createPI = useCreatePI(projectId)
  // Only while open: the panel keeps this dialog mounted.
  const { data: project } = useProject(projectId, { enabled: open })
  const projectSprints = project?.sprints_per_increment ?? DEFAULT_SPRINTS
  const t = termOf(project)
  const { register, handleSubmit, reset, resetField, control, setError, watch, formState: { errors, isSubmitting, isDirty } } =
    useForm<FormValues>({
      defaultValues: { name: '', description: '', start_date: '', end_date: '', sprint_count: String(projectSprints), generate_sprint_dates: true },
    })

  // Prefilled from the project's setting once it is known, as a default: the
  // field stays pristine, so the discard guard does not ask about it.
  useEffect(() => {
    resetField('sprint_count', { defaultValue: String(projectSprints) })
  }, [projectSprints, resetField])

  const handleClose = () => { reset(); onClose() }

  // D5: with a sprint length and a start date, the server dates every sprint.
  // Shown here first, and the end date it implies, so nothing is a surprise.
  const weeks = project?.sprint_length_weeks ?? null
  const [startDate, endDate, countText, generate] = watch(['start_date', 'end_date', 'sprint_count', 'generate_sprint_dates'])
  const count = Number(countText)
  const canGenerate = weeks != null && !!startDate && Number.isInteger(count) && count >= MIN_SPRINTS && count <= MAX_SPRINTS
  const preview = canGenerate && generate ? sprintDates(startDate, weeks, count) : null
  const lastEnd = preview?.[preview.length - 1]?.end_date

  const onSubmit = async (values: FormValues) => {
    try {
      await createPI.mutateAsync({
        name: values.name,
        description: values.description || null,
        start_date: values.start_date || null,
        end_date: values.end_date || null,
        sprint_count: Number(values.sprint_count),
        generate_sprint_dates: values.generate_sprint_dates,
      })
      reset()
      onClose()
    } catch (err) {
      const detail = (err as AxiosError<{ detail?: { error?: string } }>)?.response?.data?.detail
      if (detail?.error === 'ACTIVE_PI_EXISTS') {
        setError('root', { message: `Close the current In Progress ${t.one} before starting another.` })
      } else if (detail?.error === 'SPRINT_DATES_MISALIGNED') {
        setError('root', {
          message: `${failureMessage(err, 'The sprint dates clash with another project of the team.')} `
            + 'Untick “Fill in sprint dates” to date the sprints by hand.',
        })
      } else if (!isAnnounced(err)) {
        setError('root', { message: failureMessage(err, `Could not create the ${t.one} — please try again.`) })
      }
    }
  }

  const inputClass = 'mt-1 block w-full rounded-md border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 shadow-xs focus:border-blue-500 focus:ring-blue-500 sm:text-sm'

  // Esc, an outside click and Cancel ask first when something was entered (UX backlog #6).
  const guard = useDiscardGuard({ open, onClose: handleClose, isDirty })

  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) guard.requestClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/40 z-40" />
        <Dialog.Content {...guard.contentProps}
          aria-describedby={undefined}
          className="fixed z-50 left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 bg-white dark:bg-gray-800 rounded-lg shadow-xl p-6 w-full max-w-md"
        >
          <Dialog.Title className="text-base font-semibold text-gray-900 dark:text-gray-100">New {t.One}</Dialog.Title>

          <form onSubmit={handleSubmit(onSubmit)} noValidate className="mt-4 space-y-4">
            <div>
              <label htmlFor="pi-name" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                Name <span className="text-red-500">*</span>
              </label>
              <input
                id="pi-name"
                {...register('name', { required: 'Name is required' })}
                autoFocus
                placeholder={`e.g. Q2-2026 or ${t.One}-5`}
                className={inputClass}
              />
              {errors.name && <p className="mt-1 text-xs text-red-600">{errors.name.message}</p>}
            </div>

            <div>
              <label htmlFor="pi-desc" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Description</label>
              <textarea
                id="pi-desc"
                {...register('description')}
                rows={2}
                className={inputClass}
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label htmlFor="pi-start" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Start date</label>
                <Controller
                  name="start_date"
                  control={control}
                  render={({ field }) => (
                    <DateInput
                      id="pi-start"
                      value={field.value}
                      onChange={field.onChange}
                      className={inputClass}
                    />
                  )}
                />
              </div>
              <div>
                <label htmlFor="pi-end" className="block text-sm font-medium text-gray-700 dark:text-gray-300">End date</label>
                <Controller
                  name="end_date"
                  control={control}
                  render={({ field }) => (
                    <DateInput
                      id="pi-end"
                      value={field.value}
                      onChange={field.onChange}
                      className={inputClass}
                    />
                  )}
                />
              </div>
            </div>

            <div>
              <label htmlFor="pi-sprints" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Sprints</label>
              <input
                id="pi-sprints"
                type="number"
                min={MIN_SPRINTS}
                max={MAX_SPRINTS}
                step={1}
                {...register('sprint_count', {
                  required: 'Give the number of sprints',
                  validate: (v) => {
                    const n = Number(v)
                    return (Number.isInteger(n) && n >= MIN_SPRINTS && n <= MAX_SPRINTS)
                      || `${t.AOne} has ${MIN_SPRINTS} to ${MAX_SPRINTS} sprints`
                  },
                })}
                aria-describedby="pi-sprints-hint"
                className={inputClass.replace('w-full', 'w-24')}
              />
              <p id="pi-sprints-hint" className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                The project&rsquo;s default is {projectSprints}.
              </p>
              {errors.sprint_count && <p className="mt-1 text-xs text-red-600">{errors.sprint_count.message}</p>}
            </div>

            {weeks != null && (
              <div>
                <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
                  <input type="checkbox" {...register('generate_sprint_dates')} />
                  Fill in sprint dates ({weeksLabel(weeks)} each)
                </label>
                {generate && !startDate && (
                  <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">Give a start date to have them filled in.</p>
                )}
                {preview && (
                  <>
                    <ol aria-label="Sprint dates" className="mt-2 max-h-32 overflow-y-auto rounded-md border border-gray-200 dark:border-gray-700 px-3 py-1 text-xs text-gray-600 dark:text-gray-300">
                      {preview.map((d, i) => (
                        <li key={d.start_date} className="flex justify-between py-0.5">
                          <span>Sprint {i + 1}</span>
                          <span>{fmtDate(d.start_date)} – {fmtDate(d.end_date)}</span>
                        </li>
                      ))}
                    </ol>
                    {!endDate && (
                      <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">The {t.one} will end on {fmtDate(lastEnd)}, with its last sprint.</p>
                    )}
                    {endDate && endDate !== lastEnd && (
                      <p role="status" className="mt-1 text-xs text-amber-700 dark:text-amber-400">
                        The last sprint ends on {fmtDate(lastEnd)}, not on the {t.one}&rsquo;s end date ({fmtDate(endDate)}). Both are kept as shown.
                      </p>
                    )}
                  </>
                )}
              </div>
            )}

            {errors.root && (
              <p className="text-xs text-red-600">{errors.root.message}</p>
            )}

            <div className="flex justify-end gap-3 pt-2">
              <button type="button" onClick={guard.requestClose}
                className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-md hover:bg-gray-50 dark:hover:bg-gray-600">
                Cancel
              </button>
              <button type="submit" disabled={isSubmitting}
                className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md disabled:opacity-50">
                {isSubmitting ? 'Creating…' : `Create ${t.One}`}
              </button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
      {guard.confirm}
    </Dialog.Root>
  )
}
