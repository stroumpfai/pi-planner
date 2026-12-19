import type { UseFormRegisterReturn } from 'react-hook-form'
import { SPRINT_LENGTH_WEEKS, weeksLabel } from '@/utils/sprintDates'
import { DEFAULT_TERM, type IncrementTerm } from '@/utils/incrementTerm'

interface Props {
  readonly id: string
  /** Registered as a string: '' for no length, else '1' … '6'. */
  readonly registration: UseFormRegisterReturn
  readonly term?: IncrementTerm
}

/** A project's sprint length (plan-sprint-cadence.md, D5), for both project dialogs. */
export function SprintLengthField({ id, registration, term: t = DEFAULT_TERM }: Props) {
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-gray-700 dark:text-gray-300">Sprint length</label>
      <select
        id={id}
        {...registration}
        aria-describedby={`${id}-hint`}
        className="mt-1 block w-48 rounded-md border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 shadow-xs focus:border-blue-500 focus:ring-blue-500 sm:text-sm"
      >
        <option value="">No automatic dates</option>
        {SPRINT_LENGTH_WEEKS.map((w) => <option key={w} value={String(w)}>{weeksLabel(w)}</option>)}
      </select>
      <p id={`${id}-hint`} className="mt-1 text-xs text-gray-400 dark:text-gray-500">
        Fills in the sprint dates of a new {t.one} from its start date, and of an added sprint. Dates already set are never changed.
      </p>
    </div>
  )
}

/** The form's string as the API's value: null for no length. */
export function sprintLengthValue(value: string | undefined): number | null {
  return value ? Number(value) : null
}
