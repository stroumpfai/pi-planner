import { Link } from 'react-router'
import { fmtDateTime } from '@/utils/dates'
import { paths } from '@/routes/paths'
import { Hint } from '@/components/Hint'
import type { ProjectPushStatus } from '@/types'

const AMBER = 'shrink-0 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'

/** "1 sprint differs from the team" / "3 sprints differ from team Platform". */
function staleSentence(count: number, from = 'the team'): string {
  return count === 1 ? `1 sprint differs from ${from}` : `${count} sprints differ from ${from}`
}

/** The warning triangle every staleness mark carries, so it is recognised wherever it shows. */
export function StaleIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
      <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
    </svg>
  )
}

interface Props {
  readonly status: ProjectPushStatus | null
  /** The board header has room for the timestamp. */
  readonly showPushedAt?: boolean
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
 * **"⚠ 3 sprints differ"** is amber, because it is the one that asks for an action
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
export function StalenessBadge({ status, showPushedAt = false, teamName }: Props) {
  const prefix = teamName ? `${teamName}: ` : ''
  if (!status || status.available_source === 'manual') return null

  if (status.stale_sprints > 0) {
    return (
      <span role="status" className={`${AMBER} inline-flex items-center gap-1 px-2 py-0.5 text-[10px]`}>
        <StaleIcon />
        {staleSentence(status.stale_sprints, teamName ? `team ${teamName}` : undefined)}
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

const COUNT = `${AMBER} inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-semibold`

interface CountProps {
  /** How many sprints differ; nothing renders at 0. */
  readonly count: number
  readonly teamName: string
}

/**
 * A home-page card's mark: ⚠ and the count, linking to the team's Projects tab,
 * where "Update projects" brings the sprints back in line (§6.7).
 *
 * The card is one stretched link to the project, so this sits above it
 * (`relative z-10`) to keep its own tooltip and click.
 */
export function StaleCountLink({ count, teamName, teamId }: CountProps & { readonly teamId: string }) {
  if (count <= 0) return null
  const sentence = staleSentence(count, `team ${teamName}`)
  return (
    <Hint
      content={
        <>
          <span className="block font-semibold">{sentence}</span>
          <span className="block text-gray-300">Click to review them in the team&apos;s Projects tab.</span>
        </>
      }
    >
      <Link
        to={paths.team(teamId, 'projects')}
        aria-label={`${sentence}, review in the team's Projects tab`}
        className={`${COUNT} relative z-10 hover:ring-2 hover:ring-amber-300 dark:hover:ring-amber-700`}
      >
        <StaleIcon />
        <span aria-hidden="true">{count}</span>
      </Link>
    </Hint>
  )
}

/**
 * A PI list row's mark: ⚠ and the count of that PI's sprints that differ.
 *
 * Not a link, because the row it sits in already is; the sentence is in the
 * tooltip for the eye and in hidden text for a screen reader, which reads it
 * as part of the row's link.
 */
export function StaleCount({ count, teamName, scope }: CountProps & { readonly scope: string }) {
  if (count <= 0) return null
  const sentence = count === 1
    ? `1 sprint of this ${scope} differs from team ${teamName}`
    : `${count} sprints of this ${scope} differ from team ${teamName}`
  return (
    <Hint content={sentence} side="right">
      <span className={COUNT}>
        <StaleIcon />
        <span aria-hidden="true">{count}</span>
        <span className="sr-only">{sentence}</span>
      </span>
    </Hint>
  )
}
