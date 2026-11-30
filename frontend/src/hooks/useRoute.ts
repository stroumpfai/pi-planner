import { matchPath, useLocation, useNavigate, useSearchParams } from 'react-router'
import { fromSegment, homeViewOf, isTeamViewId, paths, PATTERNS, type HomeView, type TeamViewId } from '@/routes/paths'

export interface RouteState {
  readonly projectId: string | null
  readonly piId: string | null
  readonly teamId: string | null
  /** Null on a team URL whose view segment is missing or unknown. */
  readonly teamView: TeamViewId | null
  readonly calendarsOpen: boolean
  readonly calendarId: string | null
}

const param = (value: string | undefined): string | null => (value ? fromSegment(value) : null)

/**
 * Where the app is, read from the URL — the only record of it. A project and a
 * team are mutually exclusive, the same way a PI belongs to exactly one project,
 * so at most one of `projectId` / `teamId` / `calendarsOpen` is set.
 *
 * Works anywhere under the router, not just inside the matching `<Route>`, which
 * is what the header and the SSE subscriptions need.
 */
export function useRoute(): RouteState {
  const { pathname } = useLocation()
  const pi = matchPath(PATTERNS.pi, pathname)
  const project = pi ?? matchPath(PATTERNS.project, pathname)
  const teamView = matchPath(PATTERNS.teamView, pathname)
  const team = teamView ?? matchPath(PATTERNS.team, pathname)
  const calendar = matchPath(PATTERNS.calendar, pathname)
  const calendars = calendar ?? matchPath(PATTERNS.calendars, pathname)
  const view = teamView?.params.view

  return {
    projectId: param(project?.params.projectId),
    piId: param(pi?.params.piId),
    teamId: param(team?.params.teamId),
    teamView: isTeamViewId(view) ? view : null,
    calendarsOpen: calendars !== null,
    calendarId: param(calendar?.params.calendarId),
  }
}

/**
 * The home page's perspective, read from `?view=` and switched by replacing the
 * entry — Back leaves the home page rather than flipping between its two views.
 */
export function useHomeView(): readonly [HomeView, (view: HomeView) => void] {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const view = homeViewOf(params.get('view'))
  const setView = (next: HomeView) => {
    if (next !== view) void navigate(paths.home(next), { replace: true })
  }
  return [view, setView] as const
}
