/**
 * Every URL in the app, built and read in one place.
 *
 * Components never assemble a path by hand: they call `paths.*` to link and
 * `useRoute()` to read where they are. That keeps the URL scheme swappable — the
 * planned move to readable `payments--3f2a9c1e` segments only changes
 * `toSegment` / `fromSegment` below, and every bookmark made before it keeps
 * resolving because `fromSegment` will still accept a bare id.
 *
 * Ids are `system_id`s. They appear in the address bar only, never in page text.
 */

/** The team workspace views, in rail order. The id is also the URL segment. */
export const TEAM_VIEW_IDS = [
  'members',
  'working-days',
  'absences',
  'meetings',
  'capacity',
  'achievement',
  'projects',
] as const

export type TeamViewId = (typeof TEAM_VIEW_IDS)[number]

/** Each team view's name, as the rail, the breadcrumb and the tab title show it. */
export const TEAM_VIEW_LABELS: Record<TeamViewId, string> = {
  members: 'Members',
  'working-days': 'Working days',
  absences: 'Absences',
  meetings: 'Meetings',
  capacity: 'Capacity',
  achievement: 'Achievement',
  projects: 'Projects',
}

export const isTeamViewId = (value: string | undefined): value is TeamViewId =>
  (TEAM_VIEW_IDS as readonly string[]).includes(value ?? '')

/**
 * The home page's two perspectives (plan-home-page.md). Projects is the default and
 * has no query string, so `/` stays the address everyone already has.
 */
export const HOME_VIEWS = ['projects', 'teams'] as const

export type HomeView = (typeof HOME_VIEWS)[number]

/** Anything but `teams` — a missing, empty or unknown `?view=` — reads as Projects. */
export const homeViewOf = (value: string | null | undefined): HomeView =>
  value === 'teams' ? 'teams' : 'projects'

/** An entity id as it is written into a URL segment. */
const toSegment = (id: string): string => encodeURIComponent(id)

/** The entity id a URL segment names. The router has already decoded it. */
export const fromSegment = (segment: string): string => segment

export const paths = {
  home: (view: HomeView = 'projects'): string => (view === 'teams' ? '/?view=teams' : '/'),
  project: (projectId: string): string => `/projects/${toSegment(projectId)}`,
  pi: (projectId: string, piId: string): string =>
    `/projects/${toSegment(projectId)}/pis/${toSegment(piId)}`,
  team: (teamId: string, view: TeamViewId = 'members'): string => `/teams/${toSegment(teamId)}/${view}`,
  calendars: (calendarId?: string): string =>
    calendarId ? `/calendars/${toSegment(calendarId)}` : '/calendars',
}

/** Route patterns, for `<Route path>` and `matchPath`. */
export const PATTERNS = {
  project: '/projects/:projectId',
  pi: '/projects/:projectId/pis/:piId',
  team: '/teams/:teamId',
  teamView: '/teams/:teamId/:view',
  calendars: '/calendars',
  calendar: '/calendars/:calendarId',
} as const
