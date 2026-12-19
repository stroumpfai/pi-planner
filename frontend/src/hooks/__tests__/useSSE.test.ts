import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createElement } from 'react'
import { GRACE_MS, RETRY_MS, WATCHDOG_MS, useSSE, useTeamSSE } from '../useSSE'
import { useToastStore } from '@/stores/toastStore'
import { useAuthStore } from '@/stores/authStore'
import { useLiveConnectionStore } from '@/stores/liveConnectionStore'

// ── Mock EventSource ───────────────────────────────────────────────────────────

class MockEventSource {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSED = 2
  static instance: MockEventSource | null = null // NOSONAR
  static created = 0 // NOSONAR
  onopen: (() => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  onerror: (() => void) | null = null
  readyState = MockEventSource.CONNECTING
  readonly url: string
  private readonly listeners: Record<string, Array<() => void>> = {}

  constructor(url: string) {
    this.url = url
    MockEventSource.instance = this
    MockEventSource.created++
  }

  addEventListener(type: string, listener: () => void) {
    this.listeners[type] ??= []
    this.listeners[type].push(listener)
  }

  close() {
    this.readyState = MockEventSource.CLOSED
    if (MockEventSource.instance === this) MockEventSource.instance = null
  }

  open() {
    this.readyState = MockEventSource.OPEN
    this.onopen?.()
  }

  /** The connection dropped; `gaveUp` is the browser no longer retrying by itself. */
  fail(gaveUp = false) {
    this.readyState = gaveUp ? MockEventSource.CLOSED : MockEventSource.CONNECTING
    this.onerror?.()
  }

  ping() {
    for (const listener of this.listeners.ping ?? []) listener()
  }

  emit(type: string, data?: Record<string, unknown>) {
    this.onmessage?.({ data: JSON.stringify({ type, ...(data ? { data } : {}) }) })
  }
}

// ── Helpers ────────────────────────────────────────────────────────────────────

function makeWrapper() {
  const qc = new QueryClient()
  return {
    qc,
    wrapper: ({ children }: { children: React.ReactNode }) =>
      createElement(QueryClientProvider, { client: qc }, children),
  }
}

beforeEach(() => {
  MockEventSource.instance = null
  MockEventSource.created = 0
  useLiveConnectionStore.setState({ down: {} })
  vi.stubGlobal('EventSource', MockEventSource)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

// ── Tests ──────────────────────────────────────────────────────────────────────

describe('useSSE', () => {
  it('constructs EventSource with the correct URL when projectId is provided', () => {
    const { wrapper } = makeWrapper()
    renderHook(() => useSSE('p-1'), { wrapper })
    expect(MockEventSource.instance?.url).toBe('/api/v1/projects/p-1/events')
  })

  it('does not construct EventSource when projectId is null', () => {
    const { wrapper } = makeWrapper()
    renderHook(() => useSSE(null), { wrapper })
    expect(MockEventSource.instance).toBeNull()
  })

  it('closes EventSource on unmount', () => {
    const { wrapper } = makeWrapper()
    const { unmount } = renderHook(() => useSSE('p-1'), { wrapper })
    expect(MockEventSource.instance).not.toBeNull()
    unmount()
    expect(MockEventSource.instance).toBeNull()
  })

  it('feature:created event invalidates features and pis queries', () => {
    const { qc, wrapper } = makeWrapper()
    vi.spyOn(qc, 'invalidateQueries')
    renderHook(() => useSSE('p-1'), { wrapper })
    MockEventSource.instance!.emit('feature:created')
    expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['features', 'p-1'] })
    expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['pis'] })
  })

