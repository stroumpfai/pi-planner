import { useId } from 'react'
import { useStatesForType } from '@/hooks/useStates'
import type { StateItemType } from '@/types'

interface Props {
  readonly itemType: StateItemType
  /** The chosen State's system_id, or null/'' for no State. */
  readonly value: string | null
  readonly onChange: (stateId: string | null) => void
  /** The project whose State List to offer. */
  readonly projectId: string
  readonly disabled?: boolean
}

/**
 * Picks a State from the project's list for this item type. The list is fixed
 * vocabulary — it is edited in Edit Project → Manage States, never from here, so a
 * typo can't join the list by being typed into an item. Blank means no State.
 */
export function StateSelect({ itemType, value, onChange, projectId, disabled = false }: Props) {
  const selectId = useId()

  const { states } = useStatesForType(projectId, itemType)
  const isEmpty = states.length === 0

  const selectClass = 'mt-1 block w-full rounded-md border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 shadow-xs focus:border-blue-500 focus:ring-blue-500 sm:text-sm disabled:bg-gray-100 dark:disabled:bg-gray-800 disabled:text-gray-500 dark:disabled:text-gray-400 disabled:cursor-not-allowed'

  return (
    <div>
      <label htmlFor={selectId} className="block text-sm font-medium text-gray-700 dark:text-gray-300">
        State <span className="text-gray-400 font-normal">(optional)</span>
      </label>
      <select
        id={selectId}
        value={value ?? ''}
        disabled={disabled || isEmpty}
        onChange={(e) => onChange(e.target.value || null)}
        className={selectClass}
        data-testid="state-select"
      >
        <option value="">(none)</option>
        {states.map((s) => (
          <option key={s.system_id} value={s.system_id}>
            {s.value}
          </option>
        ))}
      </select>
      {isEmpty && !disabled && (
        <p className="mt-1 text-xs text-gray-500">
          This project has no States for this item type yet. Import a CSV with a State
          column, or add them in Edit Project → Manage States.
        </p>
      )}
    </div>
  )
}
