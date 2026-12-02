interface ButtonProps {
  readonly open: boolean
  readonly onToggle: () => void
}

/**
 * The magnifying glass at the right of the Swimlane / Features header — the same
 * control as the backlog column's search. A second click closes and empties the box.
 */
export function BoardFindButton({ open, onToggle }: ButtonProps) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={open ? 'Close board search' : 'Search the board'}
      title={open ? 'Close search' : 'Find a feature by ID or title'}
      aria-expanded={open}
      className="ml-auto flex-shrink-0 text-gray-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        className="w-3.5 h-3.5"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <circle cx="11" cy="11" r="8" />
        <path d="m21 21-4.3-4.3" />
      </svg>
    </button>
  )
}

interface Props {
  readonly query: string
  readonly onQueryChange: (query: string) => void
  readonly matchCount: number
  /** 0-based position of the current match, or -1 with none. */
  readonly activeIndex: number
  /** +1 for the next match, -1 for the previous; both wrap round. */
  readonly onStep: (direction: 1 | -1) => void
  /** Empties and closes the box. */
  readonly onClose: () => void
}

const STEP =
  'px-1 text-xs text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200 ' +
  'disabled:text-gray-300 dark:disabled:text-gray-600 disabled:cursor-not-allowed'

/**
 * The box the magnifying glass opens. Matches stay where they are on the board and
 * the rest dims; Enter jumps to the next match and Shift+Enter to the previous one.
 * Escape closes the box, as in the backlog.
 */
export function BoardFindBox({ query, onQueryChange, matchCount, activeIndex, onStep, onClose }: Props) {
  const finding = query.trim() !== ''
  let status = ''
  if (finding) status = matchCount === 0 ? 'No matches' : `${activeIndex + 1} of ${matchCount}`

  return (
    <div className="mt-1.5">
      <input
        autoFocus
        type="search"
        value={query}
        onChange={(e) => onQueryChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            if (matchCount > 0) onStep(e.shiftKey ? -1 : 1)
          } else if (e.key === 'Escape') {
            onClose()
          }
        }}
        placeholder="ID or title…"
        aria-label="Find a feature on the board by ID or title"
        className="w-full text-xs px-2 py-1 rounded-md bg-canvas shadow-soft-sm border border-transparent focus:border-blue-300 focus:outline-none text-gray-800 dark:text-gray-200 placeholder:text-gray-400"
      />
      <div className="flex items-center mt-1 min-h-4">
        {/* Read out as the count changes, so a screen reader hears "No matches" too. */}
        <span
          role="status"
          aria-live="polite"
          className={`text-[11px] tabular-nums whitespace-nowrap ${matchCount === 0 ? 'text-red-500' : 'text-gray-500 dark:text-gray-400'}`}
        >
          {status}
        </span>
        {finding && (
          <span className="ml-auto">
            <button type="button" className={STEP} disabled={matchCount === 0} onClick={() => onStep(-1)} aria-label="Previous match" title="Previous match (Shift+Enter)">↑</button>
            <button type="button" className={STEP} disabled={matchCount === 0} onClick={() => onStep(1)} aria-label="Next match" title="Next match (Enter)">↓</button>
          </span>
        )}
      </div>
    </div>
  )
}
