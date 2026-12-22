import { vi, describe, it, expect, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createElement } from 'react'
import { useGroupsForSwimline, useGroupsForSwimlines } from '../useSwimlinesAndGroups'
import * as groupsService from '@/services/groups'
import type { Group } from '@/types'

vi.mock('@/services/groups')
const mockGroups = vi.mocked(groupsService.groupsApi)

const group = (system_id: string, swimline_id: string): Group => ({ system_id, swimline_id } as Group)

function makeWrapper() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } })
  return {
    qc,
    wrapper: ({ children }: { children: React.ReactNode }) => createElement(QueryClientProvider, { client: qc }, children),
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mockGroups.list = vi.fn((swimlaneId: string) => Promise.resolve([group(`g-${swimlaneId}`, swimlaneId)]))
})

describe('useGroupsForSwimlines', () => {
  it('joins the groups of every lane, in lane order', async () => {
    const { wrapper } = makeWrapper()
    const { result } = renderHook(() => useGroupsForSwimlines(['sw-1', 'sw-2']), { wrapper })
    expect(result.current).toEqual([])
    await waitFor(() => expect(result.current.map((g) => g.system_id)).toEqual(['g-sw-1', 'g-sw-2']))
  })

  it('shares each lane’s query with the lane itself: nothing is fetched twice', async () => {
    const { wrapper } = makeWrapper()
    const { result } = renderHook(
      () => ({ lane: useGroupsForSwimline('sw-1'), all: useGroupsForSwimlines(['sw-1', 'sw-2']) }),
      { wrapper },
    )
    await waitFor(() => expect(result.current.all).toHaveLength(2))
    expect(result.current.lane.data).toEqual([group('g-sw-1', 'sw-1')])
    expect(mockGroups.list).toHaveBeenCalledTimes(2)
    expect(mockGroups.list.mock.calls.map(([id]) => id).sort()).toEqual(['sw-1', 'sw-2'])
  })

  it('hands out the same array until a lane’s list changes', async () => {
    const { qc, wrapper } = makeWrapper()
    const ids = ['sw-1', 'sw-2']
    const { result, rerender } = renderHook(() => useGroupsForSwimlines(ids), { wrapper })
    await waitFor(() => expect(result.current).toHaveLength(2))
    const first = result.current
    rerender()
    expect(result.current).toBe(first)

    mockGroups.list = vi.fn().mockResolvedValue([])
    await qc.invalidateQueries({ queryKey: ['groups', 'sw-2'] })
    await waitFor(() => expect(result.current.map((g) => g.system_id)).toEqual(['g-sw-1']))
  })

  it('is empty for a PI with no lanes', () => {
    const { wrapper } = makeWrapper()
    expect(renderHook(() => useGroupsForSwimlines([]), { wrapper }).result.current).toEqual([])
    expect(mockGroups.list).not.toHaveBeenCalled()
  })
})
