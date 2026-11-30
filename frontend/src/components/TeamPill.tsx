import { Link } from 'react-router'
import { paths } from '@/routes/paths'
import { teamColor } from '@/utils/teamColors'
import { formatShare } from '@/utils/shares'
import type { Team } from '@/types'

interface Props {
  /** The team serving the project, or undefined for a project no team serves. */
  readonly team: Team | undefined
  readonly projectId: string
}

/**
 * Which team serves a project, in that team's colour — the same colour as its card
 * in the Teams perspective, so the two views read as one map.
 *
 * The share rides along because a team name alone reads as though the whole team
 * were on this project (§6.3).
 */
export function TeamPill({ team, projectId }: Props) {
  if (!team) {
    return (
      <span className="shrink-0 px-2.5 py-0.5 rounded-full border border-dashed border-gray-400 dark:border-gray-500 text-xs font-medium text-gray-500 dark:text-gray-400">
        No team
      </span>
    )
  }
  const colors = teamColor(team.color)
  const share = formatShare(
    team.project_shares?.[projectId],
    team.project_share_days?.[projectId],
    team.remaining_project_id === projectId,
  )
  return (
    <Link
      to={paths.team(team.system_id)}
      aria-label={`Team ${team.name}, ${share}`}
      title={`Open team ${team.name}`}
      className={`relative z-10 min-w-0 inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold hover:ring-2 hover:ring-black/10 dark:hover:ring-white/20 ${colors.pill}`}
    >
      <span className={`shrink-0 w-2 h-2 rounded-full ${colors.solid}`} aria-hidden="true" />
      <span className="truncate">{team.name}</span>
      <span className="shrink-0 font-medium opacity-80">· {share}</span>
    </Link>
  )
}
