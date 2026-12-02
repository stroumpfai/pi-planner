import { useEffect } from 'react'
import { useLocation } from 'react-router'
import { useHolidayCalendars } from '@/hooks/useHolidays'
import { usePIs } from '@/hooks/usePIs'
import { useProject } from '@/hooks/useProjects'
import { useRoute } from '@/hooks/useRoute'
import { useTeamRead } from '@/hooks/useTeams'
import { homeViewOf, paths, TEAM_VIEW_LABELS } from '@/routes/paths'

export const APP_NAME = 'PI Planner'

/** One level of where the user is. `to` is absent on the page itself. */
export interface Crumb {
  readonly label: string
  readonly to?: string
}

/** Drops the levels whose names haven't loaded yet, and links all but the last. */
function linkAllButLast(levels: ReadonlyArray<{ label: string | undefined; to: string }>): Crumb[] {
  const known = levels.filter((l): l is { label: string; to: string } => Boolean(l.label))
  return known.map((l, i) => (i === known.length - 1 ? { label: l.label } : l))
}

/**
 * Where the user is, as the header breadcrumb and the tab title both say it
 * (UX backlog #10). One list, so the two never disagree.
 *
 * - The breadcrumb runs from the outside in: Payments › PI 26.1.
 * - The title runs the other way, so a narrow tab still shows the part that tells
 *   tabs apart: "PI 26.1 · Payments · PI Planner".
 * - A name that hasn't loaded is left out rather than shown as an id (ids are
 *   `system_id`s, never page text).
 */
export function usePageLabels(): { crumbs: Crumb[]; title: string } {
  const { projectId, piId, teamId, teamView, calendarsOpen, calendarId } = useRoute()
  const { pathname, search } = useLocation()
  const { data: project } = useProject(projectId ?? '')
  const { data: pis } = usePIs(projectId ?? '')
  const { data: team } = useTeamRead(teamId ?? '')
  const { data: calendars } = useHolidayCalendars(calendarId !== null)

  let crumbs: Crumb[] = []
  let home: string | null = null
  if (projectId) {
    const piName = piId ? pis?.find((p) => p.system_id === piId)?.name : 'Backlog'
    crumbs = linkAllButLast([
      { label: project?.name, to: paths.project(projectId) },
      { label: piName, to: piId ? paths.pi(projectId, piId) : paths.project(projectId) },
    ])
  } else if (teamId) {
    const view = teamView ?? 'members'
    crumbs = linkAllButLast([
      { label: 'Teams', to: paths.home('teams') },
      { label: team?.team.name, to: paths.team(teamId) },
      { label: TEAM_VIEW_LABELS[view], to: paths.team(teamId, view) },
    ])
  } else if (calendarsOpen) {
    crumbs = linkAllButLast([
      { label: 'Holiday calendars', to: paths.calendars() },
      { label: calendarId ? calendars?.find((c) => c.system_id === calendarId)?.name : undefined, to: paths.calendars(calendarId ?? undefined) },
    ])
  } else if (pathname === '/') {
    home = homeViewOf(new URLSearchParams(search).get('view')) === 'teams' ? 'Teams' : 'Projects'
  }

  const parts = home ? [home] : crumbs.map((c) => c.label).reverse()
  return { crumbs, title: [...parts, APP_NAME].join(' · ') }
}

/** Keeps the tab's title on the page it shows. */
export function useDocumentTitle(title: string): void {
  useEffect(() => {
    document.title = title
  }, [title])
}
