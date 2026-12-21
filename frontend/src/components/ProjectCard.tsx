import { Link } from 'react-router'
import { termOf } from '@/utils/incrementTerm'
import { paths } from '@/routes/paths'
import { ActionsMenu, type Action } from '@/components/ActionsMenu'
import { StalenessBadge } from '@/components/StalenessBadge'
import { TeamPill } from '@/components/TeamPill'
import { fmtDate } from '@/utils/dates'
import { formatShare } from '@/utils/shares'
import { CARD_LINK, CARD_LINK_HOST } from '@/utils/cardLink'
import type { Project, ProjectPushStatus, Team } from '@/types'

interface Props {
  readonly project: Project
  /**
   * The teams to name on the card: every team serving the project on a full
   * card, the lane's own team on a lane card. Empty for a project no team serves.
   */
  readonly teams: readonly Team[]
  /**
   * `projects`: the full card, ending in the team pill. `lane`: the Teams
   * perspective's compact card — the lane already says whose project it is, so it
   * shows only the share, and drops the description to match the team card's height.
   */
  readonly variant: 'projects' | 'lane'
  /** One per team named on the card that serves the project (ADR 0028). */
  readonly pushStatuses: readonly ProjectPushStatus[]
  /** The ⋯ menu's items; null for readers, who get no menu at all. */
  readonly actions: readonly Action[] | null
}

/**
 * A project on the home page, the same in both perspectives.
 *
 * The name (and the ⋯), the description, the PI the project is in today and — in
 * the Projects perspective, on a line of its own — the team serving it. Effort and
 * capacity figures are left to the board on purpose: this page answers "what is
 * there and where does it stand", not "how full is it".
 */
export function ProjectCard({ project, teams, variant, pushStatuses, actions }: Props) {
  const pi = project.current_pi
  const headingId = `project-card-${project.system_id}`
  // The staleness badge asks for an action, so it is the one push state worth a
  // card's room; "in sync" and "never pushed" stay on the board header (§6.6).
  const staleOf = (teamId: string) =>
    pushStatuses.find(
      (status) => status.team_id === teamId && status.available_source !== 'manual' && status.stale_sprints > 0,
    ) ?? null
  const team = teams[0]
  const laneStale = team ? staleOf(team.system_id) : null

  return (
    <article
      aria-labelledby={headingId}
      className={`${variant === 'lane' ? 'h-20' : 'min-h-[128px]'} ${CARD_LINK_HOST} box-border overflow-hidden flex flex-col gap-2 bg-white dark:bg-gray-800 rounded-xl shadow-soft-sm hover:shadow-soft transition-shadow pl-4 pr-2 py-2.5`}
    >
      <div className="flex items-center gap-1.5 min-w-0">
        <h3 id={headingId} className="min-w-0 truncate text-base font-semibold text-gray-900 dark:text-gray-100">
          <Link to={paths.project(project.system_id)} className={`${CARD_LINK} group-hover:text-blue-700 dark:group-hover:text-blue-400`}>
            {project.name}
          </Link>
        </h3>
        {project.azure_devops_url && (
          <a
            href={project.azure_devops_url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Open in Azure DevOps"
            title="Open in Azure DevOps"
            className="relative z-10 shrink-0 text-blue-600 hover:text-blue-800 dark:text-blue-400"
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M14 4h6v6" />
              <path d="M20 4 10 14" />
              <path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5" />
            </svg>
          </a>
        )}
        {actions && (
          <span className="ml-auto">
            <ActionsMenu label={`Actions for project ${project.name}`} actions={actions} />
          </span>
        )}
      </div>

      {/* Always rendered on a full card, so cards with and without a description line up. */}
      {variant === 'projects' && (
        <p className="-mt-1 min-h-4 truncate text-xs text-gray-500 dark:text-gray-400">{project.description}</p>
      )}

      {/*
        The full card gives the team its own line under the PI: one line could not hold
        the PI's dates, the team pill and the staleness badge in a 280px grid column, and
        the team name was the first thing squeezed out. The badge stays right beside the
        team that caused it (§7.0). The lane card shows only the share, so one line fits.
      */}
      <div
        className={`mt-auto pr-2 min-w-0 flex ${variant === 'projects' ? 'flex-col gap-1.5' : 'items-center justify-between gap-2'}`}
      >
        {pi ? (
          <p className="min-w-0 truncate text-[13px] text-gray-900 dark:text-gray-100">
            <span className="font-semibold">{pi.name}</span>{' '}
            <span className="text-xs text-gray-500 dark:text-gray-400">
              {fmtDate(pi.start_date)} – {fmtDate(pi.end_date)}
            </span>
          </p>
        ) : (
          <p className="text-xs text-gray-400 dark:text-gray-500">No current {termOf(project).one}</p>
        )}
        {variant === 'projects' ? (
          // Several teams wrap onto further lines: each keeps its own badge beside it.
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            {teams.length === 0 && <TeamPill team={undefined} projectId={project.system_id} />}
            {teams.map((served) => {
              const stale = staleOf(served.system_id)
              return (
                <span key={served.system_id} className="inline-flex items-center gap-1.5 min-w-0">
                  <TeamPill team={served} projectId={project.system_id} />
                  {stale && <StalenessBadge status={stale} compact teamName={teams.length > 1 ? served.name : undefined} />}
                </span>
              )
            })}
          </div>
        ) : (
          <div className="flex items-center gap-1.5 min-w-0">
            {laneStale && <StalenessBadge status={laneStale} compact />}
            {team && (
              <span
                title={`Share of ${team.name}`}
                className="shrink-0 px-2 py-0.5 rounded-full bg-gray-100 dark:bg-gray-700 text-xs font-semibold text-gray-700 dark:text-gray-200"
              >
                {formatShare(
                  team.project_shares?.[project.system_id],
                  team.project_share_days?.[project.system_id],
                  team.remaining_project_id === project.system_id,
                )}
              </span>
            )}
          </div>
        )}
      </div>
    </article>
  )
}
