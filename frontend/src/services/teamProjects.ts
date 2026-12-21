import { api, errorDetail, type ApiErrorDetail } from './api'
import type {
  AllocationChange,
  AllocationChangePreview,
  AllocationVersion,
  AllocationVersionCreate,
  AllocationVersionUpdate,
  AssignmentPeriod,
  EndAndContinue,
  OwnershipChange,
  OwnershipPreview,
  TeamAssignment,
  TeamAssignmentCreate,
  TeamAssignmentUpdate,
  TeamCapacity,
} from '@/types'

/**
 * Which projects a team serves, and the capacity it has for them (teams.md §6, §7.6).
 *
 * As with members, each assignment carries its own `etag` in the body: the
 * Projects tab reads them as a list, and a header can only describe one row (§4.2).
 */

const projectsUrl = (teamId: string) => `/teams/${teamId}/projects`

interface StaleDetail extends ApiErrorDetail {
  error: 'STALE'
  current: TeamAssignment
}

export type AssignmentErrorCode =
  | 'TEAM_ALREADY_ASSIGNED'
  | 'TOO_MANY_TEAMS'
  | 'AREA_PATH_TAKEN'
  | 'PROJECT_LIMIT_REACHED'
  | 'SPRINT_DATES_MISALIGNED'
  | 'REMAINING_TAKEN'
  | 'STALE'
  | 'IF_MATCH_REQUIRED'
  | 'ALLOCATION_OUTSIDE_PERIOD'
  | 'ALLOCATION_VERSION_LIMIT_REACHED'
  | 'ALLOCATION_VERSION_DATE_TAKEN'
  | 'PERIOD_ENDS_BEFORE_START'
  | 'EARLIEST_VERSION_NOT_DELETABLE'

export function assignmentErrorCode(err: unknown): AssignmentErrorCode | null {
  const detail = errorDetail(err)
  switch (detail?.error) {
    case 'TEAM_ALREADY_ASSIGNED':
    case 'TOO_MANY_TEAMS':
    case 'AREA_PATH_TAKEN':
    case 'PROJECT_LIMIT_REACHED':
    case 'SPRINT_DATES_MISALIGNED':
    case 'REMAINING_TAKEN':
    case 'STALE':
    case 'IF_MATCH_REQUIRED':
    case 'ALLOCATION_OUTSIDE_PERIOD':
    case 'ALLOCATION_VERSION_LIMIT_REACHED':
    case 'ALLOCATION_VERSION_DATE_TAKEN':
    case 'PERIOD_ENDS_BEFORE_START':
    case 'EARLIEST_VERSION_NOT_DELETABLE':
      return detail.error
    default:
      return null
  }
}

/** One sprint that does not line up, as the 409 describes it (§6.8). */
export interface SprintConflict {
  readonly sprint_number: number
  readonly project_name: string
  readonly pi_name: string
  readonly start_date: string
  readonly end_date: string
  readonly other_project_id: string
  readonly other_project_name: string
  readonly other_pi_name: string
  /** The other project's sprint this one overlaps: sprints pair by date, not number (ADR 0025). */
  readonly other_sprint_number: number
  readonly other_start_date: string
  readonly other_end_date: string
}

interface MisalignedDetail extends ApiErrorDetail {
  error: 'SPRINT_DATES_MISALIGNED'
  conflicts: SprintConflict[]
}

/**
 * The sprints behind a `SPRINT_DATES_MISALIGNED` 409.
 *
 * Worth surfacing rather than collapsing into "try again": alignment is a
 * standing fact about the two calendars, so retrying changes nothing and the
 * only way forward is to move the dates this list names.
 */
export function sprintConflicts(err: unknown): SprintConflict[] {
  const detail = errorDetail<MisalignedDetail>(err)
  return detail?.error === 'SPRINT_DATES_MISALIGNED' ? (detail.conflicts ?? []) : []
}

export function staleAssignment(err: unknown): TeamAssignment | null {
  const detail = errorDetail<StaleDetail>(err)
  return detail?.error === 'STALE' ? detail.current : null
}

