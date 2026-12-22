import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useBoardFilterContext, withServingTeams } from '@/hooks/useBoardFilterContext'
import { useBoardFilterStore } from '@/stores/boardFilterStore'
import { EMPTY_FILTER, NO_TEAM, buildBoardFilterData } from '@/utils/boardFilter'
import type { Feature, Group, PBI, ProjectState, ProjectTeam, Sprint, Swimline } from '@/types'

const data = vi.hoisted(() => ({
  teams: undefined as ProjectTeam[] | undefined,
  states: undefined as ProjectState[] | undefined,
  sprints: undefined as Sprint[] | undefined,
  features: undefined as Feature[] | undefined,
  pbis: undefined as PBI[] | undefined,
  swimlanes: undefined as Swimline[] | undefined,
  groups: [] as Group[],
  today: '2026-03-16',
  seenSwimlaneIds: [] as (readonly string[])[],
}))

vi.mock('@/hooks/useProjectTeams', () => ({ useProjectTeams: () => ({ data: data.teams }) }))
vi.mock('@/hooks/useStates', () => ({
  // All three lists, whatever the "show progress icon" setting: never asked with enabled = false.
  useStates: (_projectId: string, enabled = true) => ({ data: enabled ? data.states : undefined }),
}))
vi.mock('@/hooks/useSprints', () => ({ useSprints: () => ({ data: data.sprints }) }))
vi.mock('@/hooks/useFeatures', () => ({ useFeatures: () => ({ data: data.features }) }))
vi.mock('@/hooks/usePBIs', () => ({
  usePBIs: (_projectId: string, featureId?: string) => ({ data: featureId ? undefined : data.pbis }),
}))
vi.mock('@/hooks/useSwimlinesAndGroups', () => ({
  useSwimlinesForPI: () => ({ data: data.swimlanes }),
  useGroupsForSwimlines: (ids: readonly string[]) => {
    data.seenSwimlaneIds.push(ids)
    return data.groups
  },
}))
vi.mock('@/utils/workingDays', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/workingDays')>()),
  todayIso: () => data.today,
}))
vi.mock('@/utils/boardFilter', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/boardFilter')>()
  return { ...actual, buildBoardFilterData: vi.fn(actual.buildBoardFilterData) }
})

const team = (team_id: string, name: string, is_default = false): ProjectTeam =>
  ({ team_id, name, color: 'teal', is_default, available_source: 'manual' })
const feature = (system_id: string, overrides: Partial<Feature> = {}): Feature =>
  ({ system_id, title: system_id, location: 'pi', pi_id: 'pi-1', swimlane_id: 'sw-1', team_id: null, state_id: null, continued_from_feature_id: null, ...overrides } as Feature)
const story = (system_id: string, featureId: string, overrides: Partial<PBI> = {}): PBI =>
  ({ system_id, title: system_id, parent_feature_system_id: featureId, item_type: 'story', team_id: null, state_id: null, committed: false, group_id: null, ...overrides } as PBI)

const store = () => useBoardFilterStore.getState()
const board = () => renderHook(() => useBoardFilterContext('p-1', 'pi-1'))

beforeEach(() => {
  localStorage.clear()
  useBoardFilterStore.setState({ filters: {} })
  vi.mocked(buildBoardFilterData).mockClear()
  data.teams = [team('t-a', 'Alpha', true), team('t-b', 'Beta')]
  data.states = [
    { system_id: 'st-done', category: 'done' } as ProjectState,
    { system_id: 'st-active', category: 'in_progress' } as ProjectState,
  ]
  data.sprints = [
    { system_id: 'sp-0', sprint_index: 0, end_date: '2026-03-15' } as Sprint, // ended yesterday
    { system_id: 'sp-1', sprint_index: 1, end_date: '2026-03-29' } as Sprint,
  ]
  data.swimlanes = [{ system_id: 'sw-1' } as Swimline, { system_id: 'sw-2' } as Swimline]
  data.groups = [
    { system_id: 'g-past', sprint_index: 0 } as Group,
    { system_id: 'g-next', sprint_index: 1 } as Group,
  ]
  data.features = [
    feature('f-board'),
    feature('f-beta', { team_id: 't-b' }),
    feature('f-backlog', { location: 'backlog', pi_id: null, swimlane_id: null, team_id: 't-b' }),
    feature('f-elsewhere', { pi_id: 'pi-2', swimlane_id: 'sw-9' }),
  ]
  data.pbis = [
    story('s-1', 'f-board', { group_id: 'g-past', state_id: 'st-active' }),
    story('s-2', 'f-board', { group_id: 'g-next', team_id: 't-b' }),
    story('s-3', 'f-beta', { group_id: 'g-past', state_id: 'st-done' }),
    story('s-4', 'f-backlog'),
    story('s-5', 'f-elsewhere', { team_id: 't-b' }),
  ]
  data.today = '2026-03-16'
  data.seenSwimlaneIds = []
})

