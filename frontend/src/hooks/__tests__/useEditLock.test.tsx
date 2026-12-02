import { vi, describe, it, expect, beforeEach } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createElement } from 'react'
import {
  useAcquireEditLock,
  useEditLock,
  useEditMode,
  useKeepaliveEditLock,
  useLockFreedNotice,
  useLockHeartbeat,
  useReleaseEditLock,
  EXPIRY_WARNING_MS,
  HEARTBEAT_MS,
  msUntilExpiry,
} from '../useEditLock'
import * as editLockService from '@/services/editLock'
import { useAuthStore } from '@/stores/authStore'
import { toast } from '@/stores/toastStore'
import type { EditLock, User } from '@/types'

vi.mock('@/services/editLock')
const mockLock = vi.mocked(editLockService.editLockApi)

function makeWrapper() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return {
    qc,
    wrapper: ({ children }: { children: React.ReactNode }) =>
      createElement(QueryClientProvider, { client: qc }, children),
  }
}

const unlocked: EditLock = { project_id: '', is_locked: false, locked_by_username: null, locked_at: null, expires_at: null }
const heldByBob: EditLock = {
  project_id: 'p-1',
  is_locked: true,
  locked_by_username: 'bob',
  locked_at: '2026-08-24T18:00:00+00:00',
  expires_at: '2026-08-24T18:30:00+00:00',
}

beforeEach(() => {
  vi.clearAllMocks()
  useAuthStore.setState({ user: null, isEditing: false })
})

describe('useEditLock', () => {
  it('fetches the lock status for a project', async () => {
    mockLock.get = vi.fn().mockResolvedValue(heldByBob)
    const { wrapper } = makeWrapper()
    const { result } = renderHook(() => useEditLock('p-1'), { wrapper })

    await waitFor(() => expect(result.current.data).toEqual(heldByBob))
    expect(mockLock.get).toHaveBeenCalledWith('p-1')
  })

  it('does not fetch when there is no active project', () => {
    mockLock.get = vi.fn().mockResolvedValue(unlocked)
    const { wrapper } = makeWrapper()
    renderHook(() => useEditLock(''), { wrapper })
    expect(mockLock.get).not.toHaveBeenCalled()
  })
})

describe('useAcquireEditLock', () => {
  it('turns on edit mode and refreshes the lock status', async () => {
    mockLock.acquire = vi.fn().mockResolvedValue({ ...heldByBob, locked_by_username: 'alice' })
    const { qc, wrapper } = makeWrapper()
    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries')
    const { result } = renderHook(() => useAcquireEditLock('p-1'), { wrapper })

    await act(async () => {
      await result.current.mutateAsync()
    })

    expect(mockLock.acquire).toHaveBeenCalledWith('p-1')
    expect(useAuthStore.getState().isEditing).toBe(true)
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['editLock', 'p-1'] })
  })

  it('leaves edit mode off when the lock is already held (409)', async () => {
    // The single-writer rule is enforced server-side. If isEditing flipped on a
    // rejected acquire the UI would hand out write controls the API will refuse.
    mockLock.acquire = vi.fn().mockRejectedValue(new Error('Already locked'))
    const { wrapper } = makeWrapper()
    const { result } = renderHook(() => useAcquireEditLock('p-1'), { wrapper })

    await act(async () => {
      await expect(result.current.mutateAsync()).rejects.toThrow('Already locked')
    })

    expect(useAuthStore.getState().isEditing).toBe(false)
  })
})