const ifMatch = (etag: string) => ({ headers: { 'If-Match': etag } })
const allocationsUrl = (teamId: string, projectId: string) =>
  `${projectsUrl(teamId)}/${projectId}/allocations`

export const teamProjectsApi = {
  /**
   * Each assignment with the allocation in force on *asOf* (today when omitted),
   * clamped into its period — an ended project shows its last allocation (ADR 0020).
   */
  list: (teamId: string, asOf?: string) =>
    api
      .get<TeamAssignment[]>(projectsUrl(teamId), { params: asOf ? { as_of: asOf } : {} })
      .then((r) => r.data),

  assign: (teamId: string, body: TeamAssignmentCreate) =>
    api.post<TeamAssignment>(projectsUrl(teamId), body).then((r) => r.data),

  update: (teamId: string, projectId: string, body: TeamAssignmentUpdate, etag: string) =>
    api
      .patch<TeamAssignment>(`${projectsUrl(teamId)}/${projectId}`, body, ifMatch(etag))
      .then((r) => r.data),

  /** The dates the team serves the project between. A new end drops versions after it. */
  changePeriod: (teamId: string, projectId: string, body: AssignmentPeriod, etag: string) =>
    api
      .put<TeamAssignment>(`${projectsUrl(teamId)}/${projectId}/period`, body, ifMatch(etag))
      .then((r) => r.data),

  /** End this project and start the next the day after: both assignments, in one write. */
  endAndContinue: (teamId: string, projectId: string, body: EndAndContinue, etag: string) =>
    api
      .post<TeamAssignment[]>(`${projectsUrl(teamId)}/${projectId}/end-and-continue`, body, ifMatch(etag))
      .then((r) => r.data),

  allocations: (teamId: string, projectId: string) =>
    api.get<AllocationVersion[]>(allocationsUrl(teamId, projectId)).then((r) => r.data),

  /** A new version; onto a date already taken, it replaces that version and needs its ETag. */
  addAllocation: (teamId: string, projectId: string, body: AllocationVersionCreate, etag?: string) =>
    api
      .post<AllocationVersion>(allocationsUrl(teamId, projectId), body, etag ? ifMatch(etag) : undefined)
      .then((r) => r.data),

  updateAllocation: (
    teamId: string,
    projectId: string,
    versionId: string,
    body: AllocationVersionUpdate,
    etag: string,
  ) =>
    api
      .patch<AllocationVersion>(`${allocationsUrl(teamId, projectId)}/${versionId}`, body, ifMatch(etag))
      .then((r) => r.data),

  /** Its days go back to the version before it. The earliest is refused. */
  deleteAllocation: (teamId: string, projectId: string, versionId: string, etag: string) =>
    api.delete(`${allocationsUrl(teamId, projectId)}/${versionId}`, ifMatch(etag)),

  /** What a change would do to every served project's sprints. Writes nothing. */
  previewChange: (teamId: string, projectId: string, change: AllocationChange) =>
    api
      .post<AllocationChangePreview>(`${allocationsUrl(teamId, projectId)}/preview`, change)
      .then((r) => r.data),

  /**
   * Which items would change owner if the team's area paths or default flag
   * changed, or the team left the project (ADR 0027). Writes nothing.
   */
  previewOwnership: (teamId: string, projectId: string, change: OwnershipChange) =>
    api
      .post<OwnershipPreview>(`${projectsUrl(teamId)}/${projectId}/ownership/preview`, change)
      .then((r) => r.data),

  /** Remove the assignment and its whole history. Writes nothing to the project (§6.1). */
  unassign: (teamId: string, projectId: string, etag: string) =>
    api.delete(`${projectsUrl(teamId)}/${projectId}`, ifMatch(etag)),

  capacity: (teamId: string, from?: string, to?: string) =>
    api
      .get<TeamCapacity>(`/teams/${teamId}/capacity`, {
        params: { ...(from ? { from } : {}), ...(to ? { to } : {}) },
      })
      .then((r) => r.data),
}
