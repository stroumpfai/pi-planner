// Re-export generated types from OpenAPI spec as clean domain aliases
export type { components } from './api.generated'
import type { components } from './api.generated'

export type Project = components['schemas']['ProjectResponse']
export type ProjectCreate = components['schemas']['ProjectCreate']
export type ProjectUpdate = components['schemas']['ProjectUpdate']
/** The PI whose dates cover today, as the home page's project cards show it. */
export type CurrentPI = components['schemas']['CurrentPI']

export type Team = components['schemas']['TeamResponse']
/** A palette key; `utils/teamColors.ts` owns how each one looks. */
export type TeamColor = Team['color']
export type MemberLoad = components['schemas']['MemberLoad']
export type MemberShare = components['schemas']['MemberShare']
export type TeamCreate = components['schemas']['TeamCreate']
export type TeamUpdate = components['schemas']['TeamUpdate']

export type TeamMember = components['schemas']['MemberResponse']
export type TeamMemberCreate = components['schemas']['MemberCreate']
export type TeamMemberUpdate = components['schemas']['MemberUpdate']
/** One dated version of a member's contract. Intervals are derived, so there is
 *  no end date here — a version holds until the next one's `effective_from`. */
export type PatternVersion = components['schemas']['PatternVersionResponse']
export type PatternVersionCreate = components['schemas']['PatternVersionCreate']
export type PatternVersionUpdate = components['schemas']['PatternVersionUpdate']
export type PatternChange =
  | components['schemas']['PatternChangeAdd']
  | components['schemas']['PatternChangeRedate']
  | components['schemas']['PatternChangeDelete']
export type PatternChangePreview = components['schemas']['PatternChangePreview']
export type PatternPreviewSprint = components['schemas']['PatternPreviewSprint']
/** The first version, written with the member in one transaction (§3.3). */
export type FirstPatternVersion = components['schemas']['FirstPatternVersion']

export type TeamAssignment = components['schemas']['TeamProjectResponse']
export type TeamAssignmentCreate = components['schemas']['TeamProjectCreate']
export type TeamAssignmentUpdate = components['schemas']['TeamProjectUpdate']
/** A team serving a project, as the project's own pages name it (ADR 0027). */
export type ProjectTeam = components['schemas']['ProjectTeam']
/** The project after a snapshot restore, with what the restore could not keep. */
export type ProjectRestore = components['schemas']['ProjectRestoreResponse']
/** A change to who owns what: area paths, the default team, or an unassignment. */
export type OwnershipChange = components['schemas']['OwnershipChange']
export type OwnershipPreview = components['schemas']['OwnershipPreview']
/** One dated version of an assignment's allocation (ADR 0020). */
export type AllocationVersion = components['schemas']['AllocationVersionResponse']
export type AllocationVersionCreate = components['schemas']['AllocationVersionCreate']
export type AllocationVersionUpdate = components['schemas']['AllocationVersionUpdate']
/** The dates a team serves a project between; `null` leaves that end open. */
export type AssignmentPeriod = components['schemas']['AssignmentPeriod']
/** End one project and start the next the day after, in one write. */
export type EndAndContinue = components['schemas']['EndAndContinue']
export type AllocationChange =
  | components['schemas']['AllocationChangeAdd']
  | components['schemas']['AllocationChangeEdit']
  | components['schemas']['AllocationChangeDelete']
  | components['schemas']['AllocationChangePeriod']
  | components['schemas']['AllocationChangeContinue']
export type AllocationChangePreview = components['schemas']['AllocationChangePreview']
export type AllocationPreviewSprint = components['schemas']['AllocationPreviewSprint']
/** "From 01.03.2027 Dario is at 120%" — an overload that a dated change brings. */
export type UpcomingOverload = components['schemas']['UpcomingOverload']
export type TeamCapacity = components['schemas']['TeamCapacityResponse']
export type CapacitySprint = components['schemas']['CapacitySprint']
/** One member's capacity in one sprint, as the §5.4 steps produced it. */
export type CapacityBreakdown = components['schemas']['CapacityBreakdown']
export type MemberCapacityRow = components['schemas']['MemberCapacityRow']
export type ProjectCapacityRow = components['schemas']['ProjectCapacityRow']
export type ShareShown = components['schemas']['ShareShown']

/** What the Achievement view reads: the Capacity view's columns, the other half of the question. */
export type TeamAchievement = components['schemas']['TeamAchievementResponse']
/** One served project's Committed / Achieved / PD given / Velocity, in its own unit. */
export type ProjectAchievementRow = components['schemas']['ProjectAchievementRow']
/** A story or bug behind an Achieved cell. */
/** A project's measured pts/PD over its last closed sprints — a suggestion for the assignment editor (§6.3). */
export type ProjectVelocity = components['schemas']['ProjectVelocityResponse']
export type PIForecast = components['schemas']['PIForecastResponse']
export type PIForecastTeam = components['schemas']['PIForecastTeam']
export type PIForecastTeamSprint = components['schemas']['PIForecastTeamSprint']
export type PIForecastSprint = components['schemas']['PIForecastSprint']
export type PIForecastAchieved = components['schemas']['PIForecastAchieved']
export type PIPlanBaseline = components['schemas']['PIPlanBaselineResponse']

