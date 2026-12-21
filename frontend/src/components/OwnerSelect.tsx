import { useId } from 'react'
import { useProjectTeams } from '@/hooks/useProjectTeams'

interface Props {
  readonly projectId: string
  /** The item's own team, or null when it follows `inherited`. */
  readonly value: string | null
  readonly onChange: (teamId: string | null) => void
  /** What the item follows without a team of its own. */
  readonly inherits: 'default' | 'feature'
  /**
   * The feature's own team, for a story or bug: null when the feature follows
   * the default team, undefined when the feature is not known here.
   */
  readonly featureTeamId?: string | null
  /** The item's Area Path. With one, the owner comes from the teams' rules and is not chosen here. */
  readonly areaPath?: string | null
  readonly disabled?: boolean
  /** False keeps the teams unread: a closed modal sits mounted in every list row. */
  readonly enabled?: boolean
}

const SELECT =
  'mt-1 block w-full rounded-md border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 shadow-xs focus:border-blue-500 focus:ring-blue-500 sm:text-sm disabled:bg-gray-100 dark:disabled:bg-gray-800 disabled:text-gray-500 dark:disabled:text-gray-400 disabled:cursor-not-allowed'

/**
 * The team that owns an item (ADR 0027).
 *
 * Drawn only on a project several teams serve — with one team or none there is
 * nothing to choose. The blank choice is not "no owner": the item then follows
 * its feature's team, or the project's default team, and the option says which.
 *
 * **An item with an Area Path is not chosen here.** Its owner comes from the
 * teams' area path rules, so that the next import cannot disagree with a form;
 * the field then shows the owner and says where to change it.
 */
export function OwnerSelect({
  projectId, value, onChange, inherits, featureTeamId, areaPath = null, disabled = false, enabled = true,
}: Props) {
  const selectId = useId()
  const { data: teams } = useProjectTeams(projectId, { enabled })
  if (!teams || teams.length < 2) return null

  const nameOf = (teamId: string | null | undefined) => teams.find((team) => team.team_id === teamId)?.name
  const defaultName = teams.find((team) => team.is_default)?.name
  const followed = inherits === 'feature' && featureTeamId
    ? `the feature’s team (${nameOf(featureTeamId) ?? 'unknown'})`
    : inherits === 'feature' && featureTeamId === undefined
      ? 'its feature’s team'
      : defaultName
        ? `the default team (${defaultName})`
        : 'no team'
  const byRule = !!areaPath

  return (
    <div>
      <label htmlFor={selectId} className="block text-sm font-medium text-gray-700 dark:text-gray-300">
        Team
      </label>
      <select
        id={selectId}
        name="team_id"
        value={value ?? ''}
        disabled={disabled || byRule}
        onChange={(e) => onChange(e.target.value || null)}
        className={SELECT}
      >
        <option value="">Follows {followed}</option>
        {teams.map((team) => (
          <option key={team.team_id} value={team.team_id}>{team.name}</option>
        ))}
      </select>
      {byRule && (
        <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
          Set by the Area Path “{areaPath}”. Change it in the area paths of a team’s project assignment.
        </p>
      )}
    </div>
  )
}