describe('useReleaseEditLock', () => {
  it('turns off edit mode and refreshes the lock status', async () => {
    useAuthStore.setState({ isEditing: true })
    mockLock.release = vi.fn().mockResolvedValue(undefined)
    const { qc, wrapper } = makeWrapper()
    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries')
    const { result } = renderHook(() => useReleaseEditLock('p-1'), { wrapper })

    await act(async () => {
      await result.current.mutateAsync()
    })

    expect(mockLock.release).toHaveBeenCalledWith('p-1')
    expect(useAuthStore.getState().isEditing).toBe(false)
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['editLock', 'p-1'] })
  })

  it('keeps edit mode on when the release request fails', async () => {
    useAuthStore.setState({ isEditing: true })
    mockLock.release = vi.fn().mockRejectedValue(new Error('network down'))
    const { wrapper } = makeWrapper()
    const { result } = renderHook(() => useReleaseEditLock('p-1'), { wrapper })

    await act(async () => {
      await expect(result.current.mutateAsync()).rejects.toThrow('network down')
    })

    expect(useAuthStore.getState().isEditing).toBe(true)
  })
})

describe('useKeepaliveEditLock', () => {
  it('extends the lock', async () => {
    mockLock.keepalive = vi.fn().mockResolvedValue(heldByBob)
    const { wrapper } = makeWrapper()
    const { result } = renderHook(() => useKeepaliveEditLock('p-1'), { wrapper })

    await act(async () => {
      await result.current.mutateAsync()
    })

    expect(mockLock.keepalive).toHaveBeenCalledWith('p-1')
  })

  it('re-reads the lock when a beat is refused, so the tab can leave edit mode', async () => {
    // A refused beat means the lock ended (released in another tab, or timed out).
    // Re-reading it is what lets useEditMode notice; mutateAsync still rejects.
    mockLock.keepalive = vi.fn().mockRejectedValue(new Error('lock expired'))
    const { qc, wrapper } = makeWrapper()
    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries')
    const { result } = renderHook(() => useKeepaliveEditLock('p-1'), { wrapper })

    await act(async () => {
      await expect(result.current.mutateAsync()).rejects.toThrow('lock expired')
    })
    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['editLock', 'p-1'] })
  })
})

describe('useEditMode — edit mode follows the lock', () => {
  const stamps = { created_at: '2026-08-10T09:00:00+00:00', last_login_at: null, password_changed_at: null }
  const alice: User = { username: 'alice', display_name: null, role: 'editor', ...stamps }
  const heldByAlice = { ...heldByBob, locked_by_username: 'alice' }

  beforeEach(() => {
    useAuthStore.setState({ user: alice, isEditing: false })
    vi.spyOn(toast, 'info')
  })

  it('starts editing in a tab opened on a project whose lock you hold', async () => {
    mockLock.get = vi.fn().mockResolvedValue(heldByAlice)
    const { wrapper } = makeWrapper()
    renderHook(() => useEditMode('p-1'), { wrapper })
    await waitFor(() => expect(useAuthStore.getState().isEditing).toBe(true))
    expect(toast.info).not.toHaveBeenCalled()
  })

  it('stays read-only when someone else holds the lock', async () => {
    mockLock.get = vi.fn().mockResolvedValue(heldByBob)
    const { wrapper } = makeWrapper()
    renderHook(() => useEditMode('p-1'), { wrapper })
    await waitFor(() => expect(mockLock.get).toHaveBeenCalled())
    expect(useAuthStore.getState().isEditing).toBe(false)
  })

  it("leaves edit mode on moving to another project: A's lock is not B's", async () => {
    mockLock.get = vi.fn((id: string) => Promise.resolve(id === 'p-1' ? heldByAlice : unlocked))
    const { wrapper } = makeWrapper()
    const { rerender } = renderHook(({ id }) => useEditMode(id), { wrapper, initialProps: { id: 'p-1' } })
    await waitFor(() => expect(useAuthStore.getState().isEditing).toBe(true))

    rerender({ id: 'p-2' })
    expect(useAuthStore.getState().isEditing).toBe(false)
    await waitFor(() => expect(mockLock.get).toHaveBeenCalledWith('p-2'))
    expect(useAuthStore.getState().isEditing).toBe(false)
    expect(toast.info).not.toHaveBeenCalled()
  })

  it('leaves edit mode, and says so, when the lock is released elsewhere or expires', async () => {
    mockLock.get = vi.fn().mockResolvedValue(heldByAlice)
    const { qc, wrapper } = makeWrapper()
    renderHook(() => useEditMode('p-1'), { wrapper })
    await waitFor(() => expect(useAuthStore.getState().isEditing).toBe(true))

    mockLock.get = vi.fn().mockResolvedValue(unlocked)
    await act(async () => {
      await qc.invalidateQueries({ queryKey: ['editLock', 'p-1'] })
    })
    await waitFor(() => expect(useAuthStore.getState().isEditing).toBe(false))
    expect(toast.info).toHaveBeenCalledWith(expect.stringMatching(/edit mode ended/i))
  })

  it('says nothing when this tab released the lock itself', async () => {
    mockLock.get = vi.fn().mockResolvedValue(heldByAlice)
    mockLock.release = vi.fn().mockResolvedValue(undefined)
    const { wrapper } = makeWrapper()
    const { result } = renderHook(
      () => {
        useEditMode('p-1')
        return useReleaseEditLock('p-1')
      },
      { wrapper },
    )
    await waitFor(() => expect(useAuthStore.getState().isEditing).toBe(true))

    mockLock.get = vi.fn().mockResolvedValue(unlocked)
    await act(async () => {
      await result.current.mutateAsync()
    })
    expect(useAuthStore.getState().isEditing).toBe(false)
    expect(toast.info).not.toHaveBeenCalled()
  })
})

