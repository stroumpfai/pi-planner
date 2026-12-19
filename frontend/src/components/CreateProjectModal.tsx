import * as Dialog from '@radix-ui/react-dialog'
import { termOf } from '@/utils/incrementTerm'
import { useDiscardGuard } from '@/hooks/useDiscardGuard'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useCreateProject } from '@/hooks/useProjects'
import { SprintLengthField, sprintLengthValue } from './SprintLengthField'
import { IncrementTermField, refineTerm, termBody, termFormSchema, termFormValues } from './IncrementTermField'
import type { AxiosError } from 'axios'
import { failureMessage, isAnnounced } from '@/services/api'

const schema = z.object({
  name: z.string().min(1, 'Name is required').max(255),
  description: z.string().max(2000).optional(),
  azure_devops_url: z
    .string()
    .trim()
    .max(2000)
    .optional()
    .refine((v) => !v || /^https?:\/\/.+/i.test(v), 'Must be an http(s):// URL'),
  // How many sprints each new PI gets (plan-sprint-cadence.md, D1).
  sprints_per_increment: z
    .number({ error: 'Give the number of sprints' })
    .int('1 to 26 sprints')
    .min(1, '1 to 26 sprints')
    .max(26, '1 to 26 sprints'),
  // Weeks, as the select's string; '' means no automatic sprint dates (D5).
  sprint_length_weeks: z.string().optional(),
  ...termFormSchema,
}).superRefine(refineTerm)

type FormValues = z.infer<typeof schema>

interface Props {
  readonly open: boolean
  readonly onClose: () => void
}

export function CreateProjectModal({ open, onClose }: Props) {
  const create = useCreateProject()
  const { register, handleSubmit, reset, setError, watch, formState: { errors, isSubmitting, isDirty } } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { sprints_per_increment: 5, sprint_length_weeks: '', ...termFormValues() },
  })

  const t = termOf(termBody({ term_preset: watch('term_preset'), term_one: watch('term_one'), term_many: watch('term_many') }))

  const onSubmit = async (values: FormValues) => {
    try {
      await create.mutateAsync({
        name: values.name,
        description: values.description || null,
        azure_devops_url: values.azure_devops_url || null,
        sprints_per_increment: values.sprints_per_increment,
        sprint_length_weeks: sprintLengthValue(values.sprint_length_weeks),
        ...termBody(values),
      })
      reset()
      onClose()
    } catch (err) {
      const status = (err as AxiosError)?.response?.status
      if (status === 409) {
        setError('name', { message: 'A project with this name already exists' })
      } else if (!isAnnounced(err)) {
        setError('root', { message: failureMessage(err, 'Could not create the project — please try again.') })
      }
    }
  }

  // Esc, an outside click and Cancel ask first when something was entered (UX backlog #6).
  const guard = useDiscardGuard({ open, onClose: () => { reset(); onClose() }, isDirty })

  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) guard.requestClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/40 z-40" />
        <Dialog.Content {...guard.contentProps}
          aria-describedby={undefined}
          className="fixed z-50 left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 bg-white dark:bg-gray-800 rounded-lg shadow-xl p-6 w-full max-w-md max-h-[85vh] overflow-y-auto"
        >
          <Dialog.Title className="text-base font-semibold text-gray-900 dark:text-gray-100">New Project</Dialog.Title>

          <form onSubmit={handleSubmit(onSubmit)} className="mt-4 space-y-4">
            <div>
              <label htmlFor="proj-name" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                Name <span className="text-red-500">*</span>
              </label>
              <input
                id="proj-name"
                {...register('name')}
                autoFocus
                className="mt-1 block w-full rounded-md border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 shadow-xs focus:border-blue-500 focus:ring-blue-500 sm:text-sm"
                placeholder="e.g. Customer Portal"
              />
              {errors.name && <p className="mt-1 text-xs text-red-600">{errors.name.message}</p>}
            </div>

            <div>
              <label htmlFor="proj-description" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Description</label>
              <textarea
                id="proj-description"
                {...register('description')}
                rows={3}
                className="mt-1 block w-full rounded-md border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 shadow-xs focus:border-blue-500 focus:ring-blue-500 sm:text-sm"
              />
              {errors.description && <p className="mt-1 text-xs text-red-600">{errors.description.message}</p>}
            </div>

            <div>
              <label htmlFor="proj-azure-url" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Azure DevOps URL</label>
              <input
                id="proj-azure-url"
                type="url"
                {...register('azure_devops_url')}
                placeholder="https://dev.azure.com/org/project"
                className="mt-1 block w-full rounded-md border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 shadow-xs focus:border-blue-500 focus:ring-blue-500 sm:text-sm"
              />
              {errors.azure_devops_url && <p className="mt-1 text-xs text-red-600">{errors.azure_devops_url.message}</p>}
              <p className="mt-1 text-xs text-gray-400 dark:text-gray-500">Link to the project in Azure DevOps, shown on the project card</p>
            </div>

            <div>
              <label htmlFor="proj-sprints" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Sprints per {t.One}</label>
              <input
                id="proj-sprints"
                type="number"
                step={1}
                {...register('sprints_per_increment', { valueAsNumber: true })}
                aria-describedby="proj-sprints-hint"
                className="mt-1 block w-24 rounded-md border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 shadow-xs focus:border-blue-500 focus:ring-blue-500 sm:text-sm"
              />
              {errors.sprints_per_increment && <p className="mt-1 text-xs text-red-600">{errors.sprints_per_increment.message}</p>}
              <p id="proj-sprints-hint" className="mt-1 text-xs text-gray-400 dark:text-gray-500">
                How many sprints a new {t.one} gets, 1 to 26. 5 suits a SAFe increment; a quarter of two-week sprints has 6 or 7.
              </p>
            </div>

            <SprintLengthField term={t} id="proj-sprint-length" registration={register('sprint_length_weeks')} />

            <IncrementTermField idPrefix="proj" register={register} preset={watch('term_preset')} errors={errors} />

            {errors.root && (
              <p role="alert" className="text-xs text-red-600">{errors.root.message}</p>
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
                {isSubmitting ? 'Creating…' : 'Create Project'}
              </button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
      {guard.confirm}
    </Dialog.Root>
  )
}
