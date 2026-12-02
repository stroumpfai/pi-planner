import { useRef } from 'react'

interface Props {
  readonly query: string
  readonly onQueryChange: (query: string) => void
  readonly matchCount: number
  /** 0-based position of the current match, or -1 with none. */
  readonly activeIndex: number
  /** +1 for the next match, -1 for the previous; both wrap round. */
  readonly onStep: (direction: 1 | -1) => void
}

const STEP =
  'px-1 text-xs text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200 ' +
  'disabled:text-gray-300 dark:disabled:text-gray-600 disabled:cursor-not-allowed'

/**
 * Find a feature on the board by ID or title. Enter jumps to the next match and
 * Shift+Enter to the previous one; Escape clears the box.
 */
export function BoardFindBox({ query, onQueryChange, matchCount, activeIndex, onStep }: Props) {
  const inputRef = useRef<HTMLInputElement>(null)
  const finding = query.trim() !== ''
  let status = ''
  if (finding) status = matchCount === 0 ? 'No matches' : `${activeIndex + 1} of ${matchCount}`

  return (
    <div className="inline-flex items-center gap-1 rounded-md border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 pl-2 pr-1">
      <span aria-hidden="true" className="text-xs text-gray-400">⌕</span>
      <input
        ref={inputRef}
        type="search"
        value={query}
        onChange={(e) => onQueryChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            if (matchCount > 0) onStep(e.shiftKey ? -1 : 1)
          } else if (e.key === 'Escape') {
            onQueryChange('')
          }
        }}
        placeholder="Find feature"
        aria-label="Find a feature on the board by ID or title"
        className="w-36 py-1 text-xs bg-transparent text-gray-800 dark:text-gray-100 placeholder:text-gray-400 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
      />
      {/* Read out as the count changes, so a screen reader hears "No matches" too. */}
      <span
        role="status"
        aria-live="polite"
        className={`text-[11px] tabular-nums whitespace-nowrap ${matchCount === 0 ? 'text-red-500' : 'text-gray-500 dark:text-gray-400'}`}
      >
        {status}
      </span>
      {finding && (
        <>
          <button type="button" className={STEP} disabled={matchCount === 0} onClick={() => onStep(-1)} aria-label="Previous match" title="Previous match (Shift+Enter)">↑</button>
          <button type="button" className={STEP} disabled={matchCount === 0} onClick={() => onStep(1)} aria-label="Next match" title="Next match (Enter)">↓</button>
          <button
            type="button"
            className={STEP}
            onClick={() => { onQueryChange(''); inputRef.current?.focus() }}
            aria-label="Clear find"
          >
            ✕
          </button>
        </>
      )}
    </div>
  )
}