describe('useBoardFilterContext', () => {
  it('lights everything while nothing is selected: no answers are worked out', () => {
    const { result } = board()
    expect(result.current.filter).toBe(EMPTY_FILTER)
    expect(result.current.matches).toBeNull()
    expect(result.current.count).toBeNull()
    expect(result.current.teams).toBe(data.teams)
    expect(result.current).toMatchObject({ projectId: 'p-1', piId: 'pi-1' })
  })

  it('answers for every row of the PI and for the backlog column, and for nothing else', () => {
    act(() => store().toggle('pi-1', 'teams', 't-b'))
    const { matches } = board().result.current
    expect([...matches!.keys()].sort()).toEqual(['f-backlog', 'f-beta', 'f-board'])
    // Alpha's feature (the default team's) is lit only through Beta's story in it.
    expect(matches!.get('f-board')).toEqual({ lit: true, featureMatches: false, storyIds: new Set(['s-2']) })
    expect(matches!.get('f-beta')).toEqual({ lit: true, featureMatches: true, storyIds: new Set(['s-3']) })
    expect(matches!.get('f-backlog')).toEqual({ lit: true, featureMatches: true, storyIds: new Set(['s-4']) })
  })

  it('counts stories and bugs over the board’s rows, not the backlog column’s or another PI’s', () => {
    act(() => store().toggle('pi-1', 'teams', 't-b'))
    expect(board().result.current.count).toEqual({ matching: 2, total: 3 })
  })

  it('leaves out of the count a feature of the PI that stands in no lane', () => {
    data.features = [...data.features!, feature('f-loose', { swimlane_id: null })]
    data.pbis = [...data.pbis!, story('s-6', 'f-loose', { team_id: 't-b' })]
    act(() => store().toggle('pi-1', 'teams', 't-b'))
    expect(board().result.current.count).toEqual({ matching: 2, total: 3 })
  })

  it('reads At risk from the sprints, the lanes’ groups, the States and today', () => {
    act(() => store().toggleAtRisk('pi-1'))
    const { matches, count } = board().result.current
    // s-1 sits in the ended sprint and is not done; s-3 is done; s-2's sprint is still running.
    expect(matches!.get('f-board')!.storyIds).toEqual(new Set(['s-1']))
    expect(matches!.get('f-beta')!.lit).toBe(false)
    // Nothing in the backlog is in a sprint.
    expect(matches!.get('f-backlog')!.lit).toBe(false)
    expect(count).toEqual({ matching: 1, total: 3 })
  })

  it('counts an unplaced story not done as at risk once the PI’s last sprint has ended', () => {
    data.pbis = [...data.pbis!, story('s-loose', 'f-beta')]
    act(() => store().toggleAtRisk('pi-1'))
    // The last sprint ends on the 29th: still running today, so the unplaced story is not at risk.
    expect(board().result.current.matches!.get('f-beta')!.lit).toBe(false)
    data.today = '2026-03-30'
    const { matches, count } = board().result.current
    expect(matches!.get('f-board')!.storyIds).toEqual(new Set(['s-1', 's-2']))
    expect(matches!.get('f-beta')!.storyIds).toEqual(new Set(['s-loose']))
    // The backlog and another PI's features stay out of it.
    expect(matches!.get('f-backlog')!.lit).toBe(false)
    expect(matches!.has('f-elsewhere')).toBe(false)
    expect(count).toEqual({ matching: 3, total: 4 })
  })

  it('asks for the groups of every lane of the PI', () => {
    board()
    expect(data.seenSwimlaneIds[data.seenSwimlaneIds.length - 1]).toEqual(['sw-1', 'sw-2'])
  })

  it('reads an owner that no longer serves the project as No team, as the card’s strip does', () => {
    data.pbis = [...data.pbis!, story('s-gone', 'f-board', { team_id: 't-left' })]
    act(() => store().toggle('pi-1', 'teams', NO_TEAM))
    expect(board().result.current.matches!.get('f-board')!.storyIds).toEqual(new Set(['s-gone']))
  })

  it('dims nothing until the features and the stories are in', () => {
    act(() => store().toggle('pi-1', 'teams', 't-b'))
    data.pbis = undefined
    expect(board().result.current.matches).toBeNull()
    data.pbis = []
    data.features = undefined
    expect(board().result.current.matches).toBeNull()
  })

  it('does not rebuild the lookups when a box is ticked, only the answers', () => {
    const { result } = board()
    expect(buildBoardFilterData).toHaveBeenCalledTimes(1)
    act(() => store().toggle('pi-1', 'states', 'done'))
    act(() => store().toggle('pi-1', 'types', 'bug'))
    expect(result.current.filter.states).toEqual(['done'])
    expect(result.current.matches).not.toBeNull()
    expect(buildBoardFilterData).toHaveBeenCalledTimes(1)
  })

  it('rebuilds the lookups when the server data changes', () => {
    const { rerender } = board()
    data.pbis = [...data.pbis!]
    rerender()
    expect(buildBoardFilterData).toHaveBeenCalledTimes(2)
  })

  it('hands out the same value while nothing changes, so the cards do not re-render', () => {
    act(() => store().toggle('pi-1', 'teams', 't-b'))
    const { result, rerender } = board()
    const first = result.current
    rerender()
    expect(result.current).toBe(first)
    // Another PI's selection is not this board's business.
    act(() => store().toggle('pi-2', 'states', 'done'))
    expect(result.current).toBe(first)
  })

  it('keeps each PI’s selection apart', () => {
    act(() => store().toggle('pi-2', 'teams', 't-b'))
    expect(board().result.current.matches).toBeNull()
  })
})

