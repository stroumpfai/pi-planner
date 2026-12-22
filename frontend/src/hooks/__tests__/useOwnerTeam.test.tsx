import { describe, expect, it, vi, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { useOwnerLookup, useOwnerTeam } from '@/hooks/useOwnerTeam'
import type { Feature, ProjectTeam } from '@/types'

const data = vi.hoisted(() => ({
  teams: undefined as ProjectTeam[] | undefined,
  features: undefined as Feature[] | undefined,
}))
vi.mock('@/hooks/useProjectTeams', () => ({ useProjectTeams: () => ({ data: data.teams }) }))
vi.mock('@/hooks/useFeatures', () => ({ useFeatures: () => ({ data: data.features }) }))

const team = (team_id: string, name: string, color: string, is_default = false): ProjectTeam =>
  ({ team_id, name, color, is_default, available_source: 'manual' })

const BOREALIS = team('t-b', 'Borealis', 'teal')
const CASSINI = team('t-c', 'Cassini', 'orange', true)
const feature = (system_id: string, team_id: string | null): Feature =>
  ({ system_id, team_id, title: system_id } as Feature)

beforeEach(() => {
  data.teams = [BOREALIS, CASSINI]
  data.features = [feature('f-own', 't-b'), feature('f-none', null)]
})

describe('useOwnerTeam', () => {
  it("is the item's own team first", () => {
    const { result } = renderHook(() => useOwnerTeam('p-1', { team_id: 't-b' }, 'f-none'))
    expect(result.current).toBe(BOREALIS)
  })

  it("is the feature's team for a story with none of its own", () => {
    const { result } = renderHook(() => useOwnerTeam('p-1', { team_id: null }, 'f-own'))
    expect(result.current).toBe(BOREALIS)
  })

  it("is the project's default team when neither the item nor its feature has one", () => {
    expect(renderHook(() => useOwnerTeam('p-1', { team_id: null }, 'f-none')).result.current).toBe(CASSINI)
    expect(renderHook(() => useOwnerTeam('p-1', feature('f-none', null))).result.current).toBe(CASSINI)
  })

  it('is null with no default team, on a project no team serves, and while the teams load', () => {
    data.teams = [BOREALIS]
    expect(renderHook(() => useOwnerTeam('p-1', {}, 'f-none')).result.current).toBeNull()
    data.teams = []
    expect(renderHook(() => useOwnerTeam('p-1', { team_id: 't-b' })).result.current).toBeNull()
    data.teams = undefined
    expect(renderHook(() => useOwnerTeam('p-1', { team_id: 't-b' })).result.current).toBeNull()
  })

  it('is null for a team that does not serve the project', () => {
    expect(renderHook(() => useOwnerTeam('p-1', { team_id: 't-gone' })).result.current).toBeNull()
  })

  it('follows the default team while the features load', () => {
    data.features = undefined
    expect(renderHook(() => useOwnerTeam('p-1', {}, 'f-own')).result.current).toBe(CASSINI)
  })

  it('keeps one lookup while the data is the same arrays', () => {
    const { result, rerender } = renderHook(() => useOwnerLookup('p-1'))
    const first = result.current
    rerender()
    expect(result.current).toBe(first)
    data.features = [feature('f-own', 't-c')]
    rerender()
    expect(result.current).not.toBe(first)
    expect(result.current.ownerOf({}, 'f-own')).toBe(CASSINI)
  })
})
