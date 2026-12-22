import { describe, expect, it } from 'vitest'
import {
  EMPTY_FILTER,
  NO_STATE,
  NO_TEAM,
  activeCount,
  activeGroups,
  backlogMatch,
  buildBoardFilterData,
  countMatches,
  featureMatches,
  hasStoryOnlyGroup,
  isAtRisk,
  isCarriedOver,
  isCommitted,
  isFiltering,
  isGroupActive,
  placementOf,
  rowMatch,
  storyMatches,
  type BoardFilter,
  type BoardFilterContext,
  type BoardFilterSources,
} from '@/utils/boardFilter'

const TODAY = '2026-03-16'

interface StoryInit {
  system_id?: string
  team_id?: string | null
  state_id?: string | null
  item_type?: 'story' | 'bug'
  committed?: boolean
  group_id?: string | null
  parent_feature_system_id?: string
}

const story = (init: StoryInit = {}) => ({
  system_id: 's1',
  parent_feature_system_id: 'f1',
  team_id: null,
  state_id: null,
  item_type: 'story' as const,
  committed: false,
  group_id: null,
  ...init,
})

interface FeatureInit {
  system_id?: string
  team_id?: string | null
  state_id?: string | null
  continued_from_feature_id?: string | null
}

const feature = (init: FeatureInit = {}) => ({
  system_id: 'f1',
  team_id: null,
  state_id: null,
  continued_from_feature_id: null,
  ...init,
})

const SOURCES: BoardFilterSources = {
  defaultTeamId: null,
  states: [
    { system_id: 'st-new', category: 'not_started' },
    { system_id: 'st-active', category: 'in_progress' },
    { system_id: 'st-done', category: 'done' },
    { system_id: 'st-odd', category: null },
    { system_id: 'ft-active', category: 'in_progress' },
  ],
  sprints: [
    { sprint_index: 0, end_date: '2026-03-15' }, // ended yesterday
    { sprint_index: 1, end_date: '2026-03-16' }, // ends today
    { sprint_index: 2, end_date: '2026-03-30' },
    { sprint_index: 3, end_date: null },
  ],
  groups: [
    { system_id: 'g-past', sprint_index: 0 },
    { system_id: 'g-today', sprint_index: 1 },
    { system_id: 'g-future', sprint_index: 2 },
    { system_id: 'g-undated', sprint_index: 3 },
    { system_id: 'g-nosprint', sprint_index: null },
  ],
  pbis: [],
  today: TODAY,
}

function ctx(filter: Partial<BoardFilter> = {}, sources: Partial<BoardFilterSources> = {}): BoardFilterContext {
  return { ...buildBoardFilterData({ ...SOURCES, ...sources }), filter: { ...EMPTY_FILTER, ...filter } }
}

const UNLIT = { lit: false, featureMatches: false, storyIds: new Set() }

describe('boardFilter — the selection', () => {
  it('is not filtering when empty', () => {
    expect(isFiltering(EMPTY_FILTER)).toBe(false)
    expect(activeCount(EMPTY_FILTER)).toBe(0)
    expect(activeGroups(EMPTY_FILTER)).toEqual([])
    expect(hasStoryOnlyGroup(EMPTY_FILTER)).toBe(false)
  })

  it('counts every selected value, and Committed, At risk and Carried over as one each', () => {
    const filter: BoardFilter = {
      teams: ['a', 'b', NO_TEAM],
      states: ['done'],
      types: ['bug'],
      placement: ['to_place', 'placed'],
      committed: false,
      atRisk: true,
      carriedOver: true,
    }
    expect(activeCount(filter)).toBe(10)
    expect(isFiltering(filter)).toBe(true)
    expect(activeGroups(filter)).toEqual(['teams', 'states', 'types', 'placement', 'committed', 'atRisk', 'carriedOver'])
  })

  it('reads Committed = No as an active group', () => {
    const filter = { ...EMPTY_FILTER, committed: false }
    expect(isGroupActive(filter, 'committed')).toBe(true)
    expect(isGroupActive(filter, 'atRisk')).toBe(false)
    expect(isGroupActive(filter, 'carriedOver')).toBe(false)
    expect(isGroupActive(filter, 'teams')).toBe(false)
    expect(activeCount(filter)).toBe(1)
  })

  it('counts Carried over alone as one active group', () => {
    const filter = { ...EMPTY_FILTER, carriedOver: true }
    expect(isGroupActive(filter, 'carriedOver')).toBe(true)
    expect(activeCount(filter)).toBe(1)
    expect(isFiltering(filter)).toBe(true)
  })

  it('knows the story-only groups', () => {
    expect(hasStoryOnlyGroup({ ...EMPTY_FILTER, types: ['bug'] })).toBe(true)
    expect(hasStoryOnlyGroup({ ...EMPTY_FILTER, committed: true })).toBe(true)
    expect(hasStoryOnlyGroup({ ...EMPTY_FILTER, atRisk: true })).toBe(true)
    expect(
      hasStoryOnlyGroup({ ...EMPTY_FILTER, teams: ['a'], states: ['done'], placement: ['placed'], carriedOver: true }),
    ).toBe(false)
  })
})