describe('useBoardFilterContext — teams that no longer serve the project', () => {
  it('drops their ids from the selection in force and from the store', () => {
    act(() => {
      store().toggle('pi-1', 'teams', 't-gone')
      store().toggle('pi-1', 'teams', 't-b')
    })
    const { result } = board()
    expect(result.current.filter.teams).toEqual(['t-b'])
    expect(store().filters['pi-1'].teams).toEqual(['t-b'])
  })

  it('leaves no filter behind when the only team selected is gone', () => {
    act(() => store().toggle('pi-1', 'teams', 't-gone'))
    const { result } = board()
    expect(result.current.filter.teams).toEqual([])
    expect(result.current.matches).toBeNull()
    expect(store().filters['pi-1']).toBeUndefined()
  })

  it('drops No team too on a project no team serves: the Team group is not offered there', () => {
    data.teams = []
    act(() => store().toggle('pi-1', 'teams', NO_TEAM))
    expect(board().result.current.filter.teams).toEqual([])
    expect(store().filters['pi-1']).toBeUndefined()
  })

  it('keeps everything while the teams load', () => {
    data.teams = undefined
    act(() => store().toggle('pi-1', 'teams', 't-gone'))
    expect(board().result.current.filter.teams).toEqual(['t-gone'])
    expect(store().filters['pi-1'].teams).toEqual(['t-gone'])
  })

  it('returns the same selection when nothing goes', () => {
    const filter = { ...EMPTY_FILTER, teams: ['t-a', NO_TEAM] }
    expect(withServingTeams(filter, data.teams)).toBe(filter)
    expect(withServingTeams(EMPTY_FILTER, [])).toBe(EMPTY_FILTER)
  })
})
