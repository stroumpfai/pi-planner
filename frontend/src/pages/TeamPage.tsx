import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { AbsencesView } from '@/components/AbsencesView'
import { AchievementView } from '@/components/AchievementView'
import { EditTeamModal } from '@/components/EditTeamModal'
import { MeetingsView } from '@/components/MeetingsView'
import { TeamCapacityView } from '@/components/TeamCapacityView'
import { TeamMembersView } from '@/components/TeamMembersView'
import { TeamProjectsView } from '@/components/TeamProjectsView'
import { WorkingDaysView } from '@/components/WorkingDaysView'
import { useTeamRead } from '@/hooks/useTeams'
import { useAuthStore } from '@/stores/authStore'
import { paths, TEAM_VIEW_LABELS, type TeamViewId } from '@/routes/paths'

interface Props {
  readonly teamId: string
  /** The open view — from the URL, so each one can be bookmarked. */
  readonly view: TeamViewId
}

interface TeamView {
  readonly id: TeamViewId
  readonly label: string
  /** Built by a later step. Listed, so the rail is the whole area, but never a dead click. */
  readonly pending?: boolean
}

/**
 * The seven views of a team, in the order the design fixes them. Achievement
 * sits beside Capacity: the same columns, the other half of the question.
 */
const VIEWS: readonly TeamView[] = [
  { id: 'members', label: TEAM_VIEW_LABELS['members'] },
  { id: 'working-days', label: TEAM_VIEW_LABELS['working-days'] },
  { id: 'absences', label: TEAM_VIEW_LABELS['absences'] },
  { id: 'meetings', label: TEAM_VIEW_LABELS['meetings'] },
  { id: 'capacity', label: TEAM_VIEW_LABELS['capacity'] },
  { id: 'achievement', label: TEAM_VIEW_LABELS['achievement'] },
  { id: 'projects', label: TEAM_VIEW_LABELS['projects'] },
]

/**
 * The team workspace: a left rail and one view (teams.md §7.0; design §2).
 *
 * A rail rather than a tab strip. Seven destinations is past what a tab row reads
 * well at, and the rail carries what a tab row has nowhere to put: which team you
 * are in, how many people are on it, and the way back out. It is the shell for
 * every team view, so all seven are listed from the start; anything a later step
 * has yet to build is marked as such rather than omitted, because a rail that
 * grows items as steps land would keep moving under people who had learned it.
 *
 * There is deliberately **no edit-mode button** anywhere here: team writes take
 * no lock (§4.1), and the header's control shows only when the URL names a
 * project, which a team URL never does.
 */
export const TeamPage: React.FC<Props> = ({ teamId, view }) => {
  const { data } = useTeamRead(teamId)
  const navigate = useNavigate()
  const setView = (next: TeamViewId) => navigate(paths.team(teamId, next))
  const [focusMemberId, setFocusMemberId] = useState<string | null>(null)
  const canEdit = useAuthStore((s) => s.canEdit())
  const [editingTeam, setEditingTeam] = useState(false)

  const team = data?.team
  const memberCount = team?.member_count ?? 0

  return (
    <div className="flex flex-1 min-h-0">
      <nav
        aria-label="Team views"
        className="w-[172px] shrink-0 border-r border-white/60 dark:border-white/10 px-3 py-4 overflow-y-auto"
      >
        <Link to={paths.home()} className="text-xs text-gray-500 dark:text-gray-400 hover:text-blue-600">
          ◄ All teams
        </Link>

        <div className="mt-4 px-1">
          <p className="text-sm font-semibold text-gray-900 dark:text-gray-100 wrap-break-word">
            {team?.name ?? 'Team'}
          </p>
          <p className="text-xs text-gray-400 dark:text-gray-500">
            {memberCount === 1 ? '1 member' : `${memberCount} members`}
          </p>
        </div>

        <ul className="mt-4 space-y-0.5">
          {VIEWS.map((item) => {
            const active = item.id === view
            const className = `block w-full text-left px-2.5 py-1.5 rounded-lg text-sm transition-colors ${
              active
                ? 'bg-band shadow-soft-inset text-blue-600 dark:text-blue-400 font-medium'
                : 'text-gray-600 dark:text-gray-300 hover:bg-band/60'
            }`
            return (
              <li key={item.id}>
                {item.pending ? (
                  <button
                    type="button"
                    disabled
                    title="Not built yet"
                    className={`${className} opacity-40 cursor-not-allowed hover:bg-transparent`}
                  >
                    {item.label}
                  </button>
                ) : (
                  // A link, so a view can be opened in a new tab (middle-click).
                  <Link to={paths.team(teamId, item.id)} aria-current={active ? 'page' : undefined} className={className}>
                    {item.label}
                  </Link>
                )}
              </li>
            )
          })}
        </ul>
      </nav>

      {editingTeam && team && <EditTeamModal open team={team} onClose={() => setEditingTeam(false)} />}

      <div className="flex-1 min-w-0 overflow-y-auto">
        {view === 'members' && (
          <TeamMembersView
            teamId={teamId}
            onOpenWorkingDays={(memberId) => {
              // Hours and focus are read-only in Members; this is where they are
              // actually set, so the chip navigates instead of editing (§7.2).
              setFocusMemberId(memberId)
              setView('working-days')
            }}
          />
        )}
        {view === 'working-days' && <WorkingDaysView teamId={teamId} focusMemberId={focusMemberId} />}
        {view === 'absences' && <AbsencesView teamId={teamId} />}
        {view === 'meetings' && <MeetingsView teamId={teamId} />}
        {/* The sprint calendar comes from the projects served, so a team with none
            is sent to the view that gives it one rather than shown an empty grid. */}
        {view === 'capacity' && (
          <TeamCapacityView teamId={teamId} onOpenProjects={() => setView('projects')} />
        )}
        {view === 'achievement' && (
          <AchievementView
            teamId={teamId}
            onOpenProjects={() => setView('projects')}
            // The forecast window is a team setting: offered where it is read.
            onEditTeam={canEdit && team ? () => setEditingTeam(true) : undefined}
          />
        )}
        {view === 'projects' && (
          <TeamProjectsView teamId={teamId} teamName={team?.name ?? 'this team'} />
        )}
      </div>
    </div>
  )
}
