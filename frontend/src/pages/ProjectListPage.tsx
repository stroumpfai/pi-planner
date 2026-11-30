import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { useProjects, useDeleteProject } from '@/hooks/useProjects'
import { useTeams } from '@/hooks/useTeams'
import { useHomeView } from '@/hooks/useRoute'
import { statusFor, useTeamCapacityStatus } from '@/hooks/useTeamPush'
import { paths } from '@/routes/paths'
import { useAuthStore } from '@/stores/authStore'
import { toast } from '@/stores/toastStore'
import { CreateProjectModal } from '@/components/CreateProjectModal'
import { EditProjectModal } from '@/components/EditProjectModal'
import { CreateTeamModal } from '@/components/CreateTeamModal'
import { EditTeamModal } from '@/components/EditTeamModal'
import { DeleteTeamDialog } from '@/components/DeleteTeamDialog'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { SnapshotsModal } from '@/components/SnapshotsModal'
import { HOME_PANEL_ID, HomeHeader, homeTabId } from '@/components/HomeHeader'
import { ProjectsPerspective } from '@/components/ProjectsPerspective'
import type { Action } from '@/components/ActionsMenu'
import type { Project, Team } from '@/types'
import { downloadExport } from '@/utils/download'
import { overAllocated } from '@/utils/memberLoads'
import { formatShare } from '@/utils/shares'

/** Download an export file, saying so if the server refused. */
async function exportFile(url: string, filenameFallback: string): Promise<void> {
  try {
    await downloadExport(url, filenameFallback)
  } catch {
    toast.error('Export failed')
  }
}

interface ExportButtonProps {
  readonly exportUrl: string
  readonly filenameFallback: string
}

function ExportButton({ exportUrl, filenameFallback }: ExportButtonProps) {
  const [loading, setLoading] = useState(false)
  const handleExport = async () => {
    setLoading(true)
    await exportFile(exportUrl, filenameFallback)
    setLoading(false)
  }
  return (
    <IconButton label={loading ? 'Exporting…' : 'Export'} onClick={handleExport} disabled={loading}>
      <path d="M12 3v12" />
      <path d="m7 12 5 5 5-5" />
      <path d="M5 21h14" />
    </IconButton>
  )
}

interface IconButtonProps {
  /** The accessible name **and** the tooltip: the glyph alone names nothing. */
  readonly label: string
  readonly onClick: () => void
  readonly disabled?: boolean
  readonly destructive?: boolean
  readonly children: React.ReactNode
}

/**
 * One row action, drawn as a glyph (design §1: the Actions column is 92px).
 *
 * Four labelled text buttons would be wider than the project name they belong
 * to, which is why the design puts icons here — but an icon with no accessible
 * name is a button nobody can address, so `label` is both `aria-label` and
 * `title` and every test and spec selects by it.
 */
function IconButton({ label, onClick, disabled = false, destructive = false, children }: IconButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className={`p-1 rounded-lg transition-colors disabled:opacity-40 ${
        destructive
          ? 'text-gray-400 hover:text-red-600 dark:hover:text-red-400'
          : 'text-gray-400 hover:text-blue-600 dark:hover:text-blue-400'
      }`}
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        className="w-4 h-4"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        {children}
      </svg>
    </button>
  )
}

// The column templates of the teams table (until the Teams perspective replaces it). Readers lose the
// Actions column entirely — the badges stay, because staleness is information
// rather than an action (design §1).
const TEAM_COLUMNS = 'grid-cols-[1.1fr_74px_1.3fr_92px]'
const TEAM_COLUMNS_READER = 'grid-cols-[1.1fr_74px_1.3fr]'

interface ColumnHeadersProps {
  readonly columns: readonly string[]
  readonly template: string
}

/** The uppercase rule above each table — what makes the two lists read as columns. */
function ColumnHeaders({ columns, template }: ColumnHeadersProps) {
  return (
    <div
      aria-hidden="true"
      className={`grid ${template} gap-3 px-4 py-2 border-b border-white/60 dark:border-white/10 bg-band/30 text-[10.5px] uppercase tracking-[0.04em] text-gray-400 dark:text-gray-500`}
    >
      {columns.map((column) => (
        <span key={column} className={column === 'Actions' ? 'text-right' : ''}>
          {column}
        </span>
      ))}
    </div>
  )
}

interface ServedProjectsProps {
  readonly team: Team
  readonly nameOf: (projectId: string) => string
}