/** What a push into one project would write, per sprint (§6.7). */
export type PushPreview = components['schemas']['PushPreview']

/** One shipped "# " version of docs/RELEASE-NOTES.md, its "###" groups and nested bullets. */
export type ReleaseNoteEntry = components['schemas']['ReleaseNoteEntry']
export type ReleaseNoteGroup = components['schemas']['ReleaseNoteGroup']
export type ReleaseNoteItem = components['schemas']['ReleaseNoteItem']
export type ReleaseNotes = components['schemas']['ReleaseNotesResponse']
/** One line of the review table: current · proposed · Δ · the PD behind it. */
export type PushSprintRow = components['schemas']['PushSprintRow']
/** One row of the per-project result list. Partial success is the normal outcome. */
export type ProjectPushResult = components['schemas']['ProjectPushResult']
export type TeamPushResponse = components['schemas']['TeamPushResponse']
/** Whether one project's sprints still agree with its team (§6.6). */
export type ProjectPushStatus = components['schemas']['ProjectPushStatus']

/** One absence rule, with its occurrences expanded inside the window that was read. */
export type Absence = components['schemas']['AbsenceResponse']
export type AbsenceCreate = components['schemas']['AbsenceCreate']
export type AbsenceUpdate = components['schemas']['AbsenceUpdate']
/** One day an absence touches, and which halves of it. */
export type AbsenceOccurrence = components['schemas']['AbsenceOccurrence']
/** The three schedule shapes absences and meetings share (§3.4). */
export type ScheduleKind = NonNullable<AbsenceCreate['kind']>

/** One meeting: a schedule rule, where it starts, how long it runs, and who is in
 *  it. A recurring meeting is one row, never one per occurrence (§3.5). */
export type Meeting = components['schemas']['MeetingResponse']
export type MeetingCreate = components['schemas']['MeetingCreate']
export type MeetingUpdate = components['schemas']['MeetingUpdate']
/** The shared shapes plus `sprint` — a named working day of every sprint, which
 *  only a meeting has a use for (ADR 0013). */
export type MeetingKind = NonNullable<MeetingCreate['kind']>
/** Which edge of a sprint a `sprint` meeting sits on. */
export type SprintEdge = NonNullable<MeetingCreate['sprint_day']>
/** The sprint days a weekly or interval meeting gives way to. */
export type SkipSprintDays = NonNullable<MeetingCreate['skip_sprint_days']>

/** A shared holiday calendar: app-wide, enabled per team (public-holidays.md §3). */
export type HolidayCalendarSummary = components['schemas']['HolidayCalendarSummary']
export type HolidayCalendarDetail = components['schemas']['HolidayCalendarDetail']
export type HolidayCalendarCreate = components['schemas']['HolidayCalendarCreate']
export type HolidayCalendarUpdate = components['schemas']['HolidayCalendarUpdate']
/** One holiday: a dated range with a starting and an ending half. Never recurring. */
export type HolidayEntry = components['schemas']['HolidayEntryResponse']
export type HolidayEntryFields = components['schemas']['HolidayEntryFields']
export type HolidayEntryUpdate = components['schemas']['HolidayEntryUpdate']
export type CopyYearPreview = components['schemas']['CopyYearPreview']
export type CopyYearProposal = components['schemas']['CopyYearProposal']
export type EntriesCreatedResult = components['schemas']['EntriesCreatedResult']
export type IcsImportResult = components['schemas']['IcsImportResult']
export type IcsSkipped = components['schemas']['IcsSkipped']
export type AbsenceIcsImportResult = components['schemas']['AbsenceIcsImportResult']
export type AbsenceImportCandidate = components['schemas']['AbsenceImportCandidate']
/**
 * A ticked row of an `.ics` import. It travels as JSON inside a multipart form
 * field, so the OpenAPI document has no schema for it — this mirrors the
 * backend's `AbsenceImportSelection`.
 */
export interface AbsenceImportSelection {
  source_uid: string
  member_id: string
}
/** What a team sees of its enabled calendars in a window, exceptions included. */
export type TeamHolidays = components['schemas']['TeamHolidaysResponse']
export type TeamHolidayEntry = components['schemas']['TeamHolidayEntry']
export type HolidayCleanupGroup = components['schemas']['CleanupGroup']
export type HolidayCleanup = components['schemas']['CleanupResponse']
/** Per sprint of a PI, the holidays that cost the serving team working time. */
export type PIHolidays = components['schemas']['ProjectHolidaysResponse']
export type SprintHoliday = components['schemas']['SprintHoliday']
export type TeamImportResponse = components['schemas']['TeamImportResponse']
export type TeamRef = components['schemas']['TeamRef']

