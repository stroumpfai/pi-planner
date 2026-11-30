import * as DropdownMenu from '@radix-ui/react-dropdown-menu'

export interface Action {
  /** Exact item text — E2E matches it with an anchored regex (`/^Delete…$/`). */
  readonly label: string
  readonly onSelect: () => void
  readonly destructive?: boolean
  readonly disabled?: boolean
}

interface Props {
  /** The trigger's accessible name and tooltip, e.g. "Actions for project ISK". */
  readonly label: string
  readonly actions: readonly Action[]
  /** Extra classes for the trigger, e.g. a text colour on a tinted team card. */
  readonly className?: string
}

const ITEM =
  'flex px-3 py-1.5 outline-none cursor-pointer rounded-md data-[highlighted]:bg-gray-50 ' +
  'dark:data-[highlighted]:bg-gray-700 data-[disabled]:opacity-40 data-[disabled]:cursor-not-allowed'

/**
 * The ⋯ on a home-page card. One glyph instead of four icon buttons, so a card's
 * first line stays the name; every action keeps its own label inside the menu.
 */
export function ActionsMenu({ label, actions, className = 'text-gray-500 dark:text-gray-400' }: Props) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        aria-label={label}
        title={label}
        className={`relative z-10 shrink-0 w-8 h-8 -my-1 flex items-center justify-center rounded-lg hover:bg-black/5 dark:hover:bg-white/10 ${className}`}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <circle cx="5" cy="12" r="1.8" />
          <circle cx="12" cy="12" r="1.8" />
          <circle cx="19" cy="12" r="1.8" />
        </svg>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={4}
          className="z-50 min-w-[10.5rem] rounded-lg bg-white dark:bg-gray-800 shadow-xl border border-gray-100 dark:border-gray-700 p-1 text-sm"
        >
          {actions.map((action) => (
            <DropdownMenu.Item
              key={action.label}
              disabled={action.disabled}
              onSelect={action.onSelect}
              className={`${ITEM} ${action.destructive ? 'text-red-600 dark:text-red-400' : 'text-gray-700 dark:text-gray-200'}`}
            >
              {action.label}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