describe('boardFilter — the context', () => {
  it('maps State ids to categories and leaves out a State with none', () => {
    const data = buildBoardFilterData(SOURCES)
    expect(data.categoryByStateId.get('st-done')).toBe('done')
    expect(data.categoryByStateId.has('st-odd')).toBe(false)
  })

  it('maps a group to its sprint’s end date, when it has a dated sprint', () => {
    const data = buildBoardFilterData(SOURCES)
    expect(data.sprintEndByGroupId.get('g-past')).toBe('2026-03-15')
    expect(data.sprintEndByGroupId.has('g-undated')).toBe(false)
    expect(data.sprintEndByGroupId.has('g-nosprint')).toBe(false)
  })

  it('reads each feature’s placement from the stories, whatever their order', () => {
    const data = buildBoardFilterData({
      ...SOURCES,
      pbis: [
        { parent_feature_system_id: 'f-mixed', group_id: null },
        { parent_feature_system_id: 'f-mixed', group_id: 'g-past' },
        { parent_feature_system_id: 'f-mixed2', group_id: 'g-past' },
        { parent_feature_system_id: 'f-mixed2', group_id: null },
        { parent_feature_system_id: 'f-placed', group_id: 'g-past' },
      ],
    })
    expect(data.placementByFeatureId.get('f-mixed')).toBe('to_place')
    expect(data.placementByFeatureId.get('f-mixed2')).toBe('to_place')
    expect(data.placementByFeatureId.get('f-placed')).toBe('placed')
    expect(data.placementByFeatureId.has('f-empty')).toBe(false)
  })

  it('takes lists still loading as empty', () => {
    const data = buildBoardFilterData({
      defaultTeamId: null, states: undefined, sprints: undefined, groups: undefined, pbis: undefined, today: TODAY,
    })
    expect(data.categoryByStateId.size + data.sprintEndByGroupId.size + data.placementByFeatureId.size).toBe(0)
  })
})

describe('boardFilter — an empty filter', () => {
  it('lights everything, a feature with no stories included', () => {
    const c = ctx()
    expect(storyMatches(story(), feature(), c)).toBe(true)
    expect(featureMatches(feature(), [], c)).toBe(true)
    expect(rowMatch(feature(), [], c)).toMatchObject({ lit: true, featureMatches: true })
    expect(backlogMatch(feature(), [story()], c).lit).toBe(true)
  })
})

