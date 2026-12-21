import { useMemo, useState } from 'react'
import { useProjects, useDeleteProject } from '@/hooks/useProjects'
import { useTeams } from '@/hooks/useTeams'
import { useHomeView } from '@/hooks/useRoute'
import { statusesFor, useTeamCapacityStatus } from '@/hooks/useTeamPush'
import { compareByName } from '@/utils/names'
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
import { TeamsPerspective } from '@/components/TeamsPerspective'
import type { Action } from '@/components/ActionsMenu'
import type { Project, Team } from '@/types'
import { downloadExport } from '@/utils/download'

/** Download an export file, saying so if the server refused. */
async function exportFile(url: string, filenameFallback: string): Promise<void> {
  try {
    await downloadExport(url, filenameFallback)
  } catch {
    toast.error('Export failed')
  }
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
  // Deleting a project is permanent, so it is an admin's act (backend: require_admin).
  const isAdmin = useAuthStore((s) => s.isAdmin())
  const [view, setView] = useHomeView()
  const [showCreate, setShowCreate] = useState(false)
  const [editTarget, setEditTarget] = useState<Project | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Project | null>(null)
  const [snapshotsTarget, setSnapshotsTarget] = useState<Project | null>(null)
  const [showCreateTeam, setShowCreateTeam] = useState(false)
  const [editTeamTarget, setEditTeamTarget] = useState<Team | null>(null)
  const [deleteTeamTarget, setDeleteTeamTarget] = useState<Team | null>(null)

  // A project carries no team field — the assignment is only visible from the team's
  // side, as `project_ids`. Several teams can serve one project (ADR 0028), so this
  // inverts into a list per project, A–Z.
  const teamsByProject = useMemo(() => {
    const byProject = new Map<string, Team[]>()
    for (const team of [...(teams ?? [])].sort(compareByName)) {
      for (const projectId of team.project_ids ?? []) {
        byProject.set(projectId, [...(byProject.get(projectId) ?? []), team])
      }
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
          ...(isAdmin
            ? [{ label: 'Delete…', destructive: true, onSelect: () => setDeleteTarget(project) }]
            : []),
        ]
      : null

  const teamActions = (team: Team): readonly Action[] | null =>
    canEdit
      ? [
          { label: 'Edit', onSelect: () => setEditTeamTarget(team) },
          {
            label: 'Export',
            onSelect: () => void exportFile(`/api/v1/teams/${team.system_id}/export`, `${team.name}.json`),
          },
          { label: 'Delete…', destructive: true, onSelect: () => setDeleteTeamTarget(team) },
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
            teamsByProject={teamsByProject}
            pushStatusesOf={(projectId) => statusesFor(pushStatuses, projectId)}
            actionsFor={projectActions}
          />
        ) : (
          <TeamsPerspective
            teams={teams ?? []}
            projects={projects ?? []}
            teamsLoading={teamsLoading}
            pushStatusesOf={(projectId) => statusesFor(pushStatuses, projectId)}
            projectActionsFor={projectActions}
            teamActionsFor={teamActions}
          />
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
