import { vi, describe, it, expect, beforeEach } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createElement } from 'react'
import {
  isOptimisticGroup,
  useMoveFeature,
  useMoveGroup,
  usePlaceStory,
  useReorderSwimlanes,
  useReturnCard,
  useDeleteCard,
} from '../useBoardDrops'
import { featuresApi } from '@/services/features'
import { groupsApi } from '@/services/groups'
import { pbisApi } from '@/services/pbis'
import { swimlinesApi } from '@/services/swimlines'
import { toast } from '@/stores/toastStore'
import type { Feature, Group, PBI, Swimline } from '@/types'

vi.mock('@/services/features', () => ({ featuresApi: { update: vi.fn() } }))
vi.mock('@/services/groups', () => ({ groupsApi: { update: vi.fn(), delete: vi.fn(), deleteWithStories: vi.fn() } }))
vi.mock('@/services/pbis', () => ({ pbisApi: { place: vi.fn(), unplace: vi.fn() } }))
vi.mock('@/services/swimlines', () => ({ swimlinesApi: { reorder: vi.fn() } }))
vi.mock('@/stores/toastStore', () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() } }))

const stamps = { created_at: '2026-01-01T00:00:00Z', modified_at: '2026-01-01T00:00:00Z' }

const group = (over: Partial<Group> = {}): Group => ({
  system_id: 'g-1',
  swimline_id: 'sw-1',
  feature_system_id: 'f-1',
  name: 'Reporting',
  sprint_index: 0,
  order_index: null,
  is_implicit: false,
  story_system_id: null,
  ...stamps,
  ...over,
})

const pbi = (over: Partial<PBI> = {}): PBI => ({
  system_id: 'pbi-1',
  id: 7,
  parent_feature_system_id: 'f-1',
  title: 'Login form',
  description: null,
  effort: 3,
  item_type: 'story',
  location: 'backlog',
  pi_id: null,
  swimlane_id: null,
  group_id: null,
  project_id: 'p-1',
  ...stamps,
  ...over,
}) as PBI

const feature = (over: Partial<Feature> = {}): Feature => ({
  system_id: 'f-1',
  title: 'Auth',
  location: 'pi',
  pi_id: 'pi-1',
  swimlane_id: 'sw-1',
  ...over,
}) as Feature

/** An Axios-shaped rejection, as the API client throws it. */
const httpError = (status: number, detail?: unknown) =>
  Object.assign(new Error(`HTTP ${status}`), { response: { status, data: { detail } } })

function setup() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const wrapper = ({ children }: { children: React.ReactNode }) => createElement(QueryClientProvider, { client: qc }, children)
  return { qc, wrapper }
}

