import type { Feature, Group, PBI, ProjectState, Sprint } from '@/types'
import { effectiveTeamId } from '@/utils/ownership'

/**
 * The PI board's filters (plan-team-colours-filters.md §4.4): what is selected,
 * and which features and stories it lights. Pure — the board's data comes in as
 * a context built once per board, so every test here is one Map lookup.
 *
 * OR inside a group, AND between groups. Nothing is hidden: the answers say
 * what is lit, and the board dims the rest.
 */

/** The Team group's value for an item no team owns. Never a team id: those are UUIDs. */
export const NO_TEAM = 'no_team'
/** The State group's value for an item with no State, or a State with no category. */
export const NO_STATE = 'no_state'

export type StateCategory = NonNullable<ProjectState['category']>
export type StateFilterValue = StateCategory | typeof NO_STATE
/** A PBI's `item_type` as the API has it: the menu's "PBI" is `story`. */
export type TypeFilterValue = PBI['item_type']
export type PlacementFilterValue = 'to_place' | 'placed'

export const STATE_FILTER_VALUES: readonly StateFilterValue[] = ['not_started', 'in_progress', 'done', NO_STATE]
export const TYPE_FILTER_VALUES: readonly TypeFilterValue[] = ['story', 'bug']
export const PLACEMENT_FILTER_VALUES: readonly PlacementFilterValue[] = ['to_place', 'placed']

/**
 * A selection. The multi-select groups are arrays, not Sets, so the filter can
 * go to localStorage as it is; a group holds a dozen values at most.
 */
export interface BoardFilter {
  /** Team ids, and `NO_TEAM`. */
  readonly teams: readonly string[]
  readonly states: readonly StateFilterValue[]
  readonly types: readonly TypeFilterValue[]
  readonly placement: readonly PlacementFilterValue[]
  /** `true` committed only, `false` not committed only, `null` either. */
  readonly committed: boolean | null
  readonly atRisk: boolean
  /** Only features continuing one of an earlier PI, and their stories. */
  readonly carriedOver: boolean
}

/** The groups that hold a list of values. */
export type MultiFilterGroup = 'teams' | 'states' | 'types' | 'placement'
export type FilterGroup = keyof BoardFilter

export const MULTI_FILTER_GROUPS: readonly MultiFilterGroup[] = ['teams', 'states', 'types', 'placement']
export const FILTER_GROUPS: readonly FilterGroup[] = [...MULTI_FILTER_GROUPS, 'committed', 'atRisk', 'carriedOver']

/** The filter that lights everything. One frozen object, safe to hand out as a default. */
export const EMPTY_FILTER: BoardFilter = Object.freeze({
  teams: Object.freeze([]),
  states: Object.freeze([]),
  types: Object.freeze([]),
  placement: Object.freeze([]),
  committed: null,
  atRisk: false,
  carriedOver: false,
})

/** Whether one group narrows anything. */
export function isGroupActive(filter: BoardFilter, group: FilterGroup): boolean {
  if (group === 'committed') return filter.committed !== null
  if (group === 'atRisk') return filter.atRisk
  if (group === 'carriedOver') return filter.carriedOver
  return filter[group].length > 0
}

/** The groups that narrow something, in menu order — one chip each. */
export function activeGroups(filter: BoardFilter): FilterGroup[] {
  return FILTER_GROUPS.filter((group) => isGroupActive(filter, group))
}

/** Selected values: Committed, At risk and Carried over count one each when set. */
export function activeCount(filter: BoardFilter): number {
  return (
    filter.teams.length
    + filter.states.length
    + filter.types.length
    + filter.placement.length
    + (filter.committed === null ? 0 : 1)
    + (filter.atRisk ? 1 : 0)
    + (filter.carriedOver ? 1 : 0)
  )
}

export function isFiltering(filter: BoardFilter): boolean {
  return activeCount(filter) > 0
}

/** A group that only a story can pass: a feature then needs a story that does. */
export function hasStoryOnlyGroup(filter: BoardFilter): boolean {
  return filter.types.length > 0 || filter.committed !== null || filter.atRisk
}

/** A feature's placement, or null for a feature with no stories. */
export type FeaturePlacement = PlacementFilterValue | null

/**
 * What the pure tests cannot know, as lookups. Built once per board by
 * `buildBoardFilterData`, from data React Query already holds.
 */
export interface BoardFilterData {
  /** The project's default team, the owner of an item with no team up its chain. */
  readonly defaultTeamId: string | null
  /**
   * The teams serving the project. An owner outside them is "No team", as on the
   * card's strip (`useOwnerLookup`). Absent or null: every team id stands.
   */
  readonly servingTeamIds?: ReadonlySet<string> | null
  /** State id → category, over all three State Lists. A State with no category is absent. */
  readonly categoryByStateId: ReadonlyMap<string, StateCategory>
  /** Group id → end date (ISO) of the sprint the group sits in. Absent: no sprint, or an undated one. */
  readonly sprintEndByGroupId: ReadonlyMap<string, string>
  /**
   * End date (ISO) of the PI's last sprint. Null while the PI has no sprint or
   * one of them has no end date: the PI's end is then not known.
   */
  readonly piEnd: string | null
  /** Feature id → placement, over the stories given to the builder. Absent: no stories. */
  readonly placementByFeatureId: ReadonlyMap<string, PlacementFilterValue>
  /** Today as `YYYY-MM-DD`, the viewer's own date (`todayIso()`). */
  readonly today: string
}

