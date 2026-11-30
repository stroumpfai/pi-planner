import { useMemo } from 'react'
import { Link } from 'react-router'
import { paths } from '@/routes/paths'
import { ProjectCard } from '@/components/ProjectCard'
import { TeamCard } from '@/components/TeamCard'
import { byName } from '@/components/ProjectsPerspective'
import type { Action } from '@/components/ActionsMenu'
import type { Project, ProjectPushStatus, Team } from '@/types'

interface Props {
  readonly teams: readonly Team[]
  readonly projects: readonly Project[]
  readonly teamsLoading: boolean
  readonly pushStatusOf: (projectId: string) => ProjectPushStatus | null
  readonly projectActionsFor: (project: Project) => readonly Action[] | null
  readonly teamActionsFor: (team: Team) => readonly Action[] | null
}

const COUNT = 'px-2 py-0.5 rounded-full bg-gray-200 dark:bg-gray-700 text-xs font-semibold text-gray-700 dark:text-gray-300'
const LANE_PROJECTS = 'flex-1 basis-[520px] min-w-0 grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-3 content-start'

/**
 * One lane per team, A–Z: the team's card on the left, the projects it serves on
 * the right, A–Z. Projects no team serves close the page in a dashed lane of their
 * own, because capacity cannot be computed for them.
 *
 * Lanes keep a 12px inset, the same as the Projects perspective's grid, so the first
 * row of cards sits at the same height in both.
 */
export function TeamsPerspective({ teams, projects, teamsLoading, pushStatusOf, projectActionsFor, teamActionsFor }: Props) {
  const sortedTeams = useMemo(() => [...teams].sort((a, b) => byName.compare(a.name, b.name)), [teams])
  const { served, unserved } = useMemo(() => {
    const byId = new Map(projects.map((project) => [project.system_id, project]))
    const sortProjects = (list: Project[]) => list.sort((a, b) => byName.compare(a.name, b.name))
    const servedBy = new Map<string, Project[]>()
    const taken = new Set<string>()
    for (const team of teams) {
      const own = (team.project_ids ?? []).flatMap((id) => byId.get(id) ?? [])
      own.forEach((project) => taken.add(project.system_id))
      servedBy.set(team.system_id, sortProjects(own))
    }
    return { served: servedBy, unserved: sortProjects(projects.filter((p) => !taken.has(p.system_id))) }
  }, [teams, projects])

  const projectCard = (project: Project, team: Team | undefined) => (
    <ProjectCard
      key={project.system_id}
      project={project}
      team={team}
      variant="lane"
      pushStatus={pushStatusOf(project.system_id)}
      actions={projectActionsFor(project)}
    />
  )

  return (
    <section aria-labelledby="teams-heading">
      <div className="grid sm:grid-cols-[216px_1fr] gap-4 items-center px-3">
        <div className="flex items-center gap-2">
          <h2 id="teams-heading" className="text-lg font-bold text-gray-900 dark:text-gray-100">Teams</h2>
          <span className={COUNT}>{teams.length}</span>
        </div>
        <div className="hidden sm:flex items-center gap-2" aria-hidden="true">
          <span className="text-lg font-bold text-gray-900 dark:text-gray-100">Projects</span>
          <span className={COUNT}>{projects.length}</span>
        </div>
      </div>

      {teamsLoading ? (
        <p className="p-3 text-sm text-gray-400 dark:text-gray-500">Loading teams…</p>
      ) : (
        <div className="flex flex-col gap-3.5 p-3">
          {teams.length === 0 && (
            <div className="text-center py-16 text-gray-400 dark:text-gray-500 bg-canvas shadow-soft rounded-xl">
              <p className="text-sm">No teams yet — a team lets you compute sprint capacity from who is available.</p>
            </div>
          )}

          {sortedTeams.length > 0 && (
            <ul className="flex flex-col gap-3.5">
              {sortedTeams.map((team) => {
                const own = served.get(team.system_id) ?? []
                return (
                  <li
                    key={team.system_id}
                    aria-labelledby={`team-heading-${team.system_id}`}
                    className="flex flex-wrap gap-4 rounded-2xl bg-canvas shadow-soft-sm p-3"
                  >
                    <TeamCard team={team} actions={teamActionsFor(team)} />
                    {own.length > 0 ? (
                      <div className={LANE_PROJECTS}>{own.map((project) => projectCard(project, team))}</div>
                    ) : (
                      <Link
                        to={paths.team(team.system_id, 'projects')}
                        className="flex-1 basis-[520px] h-20 flex items-center justify-center rounded-xl border-2 border-dashed border-gray-300 dark:border-gray-600 text-[13px] text-gray-600 dark:text-gray-400 hover:border-gray-400 hover:text-gray-800 dark:hover:text-gray-200"
                      >
                        No project yet — assign one from the team page
                      </Link>
                    )}
                  </li>
                )
              })}
            </ul>
          )}

          {unserved.length > 0 && (
            <section
              aria-labelledby="no-team-heading"
              className="flex flex-wrap gap-4 rounded-2xl border-2 border-dashed border-gray-400 dark:border-gray-600 p-3"
            >
              <div className="h-20 w-full sm:w-[216px] shrink-0 flex flex-col justify-center gap-0.5 px-2">
                <h3 id="no-team-heading" className="text-[15px] font-semibold text-gray-700 dark:text-gray-200">No team</h3>
                <p className="text-xs text-gray-500 dark:text-gray-400">{"Capacity can't be computed for these projects"}</p>
              </div>
              <div className={LANE_PROJECTS}>{unserved.map((project) => projectCard(project, undefined))}</div>
            </section>
          )}
        </div>
      )}
    </section>
  )
}
