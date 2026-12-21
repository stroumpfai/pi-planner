import * as Dialog from '@radix-ui/react-dialog'
import { useDiscardGuard } from '@/hooks/useDiscardGuard'
import { Controller, useForm } from 'react-hook-form'
import type { AxiosError } from 'axios'
import { failureMessage, isAnnounced } from '@/services/api'
import type { Feature } from '@/types'
import { AdoDetails, formatEpic } from './AdoDetails'
import { OwnerSelect } from './OwnerSelect'
import { StateSelect } from './StateSelect'
import { WorkItemLink } from './WorkItemLink'

export type FeatureFormValues = {
  title: string
  description?: string | null
  id?: number | null
  /** An entry in the project's feature State List; null means no State. */
  state_id?: string | null
  /** The owning team; null follows the project's default team (ADR 0027). */
  team_id?: string | null
}

interface Props {
  readonly open: boolean
  /** The project the feature belongs to, or is being created in. */
  readonly projectId: string
  readonly feature?: Feature
  readonly readOnly?: boolean
  readonly onClose: () => void
  readonly onSubmit: (values: FeatureFormValues) => Promise<unknown>
}

export function FeatureFormModal({ open, projectId, feature, readOnly = false, onClose, onSubmit }: Props) {
  const isEdit = !!feature
  const { register, control, handleSubmit, reset, setError, formState: { errors, isSubmitting, isDirty, dirtyFields } } = useForm<FeatureFormValues>({
    defaultValues: feature
      ? {
          title: feature.title,
          description: feature.description ?? undefined,
          id: feature.id,
          state_id: feature.state_id ?? null,
          team_id: feature.team_id ?? null,
        }
      : { state_id: null, team_id: null },
  })

  const handleClose = () => { reset(); onClose() }

  const handleFormSubmit = async (values: FeatureFormValues) => {
    try {
      // An edit names the team only when the user changed it: the server refuses a
      // team on an item with an Area Path, and a rule change may have moved the
      // owner since the form was opened.
      const { team_id: teamId, ...rest } = values
      const sendTeam = !isEdit || (!!dirtyFields.team_id && !feature?.area_path)
      await onSubmit({
        ...rest,
        description: values.description || null,
        id: values.id || null,
        state_id: values.state_id ?? null,
        ...(sendTeam ? { team_id: teamId ?? null } : {}),
      })
      reset()
      onClose()
    } catch (err) {
      const status = (err as AxiosError)?.response?.status
      const detail = (err as AxiosError<{ detail?: { error?: string } }>)?.response?.data?.detail
      if (status === 409 && detail?.error === 'ID_ALREADY_EXISTS') {
        setError('id', { message: `ID ${values.id} is already used in this project` })
      } else if (!isAnnounced(err)) {
        setError('root', { message: failureMessage(err, 'Could not save the feature — please try again.') })
      }
    }
  }

  const defaultLabel = isEdit ? 'Save Changes' : 'Create Feature'
  const submitLabel = isSubmitting ? 'Saving…' : defaultLabel
  const inputClass = 'mt-1 block w-full rounded-md border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 shadow-xs focus:border-blue-500 focus:ring-blue-500 sm:text-sm disabled:bg-gray-100 dark:disabled:bg-gray-800 disabled:text-gray-500 dark:disabled:text-gray-400 disabled:cursor-not-allowed'
  let dialogTitle = 'New Feature'
  if (readOnly) dialogTitle = 'Feature details'
  else if (isEdit) dialogTitle = 'Edit Feature'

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
          <Dialog.Title className="flex items-center gap-2 text-base font-semibold text-gray-900 dark:text-gray-100">
            {dialogTitle}
            {readOnly && (
              <span className="text-xs font-medium text-gray-400 border border-gray-200 dark:border-gray-700 rounded-sm px-1.5 py-0.5">
                Read-only
              </span>
            )}
          </Dialog.Title>

          <form onSubmit={handleSubmit(handleFormSubmit)} className="mt-4 space-y-4">
            <fieldset disabled={readOnly} className="min-w-0 border-0 p-0 m-0 space-y-4 disabled:opacity-70">
            <div>
              <label htmlFor="feat-title" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                Title <span className="text-red-500">*</span>
              </label>
              <input
                id="feat-title"
                {...register('title')}
                autoFocus
                className={inputClass}
              />
              {errors.title && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{errors.title.message}</p>}
            </div>

            <div>
              <label htmlFor="feat-desc" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Description</label>
              <textarea
                id="feat-desc"
                {...register('description')}
                rows={3}
                maxLength={2000}
                className={inputClass}
              />
            </div>

            <div>
              <label htmlFor="feat-id" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                ID <span className="text-gray-400 font-normal">(1–999999, optional)</span>
              </label>
              <input
                id="feat-id"
                type="number"
                min={1}
                max={999999}
                {...register('id', { valueAsNumber: true })}
                className={inputClass}
                placeholder="optional"
              />
              {errors.id && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{errors.id.message}</p>}
            </div>

            <Controller
              name="state_id"
              control={control}
              render={({ field }) => (
                <StateSelect
                  itemType="feature"
                  projectId={projectId}
                  value={field.value ?? null}
                  onChange={field.onChange}
                  disabled={readOnly}
                />
              )}
            />

            <Controller
              name="team_id"
              control={control}
              render={({ field }) => (
                <OwnerSelect
                  projectId={projectId}
                  value={field.value ?? null}
                  onChange={field.onChange}
                  inherits="default"
                  areaPath={feature?.area_path}
                  disabled={readOnly}
                  enabled={open}
                />
              )}
            />
            </fieldset>

            {feature && (
              <AdoDetails fields={[
                { label: 'Epic', value: formatEpic(feature.epic_id, feature.epic_title) },
                { label: 'Area Path', value: feature.area_path },
              ]} />
            )}

            {feature && (
              <WorkItemLink projectId={feature.project_id} id={feature.id} variant="inline" label="Work item" />
            )}

            {errors.root && (
              <p role="alert" className="text-xs text-red-600 dark:text-red-400">{errors.root.message}</p>
            )}

            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={guard.requestClose}
                className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-md hover:bg-gray-50 dark:hover:bg-gray-600"
              >
                {readOnly ? 'Close' : 'Cancel'}
              </button>
              {!readOnly && (
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md disabled:opacity-50"
                >
                  {submitLabel}
                </button>
              )}
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
      {guard.confirm}
    </Dialog.Root>
  )
}