/** A promise the test settles by hand, to look at the cache while a request is in flight. */
function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('usePlaceStory', () => {
  it('puts a stand-in card in the sprint before the server answers', async () => {
    const { qc, wrapper } = setup()
    qc.setQueryData(['groups', 'sw-1'], [])
    qc.setQueryData(['pbis', 'p-1', 'f-1'], [pbi()])
    const req = deferred<{ story: PBI; group: Group }>()
    vi.mocked(pbisApi.place).mockReturnValue(req.promise)

    const { result } = renderHook(() => usePlaceStory('p-1'), { wrapper })
    act(() => result.current.mutate({ pbiId: 'pbi-1', swimlaneId: 'sw-1', featureId: 'f-1', sprintIndex: 2 }))

    await waitFor(() => expect(qc.getQueryData<Group[]>(['groups', 'sw-1'])).toHaveLength(1))
    const [standIn] = qc.getQueryData<Group[]>(['groups', 'sw-1'])!
    expect(isOptimisticGroup(standIn.system_id)).toBe(true)
    // Named after the story, so GroupCard draws it as a lone story, not a group.
    expect(standIn).toMatchObject({ sprint_index: 2, is_implicit: true, name: 'Login form', story_system_id: 'pbi-1' })
    expect(qc.getQueryData<PBI[]>(['pbis', 'p-1', 'f-1'])![0].group_id).toBe(standIn.system_id)
    expect(pbisApi.place).toHaveBeenCalledWith('pbi-1', { sprint_index: 2 })
  })

  it('swaps the stand-in for the real group once the server answers', async () => {
    const { qc, wrapper } = setup()
    qc.setQueryData(['groups', 'sw-1'], [])
    qc.setQueryData(['pbis', 'p-1', 'f-1'], [pbi()])
    const real = group({ system_id: 'g-real', is_implicit: true, name: 'Login form', story_system_id: 'pbi-1', sprint_index: 2 })
    vi.mocked(pbisApi.place).mockResolvedValue({ story: pbi({ group_id: 'g-real' }), group: real })
    // Hold the settle refetch back, so what is read is the swap, not a refetch.
    vi.spyOn(qc, 'invalidateQueries').mockResolvedValue()

    const { result } = renderHook(() => usePlaceStory('p-1'), { wrapper })
    await act(() => result.current.mutateAsync({ pbiId: 'pbi-1', swimlaneId: 'sw-1', featureId: 'f-1', sprintIndex: 2 }))

    expect(qc.getQueryData(['groups', 'sw-1'])).toEqual([real])
    expect(qc.getQueryData<PBI[]>(['pbis', 'p-1', 'f-1'])![0].group_id).toBe('g-real')
  })

  it('takes the card back out and says why when the server refuses', async () => {
    const { qc, wrapper } = setup()
    qc.setQueryData(['groups', 'sw-1'], [])
    qc.setQueryData(['pbis', 'p-1', 'f-1'], [pbi()])
    vi.mocked(pbisApi.place).mockRejectedValue(httpError(422, { error: 'BAD_SPRINT', message: 'That sprint does not exist' }))
    vi.spyOn(qc, 'invalidateQueries').mockResolvedValue()

    const { result } = renderHook(() => usePlaceStory('p-1'), { wrapper })
    act(() => result.current.mutate({ pbiId: 'pbi-1', swimlaneId: 'sw-1', featureId: 'f-1', sprintIndex: 9 }))

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(qc.getQueryData(['groups', 'sw-1'])).toEqual([])
    expect(qc.getQueryData<PBI[]>(['pbis', 'p-1', 'f-1'])![0].group_id).toBeNull()
    expect(toast.error).toHaveBeenCalledWith('That sprint does not exist')
  })

  it('refetches the effort rollups once the drop settles', async () => {
    const { qc, wrapper } = setup()
    vi.mocked(pbisApi.place).mockResolvedValue({ story: pbi(), group: group() })
    const invalidate = vi.spyOn(qc, 'invalidateQueries').mockResolvedValue()

    const { result } = renderHook(() => usePlaceStory('p-1'), { wrapper })
    await act(() => result.current.mutateAsync({ pbiId: 'pbi-1', swimlaneId: 'sw-1', featureId: 'f-1', sprintIndex: 1 }))

    for (const queryKey of [['groups'], ['pbis', 'p-1'], ['sprints'], ['swimlines'], ['pis']]) {
      expect(invalidate).toHaveBeenCalledWith({ queryKey })
    }
  })
})

describe('useMoveGroup', () => {
  it('moves the card at once, and back with a message if the move is refused', async () => {
    const { qc, wrapper } = setup()
    qc.setQueryData(['groups', 'sw-1'], [group({ sprint_index: 0 })])
    const req = deferred<Group>()
    vi.mocked(groupsApi.update).mockReturnValue(req.promise)
    vi.spyOn(qc, 'invalidateQueries').mockResolvedValue()

    const { result } = renderHook(() => useMoveGroup('p-1'), { wrapper })
    act(() => result.current.mutate({ groupId: 'g-1', swimlaneId: 'sw-1', sprintIndex: 3 }))

    await waitFor(() => expect(qc.getQueryData<Group[]>(['groups', 'sw-1'])![0].sprint_index).toBe(3))

    act(() => req.reject(new Error('Network Error')))
    await waitFor(() => expect(qc.getQueryData<Group[]>(['groups', 'sw-1'])![0].sprint_index).toBe(0))
    expect(toast.error).toHaveBeenCalledWith('Could not move the card to that sprint')
  })

  it('adds no toast of its own to a lock conflict — the API client already named the editor', async () => {
    const { qc, wrapper } = setup()
    qc.setQueryData(['groups', 'sw-1'], [group()])
    vi.mocked(groupsApi.update).mockRejectedValue(httpError(409, { locked_by: 'bob' }))
    vi.spyOn(qc, 'invalidateQueries').mockResolvedValue()

    const { result } = renderHook(() => useMoveGroup('p-1'), { wrapper })
    act(() => result.current.mutate({ groupId: 'g-1', swimlaneId: 'sw-1', sprintIndex: 2 }))

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(qc.getQueryData<Group[]>(['groups', 'sw-1'])![0].sprint_index).toBe(0)
    expect(toast.error).not.toHaveBeenCalled()
  })
})