export type PI = components['schemas']['PIResponse'] & { total_effort: number; total_available: number }
export type PICreate = components['schemas']['PICreate']
export type PIUpdate = components['schemas']['PIUpdate']
export type PIIterationPaths = components['schemas']['PIIterationPaths']
export type PIIterationPathsResponse = components['schemas']['PIIterationPathsResponse']
export type PIState = 'draft' | 'in_progress' | 'closed'

export type PIEvent = components['schemas']['PIEventResponse']
export type PIEventCreate = components['schemas']['PIEventCreate']
export type PIEventUpdate = components['schemas']['PIEventUpdate']
export type PIEventColor = PIEvent['color']

export type Swimline = components['schemas']['SwimlineResponse'] & { effort: number; available: number }
export type SwimlineCreate = components['schemas']['SwimlineCreate']
export type SwimlineUpdate = components['schemas']['SwimlineUpdate']

export type Sprint = components['schemas']['SprintResponse'] & { effort: number }
export type SprintUpdate = components['schemas']['SprintUpdate']
/** What one serving team gives a sprint, and the load it owns there (ADR 0028). */
export type SprintTeamAvailable = components['schemas']['SprintTeamAvailableResponse']
export type SprintRemovalPreview = components['schemas']['SprintRemovalPreview']
export type SprintRemovalResult = components['schemas']['SprintRemovalResult']

export type Feature = components['schemas']['FeatureResponse']
/** A feature after a write that may move it to another PI, with the groups that lost their sprint. */
export type FeatureMove = components['schemas']['FeatureMoveResponse']
export type UnscheduledGroup = components['schemas']['UnscheduledGroup']
export type FeatureCreate = components['schemas']['FeatureCreate']
export type FeatureUpdate = components['schemas']['FeatureUpdate']
export type FeatureSplitRequest = components['schemas']['FeatureSplitRequest']
export type FeatureStory = components['schemas']['FeatureStory']
export type CarryStory = components['schemas']['CarryStory']
export type FeatureCarryPlan = components['schemas']['FeatureCarryPlan']
export type FeatureCarryRequest = components['schemas']['FeatureCarryRequest']
export type DeletedFeature = components['schemas']['DeletedFeature']
export type FeatureDeletionPreview = components['schemas']['FeatureDeletionPreview']

export type PBI = components['schemas']['PBIResponse']
export type PBICreate = components['schemas']['PBICreate']
export type PBIUpdate = components['schemas']['PBIUpdate']

export type Group = components['schemas']['GroupResponse'] & {
  is_implicit: boolean
  story_system_id: string | null
}
export type GroupCreate = components['schemas']['GroupCreate'] & { pbi_ids?: string[] }
export type GroupUpdate = components['schemas']['GroupUpdate']

export interface PlaceStoryRequest {
  sprint_index: number
}

export interface PlaceStoryResponse {
  story: PBI
  group: Group
}

export type EditLock = components['schemas']['EditLockResponse']

export type User = components['schemas']['UserResponse']
export type UserCreate = components['schemas']['UserCreate']
export type UserCreated = components['schemas']['UserCreated']
export type UserUpdate = components['schemas']['UserUpdate']
export type PasswordIssued = components['schemas']['PasswordIssued']
export type ChangePassword = components['schemas']['ChangePassword']
export type LoginRequest = components['schemas']['LoginRequest']
export type TokenResponse = components['schemas']['TokenResponse']

export type CsvRow = components['schemas']['CsvRow']
export type CsvImportRequest = components['schemas']['CsvImportRequest']
export type CsvImportResult = components['schemas']['CsvImportResult']
export type CsvOwnership = components['schemas']['CsvOwnership']
export type PlannedChange = components['schemas']['PlannedChange']
export type NeedsParentRow = components['schemas']['NeedsParentRow']
export type NeedsParentReason = NeedsParentRow['reason']

export interface ApiError {
  error: string
  message: string
  details?: Record<string, unknown>
}

export interface ApiKey {
  id: string
  username: string
  name: string
  purpose: string | null
  created_at: string
  expires_at: string | null
  last_used_at: string | null
  is_active: boolean
}

export interface ApiKeyCreate {
  username: string
  name: string
  purpose?: string
  expires_in_days?: number
}

export interface ApiKeyCreateResponse {
  id: string
  full_token: string
  username: string
  name: string
  created_at: string
  expires_at: string | null
}

export interface Snapshot {
  system_id: string
  name: string
  created_at: string
  created_by: string | null
  /** The PI whose saved plan holds this snapshot; it cannot be deleted then. */
  pi_plan_of?: string | null
}

/** Which of the three State Lists an entry belongs to. */
export type StateItemType = 'feature' | 'story' | 'bug'

/** One entry in a project's State List. */
export interface ProjectState {
  system_id: string
  project_id: string
  item_type: StateItemType
  value: string
  position: number
  category: 'not_started' | 'in_progress' | 'done' | null
  created_at: string
}