/** The data and the selection: what every test takes. */
export interface BoardFilterContext extends BoardFilterData {
  readonly filter: BoardFilter
}

/** `to_place`: a story has no group. `placed`: stories, and all in a group. No stories: neither. */
export function placementOf(stories: readonly Pick<PBI, 'group_id'>[]): FeaturePlacement {
  if (stories.length === 0) return null
  return stories.some((story) => story.group_id == null) ? 'to_place' : 'placed'
}

export interface BoardFilterSources {
  readonly defaultTeamId: string | null
  /** Ids of the teams serving the project, once loaded. Left out: no owner is turned into "No team". */
  readonly teamIds?: readonly string[]
  readonly states: readonly Pick<ProjectState, 'system_id' | 'category'>[] | undefined
  /** The PI's sprint rows. */
  readonly sprints: readonly Pick<Sprint, 'sprint_index' | 'end_date'>[] | undefined
  /** Every group of the PI, over all its swimlanes. */
  readonly groups: readonly Pick<Group, 'system_id' | 'sprint_index'>[] | undefined
  /** Every story and bug the board or its backlog column shows. */
  readonly pbis: readonly Pick<PBI, 'parent_feature_system_id' | 'group_id'>[] | undefined
  readonly today: string
}

/** The lookups, from the lists the board has loaded. Missing lists count as empty. */
export function buildBoardFilterData(sources: BoardFilterSources): BoardFilterData {
  const categoryByStateId = new Map<string, StateCategory>()
  for (const state of sources.states ?? []) {
    if (state.category) categoryByStateId.set(state.system_id, state.category)
  }

  const endBySprintIndex = new Map<number, string>()
  for (const sprint of sources.sprints ?? []) {
    if (sprint.sprint_index != null && sprint.end_date) endBySprintIndex.set(sprint.sprint_index, sprint.end_date)
  }
  const sprintRows = sources.sprints ?? []
  let piEnd: string | null = null
  if (sprintRows.length > 0 && sprintRows.every((sprint) => sprint.end_date)) {
    for (const sprint of sprintRows) {
      if (sprint.end_date && (piEnd === null || sprint.end_date > piEnd)) piEnd = sprint.end_date
    }
  }
  const sprintEndByGroupId = new Map<string, string>()
  for (const group of sources.groups ?? []) {
    const end = group.sprint_index == null ? undefined : endBySprintIndex.get(group.sprint_index)
    if (end) sprintEndByGroupId.set(group.system_id, end)
  }

  const placementByFeatureId = new Map<string, PlacementFilterValue>()
  for (const pbi of sources.pbis ?? []) {
    const featureId = pbi.parent_feature_system_id
    if (pbi.group_id == null) placementByFeatureId.set(featureId, 'to_place')
    else if (!placementByFeatureId.has(featureId)) placementByFeatureId.set(featureId, 'placed')
  }

  return {
    defaultTeamId: sources.defaultTeamId,
    servingTeamIds: sources.teamIds ? new Set(sources.teamIds) : null,
    categoryByStateId,
    sprintEndByGroupId,
    piEnd,
    placementByFeatureId,
    today: sources.today,
  }
}

type FilterFeature = Pick<Feature, 'system_id' | 'team_id' | 'state_id' | 'continued_from_feature_id'>
type FilterStory = Pick<PBI, 'system_id' | 'team_id' | 'state_id' | 'item_type' | 'committed' | 'group_id'>

/** An empty group lets everything through; otherwise the value must be one of its values. */
function passes<T>(selected: readonly T[], value: T): boolean {
  return selected.length === 0 || selected.includes(value)
}

/** The Team group's value of an item: its effective owner, or `NO_TEAM` — also for a team that no longer serves the project. */
function teamValue(
  item: { readonly team_id?: string | null },
  feature: { readonly team_id?: string | null } | null | undefined,
  ctx: BoardFilterData,
): string {
  const teamId = effectiveTeamId(item, feature, ctx.defaultTeamId)
  if (teamId == null) return NO_TEAM
  return ctx.servingTeamIds && !ctx.servingTeamIds.has(teamId) ? NO_TEAM : teamId
}

function stateValue(item: { readonly state_id?: string | null }, ctx: BoardFilterData): StateFilterValue {
  const category = item.state_id ? ctx.categoryByStateId.get(item.state_id) : undefined
  return category ?? NO_STATE
}

/** Committed as the capacity figures read it: a bug never is. */
export function isCommitted(story: Pick<PBI, 'item_type' | 'committed'>): boolean {
  return story.item_type !== 'bug' && story.committed === true
}