describe('useMoveFeature', () => {
  it('carries the feature and its cards to the new swimlane at once', async () => {
    const { qc, wrapper } = setup()
    qc.setQueryData(['features', 'p-1', 'created_at'], [feature()])
    qc.setQueryData(['groups', 'sw-1'], [group(), group({ system_id: 'g-other', feature_system_id: 'f-2' })])
    qc.setQueryData(['groups', 'sw-2'], [])
    vi.mocked(featuresApi.update).mockReturnValue(new Promise(() => {}))

    const { result } = renderHook(() => useMoveFeature('p-1'), { wrapper })
    act(() => result.current.mutate({ featureId: 'f-1', to: 'swimlane', swimlaneId: 'sw-2', piId: 'pi-1' }))

    await waitFor(() => expect(qc.getQueryData<Feature[]>(['features', 'p-1', 'created_at'])![0].swimlane_id).toBe('sw-2'))
    expect(qc.getQueryData<Group[]>(['groups', 'sw-1'])!.map((g) => g.system_id)).toEqual(['g-other'])
    expect(qc.getQueryData<Group[]>(['groups', 'sw-2'])).toEqual([group({ swimline_id: 'sw-2' })])
    expect(featuresApi.update).toHaveBeenCalledWith('f-1', { swimlane_id: 'sw-2' })
  })

  it('returns a feature to the backlog, freeing its stories from their cards', async () => {
    const { qc, wrapper } = setup()
    qc.setQueryData(['features', 'p-1', 'created_at'], [feature()])
    qc.setQueryData(['groups', 'sw-1'], [group()])
    qc.setQueryData(['pbis', 'p-1', undefined], [pbi({ group_id: 'g-1' })])
    vi.mocked(featuresApi.update).mockReturnValue(new Promise(() => {}))

    const { result } = renderHook(() => useMoveFeature('p-1'), { wrapper })
    act(() => result.current.mutate({ featureId: 'f-1', to: 'backlog' }))

    await waitFor(() =>
      expect(qc.getQueryData<Feature[]>(['features', 'p-1', 'created_at'])![0]).toMatchObject({
        location: 'backlog', swimlane_id: null, pi_id: null,
      }),
    )
    expect(qc.getQueryData(['groups', 'sw-1'])).toEqual([])
    expect(qc.getQueryData<PBI[]>(['pbis', 'p-1', undefined])![0].group_id).toBeNull()
    expect(featuresApi.update).toHaveBeenCalledWith('f-1', { location: 'backlog' })
  })

  it('puts everything back when the move is refused', async () => {
    const { qc, wrapper } = setup()
    qc.setQueryData(['features', 'p-1', 'created_at'], [feature()])
    qc.setQueryData(['groups', 'sw-1'], [group()])
    qc.setQueryData(['groups', 'sw-2'], [])
    vi.mocked(featuresApi.update).mockRejectedValue(httpError(404, { error: 'NOT_FOUND', message: 'Swimline not found' }))
    vi.spyOn(qc, 'invalidateQueries').mockResolvedValue()

    const { result } = renderHook(() => useMoveFeature('p-1'), { wrapper })
    act(() => result.current.mutate({ featureId: 'f-1', to: 'swimlane', swimlaneId: 'sw-2', piId: 'pi-1' }))

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(qc.getQueryData(['features', 'p-1', 'created_at'])).toEqual([feature()])
    expect(qc.getQueryData(['groups', 'sw-1'])).toEqual([group()])
    expect(qc.getQueryData(['groups', 'sw-2'])).toEqual([])
    expect(toast.error).toHaveBeenCalledWith('Swimline not found')
  })
})

describe('useReorderSwimlanes', () => {
  const lane = (id: string) => ({ system_id: id, name: id }) as Swimline

  it('reorders the lanes at once, and back if the server refuses', async () => {
    const { qc, wrapper } = setup()
    qc.setQueryData(['swimlines', 'pi-1'], [lane('a'), lane('b'), lane('c')])
    const req = deferred<Swimline[]>()
    vi.mocked(swimlinesApi.reorder).mockReturnValue(req.promise)
    vi.spyOn(qc, 'invalidateQueries').mockResolvedValue()

    const { result } = renderHook(() => useReorderSwimlanes('p-1', 'pi-1'), { wrapper })
    act(() => result.current.mutate({ swimlineId: 'c', order: ['c', 'a', 'b'] }))

    const ids = () => qc.getQueryData<Swimline[]>(['swimlines', 'pi-1'])!.map((s) => s.system_id)
    await waitFor(() => expect(ids()).toEqual(['c', 'a', 'b']))

    act(() => req.reject(new Error('Network Error')))
    await waitFor(() => expect(ids()).toEqual(['a', 'b', 'c']))
    expect(toast.error).toHaveBeenCalledWith('Could not reorder the swimlanes')
  })
})

