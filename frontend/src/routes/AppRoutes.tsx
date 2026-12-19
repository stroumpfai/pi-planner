import { useEffect } from 'react'
import { termOf } from '@/utils/incrementTerm'
import { Navigate, Route, Routes, useNavigate } from 'react-router'
import { PIListPanel } from '@/components/PIListPanel'
import { usePIs } from '@/hooks/usePIs'
import { useProject } from '@/hooks/useProjects'
import { useRoute } from '@/hooks/useRoute'
import { useTeamRead } from '@/hooks/useTeams'
import { BacklogPage } from '@/pages/BacklogPage'
import { CalendarsPage } from '@/pages/CalendarsPage'
import { isNotFoundError, NotFoundPage } from '@/pages/NotFoundPage'
import { PIBoardPage } from '@/pages/PIBoardPage'
import { ProjectListPage } from '@/pages/ProjectListPage'
import { TeamPage } from '@/pages/TeamPage'
import { useSettingsStore } from '@/stores/settingsStore'
import { toast } from '@/stores/toastStore'
import { paths, PATTERNS } from './paths'

/** The page area under the header, chosen by the URL. */
export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<ProjectListPage />} />
      <Route path={PATTERNS.project} element={<ProjectWorkspace />} />
      <Route path={PATTERNS.pi} element={<ProjectWorkspace />} />
      <Route path={PATTERNS.team} element={<TeamWorkspace />} />
      <Route path={PATTERNS.teamView} element={<TeamWorkspace />} />
      <Route path={PATTERNS.calendars} element={<CalendarsPage />} />
      <Route path={PATTERNS.calendar} element={<CalendarsPage />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  )
}

/**
 * A project: its PI list beside either the backlog or one PI's board.
 *
 * A PI the project does not list — deleted by another user while open, or the
 * target of an old bookmark — falls back to the backlog rather than an empty
 * board. A PI the viewer deletes themselves is left before the list refetches
 * (PIListPanel), so this only speaks up when the PI vanished from under them.
 */
function ProjectWorkspace() {
  const { projectId: routeProjectId, piId } = useRoute()
  const projectId = routeProjectId ?? ''
  const navigate = useNavigate()
  const focusMode = useSettingsStore((s) => s.focusMode)
  const { data: project, error: projectError } = useProject(projectId)
  const { data: pis } = usePIs(projectId)

  const piMissing = piId !== null && pis !== undefined && !pis.some((p) => p.system_id === piId)
  useEffect(() => {
    if (!piMissing) return
    toast.info(`That ${termOf(project).one} no longer exists — showing the backlog`)
    navigate(paths.project(projectId), { replace: true })
  }, [piMissing, projectId, navigate, project])

  if (isNotFoundError(projectError)) return <NotFoundPage what="project" />

  return (
    <>
      {!(piId && focusMode) && <PIListPanel projectId={projectId} activePIId={piId} />}
      <div className="flex-1 overflow-hidden">
        {piId && !piMissing ? (
          <PIBoardPage projectId={projectId} piId={piId} />
        ) : (
          <div className="h-full">
            <BacklogPage projectId={projectId} />
          </div>
        )}
      </div>
    </>
  )
}

/** A team on one of its views. A bare or unknown view opens Members. */
function TeamWorkspace() {
  const { teamId: routeTeamId, teamView } = useRoute()
  const teamId = routeTeamId ?? ''
  const { error } = useTeamRead(teamId)

  if (!teamView) return <Navigate to={paths.team(teamId)} replace />
  if (isNotFoundError(error)) return <NotFoundPage what="team" />
  return <TeamPage teamId={teamId} view={teamView} />
}