/**
 * At risk: not done, and past its deadline — the end of its sprint, or, for a
 * story in no dated sprint (not placed, or in a group with none), the end of
 * the PI's last sprint. So on a PI that is over, every story not done is at
 * risk. A sprint ending today has not ended; no State counts as not done.
 * Only for a story of the PI's own rows: `piEnd` is this PI's.
 */
export function isAtRisk(story: Pick<PBI, 'group_id' | 'state_id'>, ctx: BoardFilterData): boolean {
  const sprintEnd = story.group_id == null ? undefined : ctx.sprintEndByGroupId.get(story.group_id)
  const end = sprintEnd ?? ctx.piEnd
  if (end == null || end >= ctx.today) return false
  return stateValue(story, ctx) !== 'done'
}

function passesPlacement(placement: FeaturePlacement, filter: BoardFilter): boolean {
  if (filter.placement.length === 0) return true
  return placement !== null && filter.placement.includes(placement)
}

/** Carried over: the feature continues one of an earlier PI. */
export function isCarriedOver(feature: Pick<Feature, 'continued_from_feature_id'> | null | undefined): boolean {
  return feature?.continued_from_feature_id != null
}

function storyPasses(
  story: FilterStory,
  feature: FilterFeature | null | undefined,
  placement: FeaturePlacement,
  ctx: BoardFilterContext,
): boolean {
  const { filter } = ctx
  return (
    passes(filter.teams, teamValue(story, feature, ctx))
    && passes(filter.states, stateValue(story, ctx))
    && passes(filter.types, story.item_type)
    && (filter.committed === null || isCommitted(story) === filter.committed)
    && (!filter.atRisk || isAtRisk(story, ctx))
    && passesPlacement(placement, filter)
    && (!filter.carriedOver || isCarriedOver(feature))
  )
}

/** The feature's own groups: Team (its own owner, else the default team), State, Placement, Carried over. */
function featurePasses(feature: FilterFeature, placement: FeaturePlacement, ctx: BoardFilterContext): boolean {
  const { filter } = ctx
  return (
    passes(filter.teams, teamValue(feature, null, ctx))
    && passes(filter.states, stateValue(feature, ctx))
    && passesPlacement(placement, filter)
    && (!filter.carriedOver || isCarriedOver(feature))
  )
}

/**
 * Whether a story is lit: Team, State, Type, Committed, At risk — and its
 * feature's Placement (read from the context) and Carried over.
 */
export function storyMatches(
  story: FilterStory,
  feature: FilterFeature | null | undefined,
  ctx: BoardFilterContext,
): boolean {
  const placement = feature ? ctx.placementByFeatureId.get(feature.system_id) ?? null : null
  return storyPasses(story, feature, placement, ctx)
}

/**
 * Whether a feature card is lit: Team, State, Placement, Carried over — and, when a
 * story-only group is active, at least one of `stories` matching. `stories`
 * are all of the feature's, and its Placement is read from them.
 */
export function featureMatches(feature: FilterFeature, stories: readonly FilterStory[], ctx: BoardFilterContext): boolean {
  return rowMatch(feature, stories, ctx).featureMatches
}

export interface RowMatch {
  /** The feature or one of its stories matches: the row is not dimmed. */
  readonly lit: boolean
  /** The feature card itself matches. False on a lit row: half-dim the card. */
  readonly featureMatches: boolean
  /** `system_id`s of the matching stories. */
  readonly storyIds: ReadonlySet<string>
}

const NO_IDS: ReadonlySet<string> = new Set<string>()
const UNLIT: RowMatch = Object.freeze({ lit: false, featureMatches: false, storyIds: NO_IDS })

/** A board row: the feature, and all of its stories. */
export function rowMatch(feature: FilterFeature, stories: readonly FilterStory[], ctx: BoardFilterContext): RowMatch {
  const placement = placementOf(stories)
  const storyIds = new Set<string>()
  for (const story of stories) {
    if (storyPasses(story, feature, placement, ctx)) storyIds.add(story.system_id)
  }
  const matches =
    featurePasses(feature, placement, ctx) && (!hasStoryOnlyGroup(ctx.filter) || storyIds.size > 0)
  return { lit: matches || storyIds.size > 0, featureMatches: matches, storyIds }
}

/**
 * A feature of the backlog column. Tested as a board row, except that an active
 * At risk, Placement or Carried over filter lights none: nothing there is in
 * this PI, placed, or carried into it.
 */
export function backlogMatch(feature: FilterFeature, stories: readonly FilterStory[], ctx: BoardFilterContext): RowMatch {
  if (ctx.filter.atRisk || ctx.filter.carriedOver || ctx.filter.placement.length > 0) return UNLIT
  return rowMatch(feature, stories, ctx)
}

export interface MatchCount {
  readonly matching: number
  readonly total: number
}

/** "7 of 14 stories match": stories and bugs over the rows given. */
export function countMatches(
  rows: Iterable<{ readonly feature: FilterFeature; readonly stories: readonly FilterStory[] }>,
  ctx: BoardFilterContext,
): MatchCount {
  let matching = 0
  let total = 0
  for (const { feature, stories } of rows) {
    total += stories.length
    matching += rowMatch(feature, stories, ctx).storyIds.size
  }
  return { matching, total }
}