describe('useLockHeartbeat — the lock lasts while the editor is active (ADR 0018)', () => {
  /** A live lock of ours, expiring `inMs` from the (fake) now. */
  const ourLock = (inMs: number): EditLock => ({
    project_id: 'p-1',
    is_locked: true,
    locked_by_username: 'alice',
    locked_at: new Date(Date.now() - 60_000).toISOString(),
    expires_at: new Date(Date.now() + inMs).toISOString(),
  })
  // A beat counts input *after* the last one, so let a moment pass before each touch.
  /** Let fake time pass, and the mutations it starts reach their mutationFn. */
  const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
  const touch = async () => {
    await wait(10_000)
    await act(async () => { window.dispatchEvent(new Event('pointerdown')) })
    await wait(0)
  }

  function mount(isEditing: boolean, lock: EditLock = ourLock(30 * 60_000)) {
    mockLock.get = vi.fn().mockResolvedValue(lock)
    mockLock.keepalive = vi.fn().mockResolvedValue(lock)
    const { qc, wrapper } = makeWrapper()
    qc.setQueryData(['editLock', 'p-1'], lock)
    return renderHook(({ editing }) => useLockHeartbeat('p-1', editing), {
      wrapper,
      initialProps: { editing: isEditing },
    })
  }

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('beats once a minute while the editor keeps working', async () => {
    mount(true)
    for (let minute = 1; minute <= 3; minute++) {
      await touch()
      await wait(HEARTBEAT_MS - 10_000)
      expect(mockLock.keepalive).toHaveBeenCalledTimes(minute)
    }
  })

  it('stops beating while nobody touches the tab, so the lock can lapse', async () => {
    // The fault this fixes: a tab left open beat forever, holding the project overnight.
    mount(true)
    await wait(10 * HEARTBEAT_MS)
    expect(mockLock.keepalive).not.toHaveBeenCalled()
  })

  it('beats again on the next tick after the editor comes back', async () => {
    mount(true)
    await wait(5 * HEARTBEAT_MS)
    await touch()
    await wait(HEARTBEAT_MS - 10_000)
    expect(mockLock.keepalive).toHaveBeenCalledOnce()
  })

  it('beats at once on input in the last minutes before expiry', async () => {
    // Waiting for the next tick could take a minute — longer than the lock has left.
    mount(true, ourLock(EXPIRY_WARNING_MS - 30_000))
    await touch()
    expect(mockLock.keepalive).toHaveBeenCalledOnce()
  })

  it('never beats outside edit mode, however busy the tab', async () => {
    mount(false)
    await touch()
    await wait(5 * HEARTBEAT_MS)
    expect(mockLock.keepalive).not.toHaveBeenCalled()
  })

  it('stops beating once editing ends', async () => {
    const { rerender } = mount(true)
    rerender({ editing: false })
    await touch()
    await wait(5 * HEARTBEAT_MS)
    expect(mockLock.keepalive).not.toHaveBeenCalled()
  })

  it("keeps its minute across the re-renders useEditLock's 30s poll causes", async () => {
    // Regression: depending on the mutation object restarted the interval on every
    // render, so a poll more often than once a minute meant it never fired.
    const { rerender } = mount(true)
    for (let i = 0; i < 4; i++) {
      await touch()
      await wait(HEARTBEAT_MS / 2 - 10_000)
      rerender({ editing: true })
    }
    expect(mockLock.keepalive).toHaveBeenCalledTimes(2)
  })
})

