import { fmtDateTime } from '@/utils/dates'
import type { ProjectPushStatus } from '@/types'

interface Props {
  readonly status: ProjectPushStatus | null
  /** Compact, for a table cell; the board header has room for the timestamp. */
  readonly showPushedAt?: boolean
  /**
   * For a home-page card, whose one footer line has no room for the sentence: a ⚠
   * and the count, with the sentence kept as the tooltip and accessible name.
   */
  readonly compact?: boolean
  /**
   * Names the team, where several serve the project and each has a badge of its
   * own (ADR 0028). Left out, the badge speaks of "the team".
   */
  readonly teamName?: string
}

/**
 * Whether a project's sprints still agree with its team (teams.md §6.6).
 *
 * Three states, drawn as three different weights on purpose:
 *
 * **"3 sprints differ"** is amber, because it is the one that asks for an action
 * — and it counts sprints that would *actually change*, never inputs that moved.
 * An absence added and removed again reports nothing, because a badge people
 * learn to ignore is worse than no badge at all.
 *
 * **"in sync"** and **"never pushed"** are grey and quiet. They are different
 * states and read differently: in sync means the numbers match, never pushed
 * means nothing has ever flowed and the board still shows hand-typed values.
 *
 * A `manual` project renders nothing at all. Nothing is meant to flow into it,
 * so it can never be behind, and a badge saying so would imply otherwise.
 */
export function StalenessBadge({ status, showPushedAt = false, compact = false, teamName }: Props) {
  const team = teamName ? `team ${teamName}` : 'the team'
  const prefix = teamName ? `${teamName}: ` : ''
  if (!status || status.available_source === 'manual') return null

  if (status.stale_sprints > 0) {
    const sentence = status.stale_sprints === 1
      ? `1 sprint differs from ${team}`
      : `${status.stale_sprints} sprints differ from ${team}`
    const amber = 'shrink-0 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'
    if (compact) {
      return (
        <span
          role="status"
          aria-label={sentence}
          title={sentence}
          className={`${amber} inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-semibold`}
        >
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
            <path d="M12 9v4" />
            <path d="M12 17h.01" />
          </svg>
          <span aria-hidden="true">{status.stale_sprints}</span>
        </span>
      )
    }
    return (
      <span role="status" className={`${amber} px-2 py-0.5 text-[10px]`}>
        {sentence}
      </span>
    )
  }

  return (
    <span className="shrink-0 text-[10px] text-gray-400 dark:text-gray-500">
      {prefix}
      {status.last_pushed_at === null
        ? 'never pushed'
        : showPushedAt
          ? `in sync · pushed ${fmtDateTime(status.last_pushed_at)}`
          : 'in sync'}
    </span>
  )
}
