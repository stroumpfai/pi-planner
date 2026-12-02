import { act, renderHook } from '@testing-library/react'
import { useBoardFind } from '../useBoardFind'
import { useBoardFindStore } from '@/stores/boardFindStore'
import { useSwimlaneCollapseStore } from '@/stores/swimlaneCollapseStore'
import type { Feature } from '@/types'

const feature = (system_id: string, title: string, swimlane_id: string): Feature => ({
  system_id, id: null, title, swimlane_id, location: 'pi', pi_id: 'pi-1',
  description: null, effort: 0, continued_from_feature_id: null, state_id: null,
  project_id: 'p-1', created_at: '2026-01-01T00:00:00Z', modified_at: '2026-01-01T00:00:00Z',
} as Feature)

const lanes = ['lane-1', 'lane-2']
const features = [feature('a', 'Auth login', 'lane-1'), feature('b', 'Billing', 'lane-1'), feature('c', 'Auth tokens', 'lane-2')]

beforeEach(() => {
  useBoardFindStore.getState().clear()
  useSwimlaneCollapseStore.setState({ collapsed: {} })
})

describe('useBoardFind', () => {
  it('makes the first match current as soon as something is typed', () => {
    const { result } = renderHook(() => useBoardFind('pi-1', lanes, features))
    act(() => result.current.setQuery('auth'))
    expect(result.current.matchCount).toBe(2)
    expect(useBoardFindStore.getState().activeId).toBe('a')
  })

  it('steps through the matches and wraps round both ways', () => {
    const { result } = renderHook(() => useBoardFind('pi-1', lanes, features))
    act(() => result.current.setQuery('auth'))
    act(() => result.current.step(1))
    expect(useBoardFindStore.getState().activeId).toBe('c')
    act(() => result.current.step(1))
    expect(useBoardFindStore.getState().activeId).toBe('a')
    act(() => result.current.step(-1))
    expect(useBoardFindStore.getState().activeId).toBe('c')
  })

  it('moves one match per step even when steps come faster than renders', () => {
    const { result } = renderHook(() => useBoardFind('pi-1', lanes, features))
    act(() => result.current.setQuery('auth'))
    const { step } = result.current
    act(() => { step(1); step(1) })
    expect(useBoardFindStore.getState().activeId).toBe('a')
  })

  it('opens the collapsed lane the current match is in, and only that one', () => {
    useSwimlaneCollapseStore.setState({ collapsed: { 'pi-1:lane-1': true, 'pi-1:lane-2': true } })
    const { result } = renderHook(() => useBoardFind('pi-1', lanes, features))
    act(() => result.current.setQuery('tokens'))
    const { isCollapsed } = useSwimlaneCollapseStore.getState()
    expect(isCollapsed('pi-1', 'lane-2')).toBe(false)
    expect(isCollapsed('pi-1', 'lane-1')).toBe(true)
  })

  it('starts empty and closed on another PI', () => {
    const { result, rerender } = renderHook(({ piId }) => useBoardFind(piId, lanes, features), { initialProps: { piId: 'pi-1' } })
    act(() => { result.current.setOpen(true); result.current.setQuery('auth') })
    rerender({ piId: 'pi-2' })
    expect(useBoardFindStore.getState()).toMatchObject({ open: false, query: '' })
  })

  it('empties the find when the box is closed, so nothing stays dimmed', () => {
    const { result } = renderHook(() => useBoardFind('pi-1', lanes, features))
    act(() => { result.current.setOpen(true); result.current.setQuery('auth') })
    expect(result.current.matchCount).toBe(2)
    act(() => result.current.close())
    expect(result.current).toMatchObject({ open: false, query: '', matchCount: 0 })
    expect(useBoardFindStore.getState().activeId).toBeNull()
  })
})