  it('pbi:created event invalidates pbis and features queries', () => {
    const { qc, wrapper } = makeWrapper()
    vi.spyOn(qc, 'invalidateQueries')
    renderHook(() => useSSE('p-1'), { wrapper })
    MockEventSource.instance!.emit('pbi:created')
    expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['pbis', 'p-1'] })
    expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['features', 'p-1'] })
  })

  it('pi:state_changed event invalidates pis query', () => {
    const { qc, wrapper } = makeWrapper()
    vi.spyOn(qc, 'invalidateQueries')
    renderHook(() => useSSE('p-1'), { wrapper })
    MockEventSource.instance!.emit('pi:state_changed')
    expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['pis', 'p-1'] })
  })

  it('edit-lock:acquired event invalidates editLock query', () => {
    const { qc, wrapper } = makeWrapper()
    vi.spyOn(qc, 'invalidateQueries')
    renderHook(() => useSSE('p-1'), { wrapper })
    MockEventSource.instance!.emit('edit-lock:acquired')
    expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['editLock', 'p-1'] })
  })

  it('group:created event uses predicate to invalidate groups and also invalidates pis', () => {
    const { qc, wrapper } = makeWrapper()
    vi.spyOn(qc, 'invalidateQueries')
    renderHook(() => useSSE('p-1'), { wrapper })
    MockEventSource.instance!.emit('group:created')
    expect(qc.invalidateQueries).toHaveBeenCalledWith(
      expect.objectContaining({ predicate: expect.any(Function) }),
    )
    expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['pis'] })
  })

  it('swimline:reordered event uses predicate to invalidate swimlines', () => {
    const { qc, wrapper } = makeWrapper()
    vi.spyOn(qc, 'invalidateQueries')
    renderHook(() => useSSE('p-1'), { wrapper })
    MockEventSource.instance!.emit('swimline:reordered')
    expect(qc.invalidateQueries).toHaveBeenCalledWith(
      expect.objectContaining({ predicate: expect.any(Function) }),
    )
  })

  it('sprint:capacity_changed event invalidates sprints, swimlines, and pis', () => {
    const { qc, wrapper } = makeWrapper()
    vi.spyOn(qc, 'invalidateQueries')
    renderHook(() => useSSE('p-1'), { wrapper })
    MockEventSource.instance!.emit('sprint:capacity_changed')
    expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['pis'] })
  })

  it('pi:sprints_changed refreshes the sprints, the groups and the PI', () => {
    // Another tab added or removed a sprint: the board's columns, and the groups
    // a removal unscheduled, are stale for everyone watching.
    const { qc, wrapper } = makeWrapper()
    vi.spyOn(qc, 'invalidateQueries')
    renderHook(() => useSSE('p-1'), { wrapper })
    MockEventSource.instance!.emit('pi:sprints_changed', { pi_id: 'pi-1' })
    const predicates = vi.mocked(qc.invalidateQueries).mock.calls
      .map(([filters]) => filters?.predicate)
      .filter((p): p is NonNullable<typeof p> => !!p)
    const hits = (key: string) => predicates.some((p) => p({ queryKey: [key] } as never))
    expect(hits('sprints')).toBe(true)
    expect(hits('groups')).toBe(true)
    expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['pis'] })
  })

  it('sprint:available:pushed refreshes the numbers and the staleness badges', () => {
    // A push moves what every watcher sees, not only the pusher's own screen.
    const { qc, wrapper } = makeWrapper()
    vi.spyOn(qc, 'invalidateQueries')
    renderHook(() => useSSE('p-1'), { wrapper })
    MockEventSource.instance!.emit('sprint:available:pushed')
    expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['pis'] })
    expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['teamCapacityStatus'] })
  })

  it('project:updated event invalidates projects query', () => {
    const { qc, wrapper } = makeWrapper()
    vi.spyOn(qc, 'invalidateQueries')
    renderHook(() => useSSE('p-1'), { wrapper })
    MockEventSource.instance!.emit('project:updated')
    expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['projects'] })
  })

  it('onerror handler is registered and callable without throwing', () => {
    const { wrapper } = makeWrapper()
    renderHook(() => useSSE('p-1'), { wrapper })
    expect(() => {
      MockEventSource.instance!.onerror?.()
    }).not.toThrow()
  })

  it('ignores malformed (non-JSON) SSE messages without throwing', () => {
    const { wrapper } = makeWrapper()
    renderHook(() => useSSE('p-1'), { wrapper })
    expect(() => {
      MockEventSource.instance!.onmessage?.({ data: 'not-json' })
    }).not.toThrow()
  })

  it('project:restored event broadly invalidates project-scoped queries and shows a toast', () => {
    const { qc, wrapper } = makeWrapper()
    vi.spyOn(qc, 'invalidateQueries')
    renderHook(() => useSSE('p-1'), { wrapper })
    MockEventSource.instance!.emit('project:restored', {
      system_id: 'p-1',
      snapshot_id: 'snap-1',
      snapshot_name: 'Before refactor',
      safety_snapshot_id: 'snap-2',
    })

    expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['projects'] })
    expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['features', 'p-1'] })
    expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['pbis', 'p-1'] })
    expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['pis', 'p-1'] })
    expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['snapshots', 'p-1'] })
    expect(qc.invalidateQueries).toHaveBeenCalledWith(
      expect.objectContaining({ predicate: expect.any(Function) }),
    )

    expect(useToastStore.getState().toasts.some((t) => t.message === 'Project restored from a snapshot')).toBe(true)
  })

  // ── Import ───────────────────────────────────────────────────────────────────

  it('import:completed refetches everything an import could have touched', () => {
    const { qc, wrapper } = makeWrapper()
    vi.spyOn(qc, 'invalidateQueries')
    renderHook(() => useSSE('p-1'), { wrapper })
    MockEventSource.instance!.emit('import:completed', { actor: 'someone-else', created: 3, updated: 1, removed: 0 })

    for (const queryKey of [['projects'], ['features', 'p-1'], ['pbis', 'p-1'], ['pis', 'p-1'], ['states', 'p-1']]) {
      expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey })
    }
    expect(qc.invalidateQueries).toHaveBeenCalledWith(
      expect.objectContaining({ predicate: expect.any(Function) }),
    )
  })

  it('import:completed tells a reader who changed the board under them', () => {
    useAuthStore.setState({ user: { username: 'watcher' } as never })
    const { wrapper } = makeWrapper()
    renderHook(() => useSSE('p-1'), { wrapper })
    MockEventSource.instance!.emit('import:completed', { actor: 'importer', created: 3, updated: 0, removed: 0 })

    expect(useToastStore.getState().toasts.some((t) => t.message.includes('importer'))).toBe(true)
  })

  it('import:completed says nothing to the person who ran the import', () => {
    useAuthStore.setState({ user: { username: 'importer' } as never })
    useToastStore.setState({ toasts: [] })
    const { wrapper } = makeWrapper()
    renderHook(() => useSSE('p-1'), { wrapper })
    MockEventSource.instance!.emit('import:completed', { actor: 'importer', created: 3, updated: 0, removed: 0 })

    expect(useToastStore.getState().toasts).toHaveLength(0)
  })
})


