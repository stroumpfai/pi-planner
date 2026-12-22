import { useEffect, useRef, useState } from 'react'
import { useDiscardGuard } from '@/hooks/useDiscardGuard'
import * as Dialog from '@radix-ui/react-dialog'
import { Controller, useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useTeamRead, useTeams, useUpdateTeam } from '@/hooks/useTeams'
import { teamErrorCode, TEAM_CHANGED_MESSAGE } from '@/services/teams'
import { errorDetail } from '@/services/api'
import { TeamColorPicker } from '@/components/TeamColorPicker'
import { TEAM_COLORS } from '@/utils/teamColors'
import { colourCollisions, nameList } from '@/utils/teamColorCollisions'
import type { Team, TeamColor } from '@/types'

const schema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(100),
  description: z.string().max(2000).optional(),
  normal_day_hours: z
    .number({ error: 'Hours per day is required' })
    .min(1, 'Must be between 1 and 24 hours')
    .max(24, 'Must be between 1 and 24 hours'),
  forecast_sprints: z
    .number({ error: 'Between 1 and 12 sprints' })
    .int('Between 1 and 12 sprints')
    .min(1, 'Between 1 and 12 sprints')
    .max(12, 'Between 1 and 12 sprints'),
  color: z.enum(TEAM_COLORS as unknown as [TeamColor, ...TeamColor[]]).nullable(),
})

type FormValues = z.infer<typeof schema>

interface Props {
  readonly open: boolean
  readonly team: Team
  readonly onClose: () => void
}