describe('msUntilExpiry', () => {
  it('measures to the expiry of a live lock, and is null without one', async () => {
    const now = Date.parse('2026-12-01T10:00:00Z')
    expect(msUntilExpiry({ ...heldByBob, expires_at: '2026-12-01T10:02:00+00:00' }, now)).toBe(120_000)
    expect(msUntilExpiry(unlocked, now)).toBeNull()
    expect(msUntilExpiry(undefined, now)).toBeNull()
  })
})

describe('useLockFreedNotice — a waiting editor hears when the lock comes free', () => {
  const alice: User = { username: 'alice', display_name: null, role: 'editor', created_at: '', last_login_at: null, password_changed_at: null }
  const carol: User = { ...alice, username: 'carol', role: 'reader' }

  /** Mount on a project, then let the lock status change to `next`. */
  async function watch(user: User, first: EditLock, next: EditLock, projectId = 'p-1') {
    useAuthStore.setState({ user })
    const { qc, wrapper } = makeWrapper()
    // The server's answer is the new status: the mount's own refetch must not undo the change.
    mockLock.get = vi.fn().mockResolvedValue(next)
    qc.setQueryData(['editLock', projectId], first)
    const view = renderHook(({ id }) => useLockFreedNotice(id), { wrapper, initialProps: { id: projectId } })
    await act(async () => { qc.setQueryData(['editLock', projectId], next) })
    // React Query tells observers on a setTimeout(0): let it land before anyone asserts.
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)))
    return { qc, view }
  }

  beforeEach(() => {
    vi.spyOn(toast, 'info').mockImplementation(() => {})
  })

  it('tells an editor when the holder releases or lets the lock lapse', async () => {
    await watch(alice, heldByBob, unlocked)
    expect(toast.info).toHaveBeenCalledWith('bob stopped editing — you can request edit mode now')
  })

  it('says nothing to a reader, who cannot take the lock', async () => {
    await watch(carol, heldByBob, unlocked)
    expect(toast.info).not.toHaveBeenCalled()
  })

  it('says nothing about a lock that was free all along, or that we released ourselves', async () => {
    await watch(alice, unlocked, unlocked)
    await watch(alice, { ...heldByBob, locked_by_username: 'alice' }, unlocked)
    expect(toast.info).not.toHaveBeenCalled()
  })

  it('says nothing when the lock passes straight to someone else', async () => {
    await watch(alice, heldByBob, { ...heldByBob, locked_by_username: 'dave' })
    expect(toast.info).not.toHaveBeenCalled()
  })

  it('takes a project it moves to as it finds it, free or not', async () => {
    useAuthStore.setState({ user: alice })
    const { qc, wrapper } = makeWrapper()
    mockLock.get = vi.fn().mockResolvedValue(unlocked)
    qc.setQueryData(['editLock', 'p-1'], heldByBob)
    qc.setQueryData(['editLock', 'p-2'], unlocked)
    const { rerender } = renderHook(({ id }) => useLockFreedNotice(id), { wrapper, initialProps: { id: 'p-1' } })
    rerender({ id: 'p-2' })
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)))
    expect(toast.info).not.toHaveBeenCalled()
  })
})