describe('useTeamSSE', () => {
  it('subscribes to the team channel, not a project one', () => {
    const { wrapper } = makeWrapper()
    renderHook(() => useTeamSSE('t-1'), { wrapper })
    expect(MockEventSource.instance?.url).toBe('/api/v1/teams/t-1/events')
  })

  it('does not construct EventSource when teamId is null', () => {
    const { wrapper } = makeWrapper()
    renderHook(() => useTeamSSE(null), { wrapper })
    expect(MockEventSource.instance).toBeNull()
  })

  it('a team event invalidates the team queries', () => {
    const { qc, wrapper } = makeWrapper()
    const spy = vi.spyOn(qc, 'invalidateQueries')
    renderHook(() => useTeamSSE('t-1'), { wrapper })

    MockEventSource.instance!.emit('team:updated')
    expect(spy).toHaveBeenCalledWith({ queryKey: ['teams'] })
    expect(spy).toHaveBeenCalledWith({ queryKey: ['team', 't-1'] })
  })

  it('ignores events from outside the team aggregate', () => {
    const { qc, wrapper } = makeWrapper()
    const spy = vi.spyOn(qc, 'invalidateQueries')
    renderHook(() => useTeamSSE('t-1'), { wrapper })

    MockEventSource.instance!.emit('sprint:capacity_changed')
    expect(spy).not.toHaveBeenCalled()
  })
})

