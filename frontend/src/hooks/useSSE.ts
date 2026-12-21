import { useEffect, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { invalidateHolidays } from './useHolidays'
import { invalidateAllProjectData } from './useSnapshots'
import { toast } from '@/stores/toastStore'
import { useAuthStore } from '@/stores/authStore'
import { useLiveConnectionStore } from '@/stores/liveConnectionStore'

type SSEEvent = {
  type: string
  data?: Record<string, unknown>
}

/** Three missed server pings (one every 15 s) and the stream is taken for dead. */
export const WATCHDOG_MS = 45_000
/** A blip shorter than this is not worth an indicator — a server restart is about this long. */
export const GRACE_MS = 3_000
/** Waits between reconnects once the browser itself has given up. */
export const RETRY_MS = [1_000, 2_000, 5_000, 10_000, 30_000] as const

/**
 * Subscribe to one SSE channel, dispatching each event to *onEvent*, and keep the
 * subscription alive (UX backlog #7):
 *
 * - **A dead stream is noticed.** The server pings every 15 s. With nothing
 *   heard for {@link WATCHDOG_MS} — a laptop that slept, a proxy that dropped the
 *   connection without closing it — the stream is closed and reopened.
 * - **It always comes back.** The browser retries a dropped connection by itself,
 *   but gives up for good on an error response (a 502 while the server restarts).
 *   Then this retries, backing off to every 30 s, and at once when the browser
 *   says it is online again.
 * - **The user knows.** Down for longer than {@link GRACE_MS}, the stream is
 *   marked in `liveConnectionStore` and the header says "Reconnecting…".
 * - **Nothing missed stays missed.** Events sent while the stream was down are
 *   lost, so every reconnect calls *onResync* to refetch what the stream covers.
 */
function useEventStream(url: string | null, onEvent: (event: SSEEvent) => void, onResync: () => void) {
  const handlerRef = useRef(onEvent)
  handlerRef.current = onEvent
  const resyncRef = useRef(onResync)
  resyncRef.current = onResync

  useEffect(() => {
    if (!url) return
    const { setDown } = useLiveConnectionStore.getState()

    let es: EventSource | null = null
    let attempts = 0
    let opened = false
    let down = false
    let shown = false
    let watchdog: ReturnType<typeof setTimeout> | undefined
    let retry: ReturnType<typeof setTimeout> | undefined
    let grace: ReturnType<typeof setTimeout> | undefined

    const markDown = () => {
      if (down) return
      down = true
      grace = setTimeout(() => {
        shown = true
        setDown(url, true)
      }, GRACE_MS)
    }
    const markUp = () => {
      clearTimeout(grace)
      if (shown) toast.info('Live updates are back — the page is up to date')
      down = false
      shown = false
      setDown(url, false)
    }
    const reconnectLater = () => {
      clearTimeout(watchdog)
      clearTimeout(retry)
      es?.close()
      retry = setTimeout(connect, RETRY_MS[Math.min(attempts++, RETRY_MS.length - 1)])
    }
    const armWatchdog = () => {
      clearTimeout(watchdog)
      watchdog = setTimeout(() => {
        markDown()
        reconnectLater()
      }, WATCHDOG_MS)
    }

    function connect() {
      const source = new EventSource(url as string, { withCredentials: true })
      es = source
      source.onopen = () => {
        attempts = 0
        armWatchdog()
        markUp()
        if (opened) resyncRef.current()
        opened = true
      }
      source.onmessage = (e) => {
        armWatchdog()
        try {
          handlerRef.current(JSON.parse(e.data as string) as SSEEvent)
        } catch {
          // ignore malformed events
        }
      }
      source.addEventListener('ping', armWatchdog)
      source.onerror = () => {
        markDown()
        // CONNECTING: the browser is retrying by itself. CLOSED: it has given up.
        if (source.readyState === EventSource.CLOSED) reconnectLater()
      }
    }

    const onOnline = () => {
      if (!down) return
      attempts = 0
      clearTimeout(retry)
      es?.close()
      connect()
    }

    connect()
    window.addEventListener('online', onOnline)
    return () => {
      window.removeEventListener('online', onOnline)
      clearTimeout(watchdog)
      clearTimeout(retry)
      clearTimeout(grace)
      es?.close()
      setDown(url, false)
    }
  }, [url])
}

export function useSSE(projectId: string | null) {
  const qc = useQueryClient()
  useEventStream(
    projectId ? `/api/v1/projects/${projectId}/events` : null,
    (event) => handleSSEEvent(event, projectId as string, qc),
    () => {
      invalidateAllProjectData(qc, projectId as string)
      qc.invalidateQueries({ queryKey: ['editLock', projectId] })
      qc.invalidateQueries({ queryKey: ['piHolidays'] })
      qc.invalidateQueries({ queryKey: ['teamCapacityStatus'] })
    },
  )
}

/** Live team updates.
 *
 * Team data is its own aggregate on its own channel: it is edited without the
 * project lock and changes nothing a project can see until someone pushes
 * (teams.md §4). Readers watch it here the same way they watch a board.
 */
export function useTeamSSE(teamId: string | null) {
  const qc = useQueryClient()
  useEventStream(
    teamId ? `/api/v1/teams/${teamId}/events` : null,
    (event) => handleTeamSSEEvent(event, teamId as string, qc),
    () => {
      // Any team event refetches all of the team, so one stands in for the gap.
      handleTeamSSEEvent({ type: 'team:resync' }, teamId as string, qc)
      invalidateHolidays(qc)
    },
  )
}

/**
 * Live updates for the Calendars page (public-holidays.md §9.2).
 *
 * Calendars belong to no team, so their edits arrive on one app-wide channel.
 * Teams hear the same edits on their own channel, as `holidays:changed`.
 */
export function useHolidayCalendarsSSE(active: boolean) {
  const qc = useQueryClient()
  useEventStream(
    active ? '/api/v1/holiday-calendar-events' : null,
    (event) => {
      if (event.type === 'holidays:changed') invalidateHolidays(qc)
    },
    () => invalidateHolidays(qc),
  )
}

function handleTeamSSEEvent(
  event: SSEEvent,
  teamId: string,
  qc: ReturnType<typeof useQueryClient>,
) {
  // A calendar this team enables changed, or its switch or an exception did.
  // Holidays feed capacity, so the refresh reaches every figure built on them.
  if (event.type === 'holidays:changed') {
    invalidateHolidays(qc)
    return
  }
  // Every team event refetches the team's own data. The channel carries nothing
  // else, so naming each type would buy nothing the prefix does not already say.
  if (!event.type.startsWith('team:') && !event.type.startsWith('member:')) return
  qc.invalidateQueries({ queryKey: ['teams'] })
  qc.invalidateQueries({ queryKey: ['team', teamId] })
  // Members are cached per as-of date, so the prefix invalidates every date the
  // views are holding rather than only today's.
  qc.invalidateQueries({ queryKey: ['teamMembers', teamId] })
  qc.invalidateQueries({ queryKey: ['patternVersions', teamId] })
  // An open preview was computed against the versions and absences just changed.
  qc.invalidateQueries({ queryKey: ['patternPreview', teamId] })
  qc.invalidateQueries({ queryKey: ['teamProjects', teamId] })
  // An assignment's dated allocations, and any change to them being previewed.
  qc.invalidateQueries({ queryKey: ['allocationVersions', teamId] })
  qc.invalidateQueries({ queryKey: ['allocationPreview', teamId] })
  // Absences are cached per window, so the prefix reaches every span on screen.
  qc.invalidateQueries({ queryKey: ['absences', teamId] })
  // Meetings likewise: the matrix's window is whichever sprint is selected.
  qc.invalidateQueries({ queryKey: ['meetings', teamId] })
  // Capacity is computed on read from all of the above, so every team event
  // moves it — including one that changed no member at all, like a share.
  qc.invalidateQueries({ queryKey: ['teamCapacity', teamId] })
  // Achievement is computed from project items; the backend forwards project
  // writes that move it as team:achievement:changed (team-achievement.md §8.2).
  qc.invalidateQueries({ queryKey: ['team-achievement', teamId] })
}

/**
 * Project events that can move a figure of the PI forecast modal: a plan (items,
 * groups, features, sprints), an achieved figure (items, States, an import), the
 * PI's state or its saved plan. The modal's query is only mounted while it is
 * open, so invalidating it otherwise just marks it stale.
 */
const PI_FORECAST_EVENT = /^(pbi|group|feature|features|backlog|pi|sprint|state|import|snapshot):/

function handleSSEEvent(
  event: SSEEvent,
  projectId: string,
  qc: ReturnType<typeof useQueryClient>,
) {
  if (PI_FORECAST_EVENT.test(event.type)) {
    qc.invalidateQueries({ queryKey: ['pi-forecast'] })
  }
  switch (event.type) {
    // ── Features ──────────────────────────────────────────────────────────
    case 'feature:created':
    case 'feature:updated':
      qc.invalidateQueries({ queryKey: ['features', projectId] })
      qc.invalidateQueries({ queryKey: ['groups'] })
      qc.invalidateQueries({ queryKey: ['swimlines'] })
      qc.invalidateQueries({ queryKey: ['pis'] })
      break

    case 'feature:deleted':
    case 'feature:moved':
    case 'features:cleared':
      qc.invalidateQueries({ queryKey: ['features', projectId] })
      qc.invalidateQueries({ queryKey: ['pbis', projectId] })
      qc.invalidateQueries({ queryKey: ['groups'] })
      qc.invalidateQueries({ queryKey: ['swimlines'] })
      qc.invalidateQueries({ queryKey: ['pis'] })
      break

    case 'backlog:cleared':
      qc.invalidateQueries({ queryKey: ['features', projectId] })
      qc.invalidateQueries({ queryKey: ['pbis', projectId] })
      break

    // ── PBIs ──────────────────────────────────────────────────────────────
    case 'pbi:created':
    case 'pbi:updated':
    case 'pbi:deleted':
      qc.invalidateQueries({ queryKey: ['pbis', projectId] })
      qc.invalidateQueries({ queryKey: ['features', projectId] })
      break

    // ── Groups ────────────────────────────────────────────────────────────
    case 'group:created':
    case 'group:updated':
    case 'group:deleted':
    case 'group:moved':
      qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'groups' })
      qc.invalidateQueries({ queryKey: ['pbis', projectId] })
      qc.invalidateQueries({ queryKey: ['sprints'] })
      qc.invalidateQueries({ queryKey: ['swimlines'] })
      qc.invalidateQueries({ queryKey: ['pis'] })
      break

    // ── PIs ───────────────────────────────────────────────────────────────
    case 'pi:created':
    case 'pi:updated':
    case 'pi:state_changed':
    case 'pi:deleted':
      qc.invalidateQueries({ queryKey: ['pis', projectId] })
      // The projects list names each project's current PI.
      qc.invalidateQueries({ queryKey: ['projects'], exact: true })
      break

    // A save takes a snapshot, and a re-save deletes the one it replaces.
    case 'pi:plan_saved':
      qc.invalidateQueries({ queryKey: ['snapshots', projectId] })
      break

    // ── Swimlines ─────────────────────────────────────────────────────────
    case 'swimline:created':
    case 'swimline:updated':
    case 'swimline:deleted':
    case 'swimline:reordered':
      qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'swimlines' })
      break

    // ── Sprints ───────────────────────────────────────────────────────────
    case 'sprint:capacity_changed':
      qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'sprints' })
      // A sprint's dates decide which holidays its chip names.
      qc.invalidateQueries({ queryKey: ['piHolidays'] })
      qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'swimlines' })
      qc.invalidateQueries({ queryKey: ['pis'] })
      break

    // A sprint was added at the end of a PI, or its last one removed — whose
    // groups are now unscheduled (plan-sprint-cadence.md, D3).
    case 'pi:sprints_changed':
      qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'sprints' })
      qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'groups' })
      qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'swimlines' })
      qc.invalidateQueries({ queryKey: ['piHolidays'] })
      qc.invalidateQueries({ queryKey: ['pis'] })
      break

    // A team push wrote Available on this project (teams.md §6.7). It moves the
    // same numbers a hand-typed capacity does, plus the staleness the badges
    // read — which has just gone to zero for everyone watching, not only for the
    // person who pushed.
    case 'sprint:available:pushed':
      qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'sprints' })
      qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'swimlines' })
      qc.invalidateQueries({ queryKey: ['pis'] })
      qc.invalidateQueries({ queryKey: ['teamCapacityStatus'] })
      break

    // A team joined or left the project, or its area paths or the default team
    // changed (ADR 0027): items have new owners, and each sprint's per-team
    // lines and loads follow them.
    case 'ownership:updated':
      qc.invalidateQueries({ queryKey: ['projectTeams', projectId] })
      qc.invalidateQueries({ queryKey: ['features', projectId] })
      qc.invalidateQueries({ queryKey: ['pbis', projectId] })
      qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'sprints' })
      qc.invalidateQueries({ queryKey: ['pis'] })
      qc.invalidateQueries({ queryKey: ['teamCapacityStatus'] })
      qc.invalidateQueries({ queryKey: ['pi-forecast'] })
      break

    // ── Projects ──────────────────────────────────────────────────────────
    case 'project:updated':
    case 'project:deleted':
      qc.invalidateQueries({ queryKey: ['projects'] })
      break

    case 'project:restored':
      invalidateAllProjectData(qc, projectId)
      toast.info('Project restored from a snapshot')
      break

    // An import is one transaction and arrives as one event, so everything it
    // could have touched is refetched rather than reasoned about per item.
    case 'import:completed': {
      invalidateAllProjectData(qc, projectId)
      const actor = typeof event.data?.actor === 'string' ? event.data.actor : ''
      // The importer's own client already refetched on the mutation succeeding;
      // telling them what they just did would be noise.
      if (actor !== '' && actor !== useAuthStore.getState().user?.username) {
        toast.info(`${actor} imported a CSV — the board has been refreshed`)
      }
      break
    }

    // ── States ────────────────────────────────────────────────────────────
    case 'state:created':
    case 'state:deleted':
    case 'state:reordered':
      qc.invalidateQueries({ queryKey: ['states', projectId] })
      break

    case 'state:updated':
      qc.invalidateQueries({ queryKey: ['states', projectId] })
      // A rename changes the value items display, without changing the items themselves.
      qc.invalidateQueries({ queryKey: ['features', projectId] })
      qc.invalidateQueries({ queryKey: ['pbis', projectId] })
      break

    // ── Edit lock ─────────────────────────────────────────────────────────
    case 'edit-lock:acquired':
    case 'edit-lock:released':
      qc.invalidateQueries({ queryKey: ['editLock', projectId] })
      break

    default:
      break
  }
}