describe('boardFilter — Team', () => {
  it('tests a story on its effective owner: its own, else its feature’s, else the default team', () => {
    const c = ctx({ teams: ['a'] }, { defaultTeamId: 'a' })
    expect(storyMatches(story({ team_id: 'a' }), feature({ team_id: 'b' }), c)).toBe(true)
    expect(storyMatches(story({ team_id: 'b' }), feature({ team_id: 'a' }), c)).toBe(false)
    expect(storyMatches(story(), feature({ team_id: 'a' }), c)).toBe(true)
    expect(storyMatches(story(), feature({ team_id: 'b' }), c)).toBe(false)
    expect(storyMatches(story(), feature(), c)).toBe(true)
  })

  it('tests a feature on its own owner, else the default team — never on its stories’', () => {
    const c = ctx({ teams: ['a'] }, { defaultTeamId: 'a' })
    expect(featureMatches(feature({ team_id: 'a' }), [], c)).toBe(true)
    expect(featureMatches(feature(), [], c)).toBe(true)
    expect(featureMatches(feature({ team_id: 'b' }), [story({ team_id: 'a' })], c)).toBe(false)
  })

  it('matches No team only where no owner resolves — never when there is a default team', () => {
    const none = ctx({ teams: [NO_TEAM] })
    expect(storyMatches(story(), feature(), none)).toBe(true)
    expect(featureMatches(feature(), [], none)).toBe(true)
    expect(storyMatches(story({ team_id: 'a' }), feature(), none)).toBe(false)
    expect(storyMatches(story(), feature({ team_id: 'a' }), none)).toBe(false)

    const withDefault = ctx({ teams: [NO_TEAM] }, { defaultTeamId: 'a' })
    expect(storyMatches(story(), feature(), withDefault)).toBe(false)
    expect(featureMatches(feature(), [], withDefault)).toBe(false)
  })

  it('reads a team that no longer serves the project as No team, as the card’s strip does', () => {
    const gone = ctx({ teams: [NO_TEAM] }, { teamIds: ['a'] })
    expect(storyMatches(story({ team_id: 'left' }), feature({ team_id: 'a' }), gone)).toBe(true)
    expect(featureMatches(feature({ team_id: 'left' }), [], gone)).toBe(true)
    expect(storyMatches(story({ team_id: 'a' }), feature(), gone)).toBe(false)

    const byId = ctx({ teams: ['left'] }, { teamIds: ['a'] })
    expect(storyMatches(story({ team_id: 'left' }), feature(), byId)).toBe(false)
    // Without the serving teams, the id stands as it is.
    expect(storyMatches(story({ team_id: 'left' }), feature(), ctx({ teams: ['left'] }))).toBe(true)
  })

  it('is OR inside the group', () => {
    const c = ctx({ teams: ['a', NO_TEAM] })
    expect(storyMatches(story({ team_id: 'a' }), feature(), c)).toBe(true)
    expect(storyMatches(story(), feature(), c)).toBe(true)
    expect(storyMatches(story({ team_id: 'b' }), feature(), c)).toBe(false)
  })
})

describe('boardFilter — State', () => {
  it('tests the category of the item’s State', () => {
    const c = ctx({ states: ['in_progress', 'done'] })
    expect(storyMatches(story({ state_id: 'st-active' }), feature(), c)).toBe(true)
    expect(storyMatches(story({ state_id: 'st-done' }), feature(), c)).toBe(true)
    expect(storyMatches(story({ state_id: 'st-new' }), feature(), c)).toBe(false)
    expect(storyMatches(story(), feature(), c)).toBe(false)
    expect(featureMatches(feature({ state_id: 'ft-active' }), [], c)).toBe(true)
    expect(featureMatches(feature(), [], c)).toBe(false)
  })

  it('matches No state for no State, a State with no category, and an unknown State', () => {
    const c = ctx({ states: [NO_STATE] })
    expect(storyMatches(story(), feature(), c)).toBe(true)
    expect(storyMatches(story({ state_id: 'st-odd' }), feature(), c)).toBe(true)
    expect(storyMatches(story({ state_id: 'gone' }), feature(), c)).toBe(true)
    expect(storyMatches(story({ state_id: 'st-new' }), feature(), c)).toBe(false)
    expect(featureMatches(feature(), [], c)).toBe(true)
  })
})

describe('boardFilter — Type', () => {
  it('tests a story’s item type', () => {
    const bugs = ctx({ types: ['bug'] })
    expect(storyMatches(story({ item_type: 'bug' }), feature(), bugs)).toBe(true)
    expect(storyMatches(story(), feature(), bugs)).toBe(false)
    const both = ctx({ types: ['story', 'bug'] })
    expect(storyMatches(story(), feature(), both)).toBe(true)
  })

  it('lights a feature only through a matching story', () => {
    const c = ctx({ types: ['bug'] })
    expect(featureMatches(feature(), [], c)).toBe(false)
    expect(featureMatches(feature(), [story()], c)).toBe(false)
    expect(featureMatches(feature(), [story(), story({ system_id: 's2', item_type: 'bug' })], c)).toBe(true)
  })
})