/**
 * What a team serves, one project per line with its share (design §1).
 *
 * The over-allocation warning lives here rather than on the project rows because
 * this is where the shares are all visible at once — a single project row cannot
 * show that its 70% is part of a 120% (§6.3), and the per-member loads name who
 * is over (ADR 0009). It warns and never blocks: teams
 * really are overcommitted, and the tool exists to show it.
 */
function ServedProjects({ team, nameOf }: ServedProjectsProps) {
  const served = team.project_ids ?? []
  if (served.length === 0) {
    return <p className="text-xs text-gray-400 dark:text-gray-500 pt-0.5">no project yet</p>
  }

  const shares = team.project_shares ?? {}
  // Per member, not the shares summed: a project can count only some of the
  // team, and then the sum is nobody's load (ADR 0009).
  const over = overAllocated(team.member_loads ?? [])

  return (
    <div className="min-w-0 text-xs pt-0.5 space-y-0.5">
      {served.map((projectId) => (
        <p key={projectId} className="truncate text-gray-600 dark:text-gray-300">
          {nameOf(projectId)}{' '}
          <span className="text-gray-400 dark:text-gray-500">
            {formatShare(
              shares[projectId],
              team.project_share_days?.[projectId],
              team.remaining_project_id === projectId,
            )}
          </span>
        </p>
      ))}
      {over.length > 0 && (
        <p className="text-amber-600 dark:text-amber-400">
          over-allocated: {over.map((load) => `${load.name} ${Math.round(load.share_pct)}%`).join(', ')}
        </p>
      )}
    </div>
  )
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

export function ProjectListPage() {
  // `fresh`: each card shows the project's current PI, which other users, agents
  // and the date itself change while nobody on this page is listening.
  const { data: projects, isLoading } = useProjects({ fresh: true })
  const { data: teams, isLoading: teamsLoading } = useTeams()
  // Staleness sits on the project card, one glance from the team that moved (§6.6, §7.0).
  const { data: pushStatuses } = useTeamCapacityStatus()
  const deleteProject = useDeleteProject()
  const canEdit = useAuthStore((s) => s.canEdit())
  const [view, setView] = useHomeView()
  const [showCreate, setShowCreate] = useState(false)
  const [editTarget, setEditTarget] = useState<Project | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Project | null>(null)
  const [snapshotsTarget, setSnapshotsTarget] = useState<Project | null>(null)
  const [showCreateTeam, setShowCreateTeam] = useState(false)
  const [editTeamTarget, setEditTeamTarget] = useState<Team | null>(null)
  const [deleteTeamTarget, setDeleteTeamTarget] = useState<Team | null>(null)

  // The Serves column names each project a team serves, and only the projects
  // list holds names — the team carries ids and shares.
  const projectName = useMemo(() => {
    const byId = new Map((projects ?? []).map((project) => [project.system_id, project.name]))
    return (projectId: string) => byId.get(projectId) ?? 'unknown project'
  }, [projects])

  // A project carries no team field — the assignment is only visible from the team's
  // side, as `project_ids`. A project has at most one team (§6.1), so this inverts
  // cleanly into a lookup rather than a list per project.
  const teamByProject = useMemo(() => {
    const byProject = new Map<string, Team>()
    for (const team of teams ?? []) {
      for (const projectId of team.project_ids ?? []) byProject.set(projectId, team)
    }
    return byProject
  }, [teams])

  const projectActions = (project: Project): readonly Action[] | null =>
    canEdit
      ? [
          { label: 'Edit', onSelect: () => setEditTarget(project) },
          { label: 'Snapshots', onSelect: () => setSnapshotsTarget(project) },
          {
            label: 'Export',
            onSelect: () => void exportFile(`/api/v1/projects/${project.system_id}/export`, `${project.name}.json`),
          },
          { label: 'Delete…', destructive: true, onSelect: () => setDeleteTarget(project) },
        ]
      : null

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <span className="text-gray-400 text-sm">Loading projects…</span>
      </div>
    )
  }

  return (
    <div className="w-full max-w-7xl mx-auto py-8 px-6 overflow-y-auto">
      <HomeHeader
        view={view}
        onViewChange={setView}
        projectCount={projects?.length ?? 0}
        teamCount={teams?.length ?? 0}
        canEdit={canEdit}
        onNewTeam={() => setShowCreateTeam(true)}
        onNewProject={() => setShowCreate(true)}
      />

      <div role="tabpanel" id={HOME_PANEL_ID} aria-labelledby={homeTabId(view)}>
        {view === 'projects' ? (
          <ProjectsPerspective
            projects={projects ?? []}
            teamByProject={teamByProject}
            pushStatusOf={(projectId) => statusFor(pushStatuses, projectId)}
            actionsFor={projectActions}
          />
        ) : (
        <section aria-labelledby="teams-heading" className="px-3">
          <div className="flex items-center gap-2 mb-3">
            {/* The count sits beside the heading, not inside it: an accessible
                name of "Teams 4" would name the section after its own row count. */}
            <h2 id="teams-heading" className="text-lg font-bold text-gray-900 dark:text-gray-100">
              Teams
            </h2>
            <span className="px-2 py-0.5 rounded-full bg-gray-200 dark:bg-gray-700 text-xs font-semibold text-gray-700 dark:text-gray-300">
              {teams?.length ?? 0}
            </span>
          </div>
          {teamsLoading ? (
            <p className="text-sm text-gray-400 dark:text-gray-500">Loading teams…</p>
          ) : teams?.length === 0 ? (
            <div className="text-center py-16 text-gray-400 dark:text-gray-500 bg-canvas shadow-soft rounded-xl">
              <p className="text-sm">
                No teams yet — a team lets you compute sprint capacity from who is available.
              </p>
            </div>
          ) : (
            <div className="bg-canvas shadow-soft rounded-xl overflow-hidden">
              <ColumnHeaders
                columns={canEdit ? ['Team', 'Members', 'Serves', 'Actions'] : ['Team', 'Members', 'Serves']}
                template={canEdit ? TEAM_COLUMNS : TEAM_COLUMNS_READER}
              />
              <ul className="divide-y divide-white/60">
                {teams?.map((team) => (
                  <li
                    key={team.system_id}
                    className={`grid ${canEdit ? TEAM_COLUMNS : TEAM_COLUMNS_READER} gap-3 items-start px-4 py-3 hover:bg-band/40`}
                  >
                    <div className="min-w-0">
                      <Link to={paths.team(team.system_id)} className="block w-full text-left">
                        <p className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">{team.name}</p>
                        {team.description && (
                          <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 leading-relaxed line-clamp-2">
                            {team.description}
                          </p>
                        )}
                      </Link>
                    </div>

                    <div
                      className="text-xs text-gray-600 dark:text-gray-300 pt-0.5"
                      aria-label={plural(team.member_count ?? 0, 'member')}
                    >
                      {team.member_count ?? 0}
                    </div>

                    <ServedProjects team={team} nameOf={projectName} />

                    {canEdit && (
                      <div className="flex items-center justify-end gap-0.5">
                        <IconButton label="Edit" onClick={() => setEditTeamTarget(team)}>
                          <path d="M12 20h9" />
                          <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
                        </IconButton>
                        <ExportButton
                          exportUrl={`/api/v1/teams/${team.system_id}/export`}
                          filenameFallback={`${team.name}.json`}
                        />
                        <IconButton label="Delete" destructive onClick={() => setDeleteTeamTarget(team)}>
                          <path d="M4 7h16" />
                          <path d="M10 11v6M14 11v6" />
                          <path d="M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12" />
                          <path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
                        </IconButton>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
        )}
      </div>

      <CreateProjectModal open={showCreate} onClose={() => setShowCreate(false)} />

      {editTarget && (
        <EditProjectModal
          open
          project={editTarget}
          onClose={() => setEditTarget(null)}
        />
      )}

      {snapshotsTarget && (
        <SnapshotsModal
          projectId={snapshotsTarget.system_id}
          open={snapshotsTarget !== null}
          onClose={() => setSnapshotsTarget(null)}
        />
      )}

      <CreateTeamModal open={showCreateTeam} onClose={() => setShowCreateTeam(false)} />

      {editTeamTarget && (
        <EditTeamModal open team={editTeamTarget} onClose={() => setEditTeamTarget(null)} />
      )}

      {deleteTeamTarget && (
        <DeleteTeamDialog team={deleteTeamTarget} onClose={() => setDeleteTeamTarget(null)} />
      )}

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete project"
        description={`"${deleteTarget?.name}" and all its data will be permanently deleted.`}
        confirmLabel="Delete"
        destructive
        onConfirm={() => {
          if (deleteTarget) deleteProject.mutate(deleteTarget.system_id)
          setDeleteTarget(null)
        }}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  )
}
