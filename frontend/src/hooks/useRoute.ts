import { matchPath, useLocation } from 'react-router'
import { fromSegment, isTeamViewId, PATTERNS, type TeamViewId } from '@/routes/paths'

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