export function EditTeamModal({ open, team, onClose }: Props) {
  const updateTeam = useUpdateTeam(team.system_id)
  // The form is populated from this read, and the write quotes its ETag. The two
  // have to be the same read, or the save would be based on values nobody saw.
  const { data: baseline, refetch } = useTeamRead(team.system_id)
  const [formError, setFormError] = useState<string | null>(null)
  const populated = useRef(false)
  const { register, control, handleSubmit, reset, setError, watch, formState: { errors, isSubmitting, isDirty } } = useForm<FormValues>({
    resolver: zodResolver(schema),
  })

  // Teams that share a project with this one and have the chosen colour: their
  // cards would look alike on that board. Said, never refused (ADR 0029).
  const { data: teams } = useTeams()
  const projectIds = teams?.find((t) => t.system_id === team.system_id)?.project_ids ?? team.project_ids ?? []
  const sameColour = colourCollisions(teams ?? [], team.system_id, watch('color'), projectIds)

  useEffect(() => {
    if (!open) {
      populated.current = false
      return
    }
    // Only the first read fills the fields. A later one — after a 412 — brings a
    // fresh tag to retry against, and must not throw away what the user typed.
    if (populated.current || !baseline) return
    populated.current = true
    reset({
      name: baseline.team.name,
      description: baseline.team.description ?? '',
      normal_day_hours: baseline.team.normal_day_hours,
      forecast_sprints: baseline.team.forecast_sprints,
      color: baseline.team.color,
    })
    setFormError(null)
  }, [open, baseline, reset])

  // The form waits for its baseline rather than rendering empty fields that fill
  // in a moment later: anything typed into those would be wiped by the reset.

  const onSubmit = async (values: FormValues) => {
    setFormError(null)
    if (!baseline) return
    try {
      await updateTeam.mutateAsync({
        etag: baseline.etag,
        body: {
          name: values.name.trim(),
          description: values.description?.trim() || null,
          normal_day_hours: values.normal_day_hours,
          forecast_sprints: values.forecast_sprints,
          ...(values.color ? { color: values.color } : {}),
        },
      })
      onClose()
    } catch (err) {
      const code = teamErrorCode(err)
      if (code === 'TEAM_NAME_TAKEN') {
        setError('name', { message: 'A team with this name already exists' })
      } else if (code === 'STALE') {
        // The dialog stays open on purpose: the edit is still in the fields, so
        // resubmitting reapplies it against the fresh tag this read brings back.
        await refetch()
        setFormError(TEAM_CHANGED_MESSAGE)
      } else if (code === 'TEAM_LIMIT_REACHED') {
        setFormError(errorDetail(err)?.message ?? 'This instance already holds the maximum number of teams.')
      } else {
        setFormError('Could not save the team — please try again.')
      }
    }
  }

  // Esc, an outside click and Cancel ask first when something was entered (UX backlog #6).
  const guard = useDiscardGuard({ open, onClose: onClose, isDirty })

  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) guard.requestClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/40 z-40" />
        <Dialog.Content {...guard.contentProps}
          aria-describedby={undefined}
          className="fixed z-50 left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 bg-white dark:bg-gray-800 rounded-lg shadow-xl p-6 w-full max-w-md max-h-[85vh] overflow-y-auto"
        >
          <Dialog.Title className="text-base font-semibold text-gray-900 dark:text-gray-100">Edit Team</Dialog.Title>

          {!baseline ? (
            <p className="mt-4 text-sm text-gray-500 dark:text-gray-400">Loading…</p>
          ) : (
          <form onSubmit={handleSubmit(onSubmit)} className="mt-4 space-y-4">
            <div>
              <label htmlFor="edit-team-name" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                Name <span className="text-red-500">*</span>
              </label>
              <input
                id="edit-team-name"
                {...register('name')}
                autoFocus
                maxLength={100}
                className="mt-1 block w-full rounded-md border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 shadow-xs focus:border-blue-500 focus:ring-blue-500 sm:text-sm"
              />
              {errors.name && <p className="mt-1 text-xs text-red-600">{errors.name.message}</p>}
            </div>

            <div>
              <label htmlFor="edit-team-description" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Description</label>
              <textarea
                id="edit-team-description"
                {...register('description')}
                rows={3}
                className="mt-1 block w-full rounded-md border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 shadow-xs focus:border-blue-500 focus:ring-blue-500 sm:text-sm"
              />
              {errors.description && <p className="mt-1 text-xs text-red-600">{errors.description.message}</p>}
            </div>

            <div>
              <label htmlFor="edit-team-normal-day-hours" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                Hours per day
              </label>
              <input
                id="edit-team-normal-day-hours"
                type="number"
                // No native min/max/step: the browser would swallow the submit and show
                // its own bubble, leaving the zod range message unreachable — and a step
                // would reject day lengths the API accepts (any float in 1.0–24.0).
                step="any"
                {...register('normal_day_hours', { valueAsNumber: true })}
                className="mt-1 block w-full rounded-md border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 shadow-xs focus:border-blue-500 focus:ring-blue-500 sm:text-sm"
              />
              {errors.normal_day_hours && <p className="mt-1 text-xs text-red-600">{errors.normal_day_hours.message}</p>}
              <p className="mt-1 text-xs text-gray-400 dark:text-gray-500">
                The divisor that turns the team&rsquo;s hours into person-days. Changing it moves every capacity
                figure this team produces.
              </p>
            </div>

            <div>
              <label htmlFor="edit-team-forecast-sprints" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                Forecast window
              </label>
              <div className="mt-1 flex items-center gap-2">
                <input
                  id="edit-team-forecast-sprints"
                  type="number"
                  // No native min/max, and step="any", as above: a native step of 1
                  // would block 2.5 with the browser's bubble before zod could speak.
                  step="any"
                  aria-describedby="edit-team-forecast-sprints-hint"
                  {...register('forecast_sprints', { valueAsNumber: true })}
                  className="block w-24 rounded-md border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 shadow-xs focus:border-blue-500 focus:ring-blue-500 sm:text-sm"
                />
                <span className="text-sm text-gray-700 dark:text-gray-300">sprints</span>
              </div>
              {errors.forecast_sprints && <p className="mt-1 text-xs text-red-600">{errors.forecast_sprints.message}</p>}
              <p id="edit-team-forecast-sprints-hint" className="mt-1 text-xs text-gray-400 dark:text-gray-500">
                How many sprints the Achievement forecast averages: Ø capacity, Ø velocity and the planning
                factor. From 1 to 12. The running sprint never counts towards Ø velocity.
              </p>
            </div>

            <Controller
              control={control}
              name="color"
              render={({ field }) => (
                <TeamColorPicker idPrefix="edit-team-color" value={field.value ?? null} onChange={field.onChange} />
              )}
            />
            {sameColour.length > 0 && (
              <p role="status" className="-mt-3 text-xs text-amber-700 dark:text-amber-400">
                {nameList(sameColour.map((t) => t.name))} {sameColour.length === 1 ? 'has' : 'have'} this
                colour too and {sameColour.length === 1 ? 'shares' : 'share'} a project with this team, so
                their cards will look alike on its board. You can still save.
              </p>
            )}

            {formError && <p role="alert" className="text-xs text-red-600">{formError}</p>}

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
          )}
        </Dialog.Content>
      </Dialog.Portal>
      {guard.confirm}
    </Dialog.Root>
  )
}
