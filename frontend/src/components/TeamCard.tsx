import { Link } from 'react-router'
import { paths } from '@/routes/paths'
import { ActionsMenu, type Action } from '@/components/ActionsMenu'
import { MemberLoadStrip } from '@/components/MemberLoadStrip'
import { teamColor } from '@/utils/teamColors'
import { CARD_LINK, CARD_LINK_HOST } from '@/utils/cardLink'
import type { Team } from '@/types'

interface Props {
  readonly team: Team
  /** The ⋯ menu's items; null for readers. */
  readonly actions: readonly Action[] | null
}

/** "ASTRANA" → "AS", "Data Platform" → "DP". */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  const letters = words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? '?').slice(0, 2)
  return letters.toUpperCase()
}

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`

/**
 * A team at the head of its lane: a soft tint of its colour, so it reads as the
 * lane's label rather than as another card competing with its projects.
 */
export function TeamCard({ team, actions }: Props) {
  const colors = teamColor(team.color)
  const projectCount = team.project_ids?.length ?? 0
  return (
    <div
      className={`${CARD_LINK_HOST} h-20 w-full sm:w-[216px] shrink-0 self-start box-border flex flex-col gap-1.5 rounded-xl border border-l-4 pl-3 pr-1.5 py-2.5 ${colors.card}`}
    >
      <div className="flex items-center gap-2.5 h-8 min-w-0">
        <span
          aria-hidden="true"
          className={`shrink-0 w-7 h-7 rounded-lg flex items-center justify-center text-xs font-bold text-white ${colors.solid}`}
        >
          {initials(team.name)}
        </span>
        <h3 id={`team-heading-${team.system_id}`} className={`min-w-0 truncate text-base font-bold ${colors.title}`}>
          <Link to={paths.team(team.system_id)} className={`${CARD_LINK} group-hover:underline`}>
            {team.name}
          </Link>
        </h3>
        {actions && (
          <span className="ml-auto">
            <ActionsMenu label={`Actions for team ${team.name}`} actions={actions} className={colors.muted} />
          </span>
        )}
      </div>
      <div className="flex items-center justify-between gap-2 pr-1.5 min-w-0">
        <span className={`truncate text-xs ${colors.muted}`}>
          {plural(team.member_count ?? 0, 'member')} · {plural(projectCount, 'project')}
        </span>
        <MemberLoadStrip loads={team.member_loads ?? []} barClass={colors.bar} />
      </div>
    </div>
  )
}