describe('boardFilter — Committed', () => {
  it('never reads a bug as committed', () => {
    expect(isCommitted({ item_type: 'story', committed: true })).toBe(true)
    expect(isCommitted({ item_type: 'story', committed: false })).toBe(false)
    expect(isCommitted({ item_type: 'story' })).toBe(false)
    expect(isCommitted({ item_type: 'bug', committed: true })).toBe(false)
  })

  it('splits stories into Yes and No, bugs always No', () => {
    const yes = ctx({ committed: true })
    const no = ctx({ committed: false })
    const committed = story({ committed: true })
    const bug = story({ item_type: 'bug', committed: true })
    expect(storyMatches(committed, feature(), yes)).toBe(true)
    expect(storyMatches(committed, feature(), no)).toBe(false)
    expect(storyMatches(story(), feature(), yes)).toBe(false)
    expect(storyMatches(story(), feature(), no)).toBe(true)
    expect(storyMatches(bug, feature(), yes)).toBe(false)
    expect(storyMatches(bug, feature(), no)).toBe(true)
  })

  it('lights a feature only through a matching story', () => {
    expect(featureMatches(feature(), [story()], ctx({ committed: true }))).toBe(false)
    expect(featureMatches(feature(), [story({ committed: true })], ctx({ committed: true }))).toBe(true)
    expect(featureMatches(feature(), [], ctx({ committed: false }))).toBe(false)
  })
})

describe('boardFilter — At risk', () => {
  const DATED_SPRINTS = SOURCES.sprints!.filter((sprint) => sprint.end_date)
  const c = ctx({ atRisk: true })

  it('is a story in an ended sprint that is not done', () => {
    expect(isAtRisk(story({ group_id: 'g-past' }), c)).toBe(true)
    expect(isAtRisk(story({ group_id: 'g-past', state_id: 'st-active' }), c)).toBe(true)
    expect(isAtRisk(story({ group_id: 'g-past', state_id: 'st-odd' }), c)).toBe(true)
    expect(isAtRisk(story({ group_id: 'g-past', state_id: 'st-done' }), c)).toBe(false)
  })

  it('does not count a sprint ending today, or later, as ended', () => {
    expect(isAtRisk(story({ group_id: 'g-today' }), c)).toBe(false)
    expect(isAtRisk(story({ group_id: 'g-future' }), c)).toBe(false)
    // The day after, the sprint that ended "today" has ended.
    expect(isAtRisk(story({ group_id: 'g-today' }), ctx({}, { today: '2026-03-17' }))).toBe(true)
  })

  it('is not a story in no dated sprint while the PI runs, or while its end is unknown', () => {
    // One sprint of SOURCES has no end date: the PI's end is not known.
    expect(c.piEnd).toBeNull()
    expect(isAtRisk(story(), c)).toBe(false)
    expect(isAtRisk(story({ group_id: 'g-nosprint' }), c)).toBe(false)
    expect(isAtRisk(story({ group_id: 'g-undated' }), c)).toBe(false)
    expect(isAtRisk(story({ group_id: 'g-unknown' }), c)).toBe(false)
    // All sprints dated, the last one still running.
    const running = ctx({}, { sprints: DATED_SPRINTS, today: '2026-03-30' })
    expect(running.piEnd).toBe('2026-03-30')
    expect(isAtRisk(story(), running)).toBe(false)
    expect(isAtRisk(story({ group_id: 'g-nosprint' }), running)).toBe(false)
  })

  it('is every story not done once the PI’s last sprint has ended, placed or not', () => {
    const over = ctx({}, { sprints: DATED_SPRINTS, today: '2026-03-31' })
    expect(isAtRisk(story(), over)).toBe(true)
    expect(isAtRisk(story({ state_id: 'st-active' }), over)).toBe(true)
    expect(isAtRisk(story({ group_id: 'g-nosprint' }), over)).toBe(true)
    expect(isAtRisk(story({ group_id: 'g-future' }), over)).toBe(true)
    expect(isAtRisk(story({ state_id: 'st-done' }), over)).toBe(false)
    expect(isAtRisk(story({ group_id: 'g-nosprint', state_id: 'st-done' }), over)).toBe(false)
  })

  it('knows no PI end without sprints', () => {
    expect(ctx({}, { sprints: [] }).piEnd).toBeNull()
    expect(ctx({}, { sprints: undefined }).piEnd).toBeNull()
  })

  it('filters stories, and lights a feature only through one', () => {
    const late = story({ group_id: 'g-past' })
    const fine = story({ system_id: 's2', group_id: 'g-future' })
    expect(storyMatches(late, feature(), c)).toBe(true)
    expect(storyMatches(fine, feature(), c)).toBe(false)
    expect(featureMatches(feature(), [fine], c)).toBe(false)
    expect(rowMatch(feature(), [late, fine], c)).toEqual({ lit: true, featureMatches: true, storyIds: new Set(['s1']) })
  })
})