describe('keeping the live connection (UX backlog #7)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    useToastStore.setState({ toasts: [] })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const down = () => Object.keys(useLiveConnectionStore.getState().down).length > 0
  const tick = (ms: number) => act(() => { vi.advanceTimersByTime(ms) })

  function connected() {
    const { qc, wrapper } = makeWrapper()
    const invalidate = vi.spyOn(qc, 'invalidateQueries')
    const hook = renderHook(() => useSSE('p-1'), { wrapper })
    act(() => MockEventSource.instance!.open())
    invalidate.mockClear()
    return { invalidate, hook }
  }

  it('lets a short blip pass without a word', () => {
    connected()
    act(() => MockEventSource.instance!.fail())
    tick(GRACE_MS - 1)
    act(() => MockEventSource.instance!.open())
    tick(GRACE_MS)
    expect(down()).toBe(false)
    expect(useToastStore.getState().toasts).toEqual([])
  })

  it('says so when the stream stays down, and says when it is back', () => {
    connected()
    act(() => MockEventSource.instance!.fail())
    tick(GRACE_MS)
    expect(down()).toBe(true)

    act(() => MockEventSource.instance!.open())
    expect(down()).toBe(false)
    expect(useToastStore.getState().toasts.map((t) => t.message)).toEqual([
      'Live updates are back — the page is up to date',
    ])
  })

  it('refetches the project on every reconnect, since events in the gap are lost', () => {
    const { invalidate } = connected()
    act(() => MockEventSource.instance!.fail())
    act(() => MockEventSource.instance!.open())
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['features', 'p-1'] })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['editLock', 'p-1'] })
  })

  it('does not refetch on the first connect — the page has just loaded it', () => {
    const { qc, wrapper } = makeWrapper()
    const invalidate = vi.spyOn(qc, 'invalidateQueries')
    renderHook(() => useSSE('p-1'), { wrapper })
    act(() => MockEventSource.instance!.open())
    expect(invalidate).not.toHaveBeenCalled()
  })

  it('reopens a stream the browser gave up on, backing off', () => {
    connected()
    act(() => MockEventSource.instance!.fail(true))
    expect(MockEventSource.created).toBe(1)
    tick(RETRY_MS[0])
    expect(MockEventSource.created).toBe(2)
    act(() => MockEventSource.instance!.fail(true))
    tick(RETRY_MS[0])
    expect(MockEventSource.created).toBe(2)
    tick(RETRY_MS[1] - RETRY_MS[0])
    expect(MockEventSource.created).toBe(3)
  })

  it('takes a silent stream for dead, and reopens it', () => {
    connected()
    tick(WATCHDOG_MS - 1_000)
    act(() => MockEventSource.instance!.ping())
    tick(WATCHDOG_MS - 1_000)
    expect(MockEventSource.created).toBe(1)

    tick(1_000)
    expect(MockEventSource.instance).toBeNull()
    tick(RETRY_MS[0])
    expect(MockEventSource.created).toBe(2)
  })

  it('retries at once when the browser is back online', () => {
    connected()
    act(() => MockEventSource.instance!.fail(true))
    act(() => { window.dispatchEvent(new Event('online')) })
    expect(MockEventSource.created).toBe(2)
  })

  it('refetches the whole team on a team stream reconnect', () => {
    const { qc, wrapper } = makeWrapper()
    const invalidate = vi.spyOn(qc, 'invalidateQueries')
    renderHook(() => useTeamSSE('t-1'), { wrapper })
    act(() => MockEventSource.instance!.open())
    act(() => MockEventSource.instance!.fail())
    act(() => MockEventSource.instance!.open())
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['teamMembers', 't-1'] })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['teamCapacity', 't-1'] })
  })

  it('clears its mark when the page stops watching', () => {
    const { hook } = connected()
    act(() => MockEventSource.instance!.fail())
    tick(GRACE_MS)
    hook.unmount()
    expect(down()).toBe(false)
  })
})

