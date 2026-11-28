import { vi, describe, it, expect, beforeEach } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createElement } from 'react'
import {
  useAcquireEditLock,
  useEditLock,
  useEditMode,
  useKeepaliveEditLock,
  useReleaseEditLock,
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