describe('boardFilter — Placement', () => {
  const unplaced = story({ system_id: 'u' })
  const placed = story({ system_id: 'p', group_id: 'g-future' })
  // A group with no sprint still holds its story: the board's own "placed" (group_id != null).
  const parked = story({ system_id: 'k', group_id: 'g-nosprint' })

  it('reads a feature’s placement from its stories', () => {
    expect(placementOf([])).toBeNull()
    expect(placementOf([unplaced, placed])).toBe('to_place')
    expect(placementOf([placed, parked])).toBe('placed')
  })

  it('To place: at least one story with no group', () => {
    const c = ctx({ placement: ['to_place'] })
    expect(featureMatches(feature(), [unplaced, placed], c)).toBe(true)
    expect(featureMatches(feature(), [placed], c)).toBe(false)
  })

  it('All placed: stories, and none without a group', () => {
    const c = ctx({ placement: ['placed'] })
    expect(featureMatches(feature(), [placed, parked], c)).toBe(true)
    expect(featureMatches(feature(), [unplaced, placed], c)).toBe(false)
  })

  it('matches a feature with no stories on neither value, nor on both', () => {
    expect(featureMatches(feature(), [], ctx({ placement: ['to_place'] }))).toBe(false)
    expect(featureMatches(feature(), [], ctx({ placement: ['placed'] }))).toBe(false)
    expect(featureMatches(feature(), [], ctx({ placement: ['to_place', 'placed'] }))).toBe(false)
    expect(featureMatches(feature(), [placed], ctx({ placement: ['to_place', 'placed'] }))).toBe(true)
  })

  it('tests a story on its feature’s placement, not its own', () => {
    const stories = [unplaced, placed]
    const toPlace = ctx({ placement: ['to_place'] })
    expect(rowMatch(feature(), stories, toPlace).storyIds).toEqual(new Set(['u', 'p']))
    expect(rowMatch(feature(), stories, ctx({ placement: ['placed'] }))).toEqual(UNLIT)
  })

  it('reads the placement from the context when a story is tested alone', () => {
    const pbis = [
      { parent_feature_system_id: 'f1', group_id: null },
      { parent_feature_system_id: 'f1', group_id: 'g-future' },
    ]
    expect(storyMatches(placed, feature(), ctx({ placement: ['to_place'] }, { pbis }))).toBe(true)
    expect(storyMatches(placed, feature(), ctx({ placement: ['placed'] }, { pbis }))).toBe(false)
    // A feature the context has no stories for matches neither.
    expect(storyMatches(placed, feature({ system_id: 'other' }), ctx({ placement: ['to_place'] }, { pbis }))).toBe(false)
    expect(storyMatches(placed, null, ctx({ placement: ['placed'] }, { pbis }))).toBe(false)
  })
})