describe('useReturnCard', () => {
  it('takes the card off the sprint and frees its stories before the server answers', async () => {
    const { qc, wrapper } = setup()
    qc.setQueryData(['groups', 'sw-1'], [group({ system_id: 'g-1' }), group({ system_id: 'g-2' })])
    qc.setQueryData(['pbis', 'p-1', 'f-1'], [pbi({ group_id: 'g-1' })])
    const req = deferred<unknown>()
    vi.mocked(pbisApi.unplace).mockReturnValue(req.promise as never)

    const { result } = renderHook(() => useReturnCard('p-1'), { wrapper })
    act(() => result.current.mutate({ groupId: 'g-1', swimlaneId: 'sw-1', unplacePbiId: 'pbi-1' }))

    await waitFor(() => expect(qc.getQueryData<Group[]>(['groups', 'sw-1'])!.map((g) => g.system_id)).toEqual(['g-2']))
    expect(qc.getQueryData<PBI[]>(['pbis', 'p-1', 'f-1'])![0].group_id).toBeNull()
    expect(pbisApi.unplace).toHaveBeenCalledWith('pbi-1')
    expect(groupsApi.delete).not.toHaveBeenCalled()
  })

  it('ungroups a card that is not a lone implicit story', async () => {
    const { qc, wrapper } = setup()
    vi.mocked(groupsApi.delete).mockResolvedValue(undefined as never)
    vi.spyOn(qc, 'invalidateQueries').mockResolvedValue()
    const { result } = renderHook(() => useReturnCard('p-1'), { wrapper })
    await act(() => result.current.mutateAsync({ groupId: 'g-1', swimlaneId: 'sw-1', unplacePbiId: null }))
    expect(groupsApi.delete).toHaveBeenCalledWith('g-1')
  })

  it('puts the card back and says why when the server refuses', async () => {
    const { qc, wrapper } = setup()
    qc.setQueryData(['groups', 'sw-1'], [group({ system_id: 'g-1' })])
    qc.setQueryData(['pbis', 'p-1', 'f-1'], [pbi({ group_id: 'g-1' })])
    vi.mocked(groupsApi.delete).mockRejectedValue(httpError(409, { error: 'CLOSED_PI', message: 'This PI is closed' }))
    vi.spyOn(qc, 'invalidateQueries').mockResolvedValue()

    const { result } = renderHook(() => useReturnCard('p-1'), { wrapper })
    act(() => result.current.mutate({ groupId: 'g-1', swimlaneId: 'sw-1', unplacePbiId: null }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('This PI is closed'))
    expect(qc.getQueryData<Group[]>(['groups', 'sw-1'])!.map((g) => g.system_id)).toEqual(['g-1'])
    expect(qc.getQueryData<PBI[]>(['pbis', 'p-1', 'f-1'])![0].group_id).toBe('g-1')
  })
})

describe('useDeleteCard', () => {
  it('takes the card and its stories off the board before the server answers', async () => {
    const { qc, wrapper } = setup()
    qc.setQueryData(['groups', 'sw-1'], [group({ system_id: 'g-1' })])
    qc.setQueryData(['pbis', 'p-1', 'f-1'], [pbi({ group_id: 'g-1' }), pbi({ system_id: 'pbi-2', group_id: null })])
    const req = deferred<unknown>()
    vi.mocked(groupsApi.deleteWithStories).mockReturnValue(req.promise as never)

    const { result } = renderHook(() => useDeleteCard('p-1'), { wrapper })
    act(() => result.current.mutate({ groupId: 'g-1', swimlaneId: 'sw-1' }))

    await waitFor(() => expect(qc.getQueryData<Group[]>(['groups', 'sw-1'])).toEqual([]))
    expect(qc.getQueryData<PBI[]>(['pbis', 'p-1', 'f-1'])!.map((p) => p.system_id)).toEqual(['pbi-2'])
    expect(groupsApi.deleteWithStories).toHaveBeenCalledWith('g-1')
  })

  it('brings the card and its stories back when the server refuses', async () => {
    const { qc, wrapper } = setup()
    qc.setQueryData(['groups', 'sw-1'], [group({ system_id: 'g-1' })])
    qc.setQueryData(['pbis', 'p-1', 'f-1'], [pbi({ group_id: 'g-1' })])
    vi.mocked(groupsApi.deleteWithStories).mockRejectedValue(new Error('Network Error'))
    vi.spyOn(qc, 'invalidateQueries').mockResolvedValue()

    const { result } = renderHook(() => useDeleteCard('p-1'), { wrapper })
    act(() => result.current.mutate({ groupId: 'g-1', swimlaneId: 'sw-1' }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Could not delete the card'))
    expect(qc.getQueryData<Group[]>(['groups', 'sw-1'])).toHaveLength(1)
    expect(qc.getQueryData<PBI[]>(['pbis', 'p-1', 'f-1'])).toHaveLength(1)
  })
})