describe('boardFilter — Carried over', () => {
  const c = ctx({ carriedOver: true })
  const continuation = feature({ continued_from_feature_id: 'f0' })

  it('is a feature that continues one of an earlier PI', () => {
    expect(isCarriedOver(continuation)).toBe(true)
    expect(isCarriedOver(feature())).toBe(false)
    expect(isCarriedOver({ continued_from_feature_id: null })).toBe(false)
    expect(isCarriedOver(null)).toBe(false)
  })

  it('lights a continuation, with or without stories, and no other feature', () => {
    expect(featureMatches(continuation, [], c)).toBe(true)
    expect(featureMatches(continuation, [story()], c)).toBe(true)
    expect(featureMatches(feature(), [story()], c)).toBe(false)
  })

  it('tests a story on its feature: a continuation’s stories all match', () => {
    const stories = [story(), story({ system_id: 's2', item_type: 'bug', group_id: 'g-future' })]
    expect(rowMatch(continuation, stories, c)).toEqual({
      lit: true, featureMatches: true, storyIds: new Set(['s1', 's2']),
    })
    expect(rowMatch(feature(), stories, c)).toEqual(UNLIT)
    expect(storyMatches(story(), continuation, c)).toBe(true)
    expect(storyMatches(story(), feature(), c)).toBe(false)
    expect(storyMatches(story(), null, c)).toBe(false)
  })

  it('ANDs with the feature’s other groups', () => {
    const withTeam = ctx({ carriedOver: true, teams: ['a'] })
    expect(featureMatches(feature({ team_id: 'a', continued_from_feature_id: 'f0' }), [], withTeam)).toBe(true)
    expect(featureMatches(feature({ team_id: 'b', continued_from_feature_id: 'f0' }), [], withTeam)).toBe(false)
    expect(featureMatches(feature({ team_id: 'a' }), [], withTeam)).toBe(false)

    const withPlacement = ctx({ carriedOver: true, placement: ['to_place'] })
    expect(featureMatches(continuation, [story()], withPlacement)).toBe(true)
    expect(featureMatches(continuation, [story({ group_id: 'g-future' })], withPlacement)).toBe(false)
  })

  it('ANDs with the story groups: only the matching stories of a continuation', () => {
    const bugs = ctx({ carriedOver: true, types: ['bug'] })
    const stories = [story(), story({ system_id: 's2', item_type: 'bug' })]
    expect(rowMatch(continuation, stories, bugs)).toEqual({
      lit: true, featureMatches: true, storyIds: new Set(['s2']),
    })
    // A continuation with no bug is dimmed, and so is a bug of a feature that is not one.
    expect(rowMatch(continuation, [story()], bugs)).toEqual(UNLIT)
    expect(rowMatch(feature(), stories, bugs)).toEqual(UNLIT)

    // Another team's story in a continuation: the story is lit, the feature card is not.
    const teamA = ctx({ carriedOver: true, teams: ['a'] })
    expect(rowMatch(feature({ team_id: 'b', continued_from_feature_id: 'f0' }), [story({ team_id: 'a' })], teamA)).toEqual({
      lit: true, featureMatches: false, storyIds: new Set(['s1']),
    })
  })
})

describe('boardFilter — AND between groups', () => {
  it('needs a story to pass every active group', () => {
    const c = ctx({ teams: ['a'], states: ['done'], types: ['bug'] })
    const hit = story({ team_id: 'a', state_id: 'st-done', item_type: 'bug' })
    expect(storyMatches(hit, feature(), c)).toBe(true)
    expect(storyMatches({ ...hit, team_id: 'b' }, feature(), c)).toBe(false)
    expect(storyMatches({ ...hit, state_id: 'st-new' }, feature(), c)).toBe(false)
    expect(storyMatches({ ...hit, item_type: 'story' }, feature(), c)).toBe(false)
  })

  it('needs one story passing all the groups, not one per group', () => {
    const c = ctx({ types: ['bug'], committed: false, states: ['done'] })
    const doneStory = story({ system_id: 'a', state_id: 'st-done' })
    const openBug = story({ system_id: 'b', item_type: 'bug' })
    expect(featureMatches(feature({ state_id: 'ft-active' }), [doneStory, openBug], c)).toBe(false)
  })

  it('needs the feature to pass its own groups as well as have a matching story', () => {
    const c = ctx({ teams: ['a'], types: ['bug'] })
    const bugOfA = story({ team_id: 'a', item_type: 'bug' })
    expect(featureMatches(feature({ team_id: 'a' }), [bugOfA], c)).toBe(true)
    // The story matches, the feature is another team's: the row is lit, its card is not.
    expect(rowMatch(feature({ team_id: 'b' }), [bugOfA], c)).toEqual({
      lit: true, featureMatches: false, storyIds: new Set(['s1']),
    })
  })
})

describe('boardFilter — a board row', () => {
  it('is lit through the feature alone when no story matches a feature-level group', () => {
    const c = ctx({ teams: ['a'] })
    expect(rowMatch(feature({ team_id: 'a' }), [story({ team_id: 'b' })], c)).toEqual({
      lit: true, featureMatches: true, storyIds: new Set(),
    })
  })

  it('is lit through its stories alone, the feature card then not matching', () => {
    const c = ctx({ states: ['done'] })
    const match = rowMatch(feature({ state_id: 'ft-active' }), [story({ state_id: 'st-done' }), story({ system_id: 's2' })], c)
    expect(match).toEqual({ lit: true, featureMatches: false, storyIds: new Set(['s1']) })
  })

  it('is dimmed when neither matches', () => {
    const c = ctx({ teams: ['a'] })
    expect(rowMatch(feature({ team_id: 'b' }), [story()], c)).toEqual(UNLIT)
  })
})

describe('boardFilter — the backlog column', () => {
  const stories = [story({ team_id: 'a', item_type: 'bug' }), story({ system_id: 's2', team_id: 'b' })]

  it('tests a feature against its stories as a board row does', () => {
    expect(backlogMatch(feature({ team_id: 'a' }), stories, ctx({ teams: ['a'] }))).toEqual({
      lit: true, featureMatches: true, storyIds: new Set(['s1']),
    })
    expect(backlogMatch(feature({ team_id: 'b' }), stories, ctx({ types: ['bug'], teams: ['a'] }))).toEqual({
      lit: true, featureMatches: false, storyIds: new Set(['s1']),
    })
    expect(backlogMatch(feature({ team_id: 'c' }), [], ctx({ teams: ['a'] })).lit).toBe(false)
  })

  it('lights nothing under At risk, Placement or Carried over', () => {
    expect(backlogMatch(feature(), stories, ctx({ atRisk: true }))).toEqual(UNLIT)
    expect(backlogMatch(feature(), stories, ctx({ placement: ['to_place'] }))).toEqual(UNLIT)
    expect(backlogMatch(feature({ team_id: 'a' }), stories, ctx({ teams: ['a'], placement: ['to_place', 'placed'] }))).toEqual(UNLIT)
    // Even a backlog feature that does continue another one.
    expect(backlogMatch(feature({ continued_from_feature_id: 'f0' }), stories, ctx({ carriedOver: true }))).toEqual(UNLIT)
    expect(backlogMatch(feature({ team_id: 'a' }), stories, ctx({ teams: ['a'], carriedOver: true }))).toEqual(UNLIT)
  })
})

describe('boardFilter — the match count', () => {
  const rows = [
    { feature: feature({ team_id: 'a' }), stories: [story(), story({ system_id: 's2', team_id: 'b' })] },
    { feature: feature({ system_id: 'f2', team_id: 'b', continued_from_feature_id: 'f0' }), stories: [story({ system_id: 's3' })] },
    { feature: feature({ system_id: 'f3' }), stories: [] },
  ]

  it('counts the stories matching out of all of them', () => {
    expect(countMatches(rows, ctx({ teams: ['a'] }))).toEqual({ matching: 1, total: 3 })
    expect(countMatches(rows, ctx({ teams: ['a', 'b'] }))).toEqual({ matching: 3, total: 3 })
    expect(countMatches(rows, ctx({ states: ['done'] }))).toEqual({ matching: 0, total: 3 })
    expect(countMatches(rows, ctx({ carriedOver: true }))).toEqual({ matching: 1, total: 3 })
  })

  it('counts everything with no filter, and nothing on an empty board', () => {
    expect(countMatches(rows, ctx())).toEqual({ matching: 3, total: 3 })
    expect(countMatches([], ctx({ teams: ['a'] }))).toEqual({ matching: 0, total: 0 })
  })
})
