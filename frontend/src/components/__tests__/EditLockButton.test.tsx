import { vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { EditLockButton } from '../EditLockButton'
import {
  useEditLock,
  useAcquireEditLock,
  useReleaseEditLock,
  useKeepaliveEditLock,
  useLockFreedNotice,
  useLockHeartbeat,
} from '@/hooks/useEditLock'
import { useAuthStore } from '@/stores/authStore'
import type { EditLock, User } from '@/types'

vi.mock('@/hooks/useEditLock')
// Its countdown is LockExpiryWarning's own spec.
vi.mock('../LockExpiryWarning', () => ({ LockExpiryWarning: () => null }))

const acquireMutate = vi.fn()
const releaseMutate = vi.fn()
const keepaliveMutate = vi.fn()

function setupHooks(lockData?: Partial<EditLock> & { is_locked: boolean; locked_by_username: string }) {
  vi.mocked(useEditLock).mockReturnValue({ data: lockData } as ReturnType<typeof useEditLock>)
  vi.mocked(useAcquireEditLock).mockReturnValue({
    mutate: acquireMutate,
    isPending: false,
  } as unknown as ReturnType<typeof useAcquireEditLock>)
  vi.mocked(useReleaseEditLock).mockReturnValue({
    mutate: releaseMutate,
    isPending: false,
  } as unknown as ReturnType<typeof useReleaseEditLock>)
  // A fresh object per call, like the real useMutation result. mockReturnValue would
  // hand back one frozen object and hide the identity churn the heartbeat depends on.
  vi.mocked(useKeepaliveEditLock).mockImplementation(
    () => ({ mutate: keepaliveMutate }) as unknown as ReturnType<typeof useKeepaliveEditLock>,
  )
}

const stamps = { created_at: '2026-08-10T09:00:00+00:00', last_login_at: null, password_changed_at: null }
const admin: User = { username: 'admin', display_name: null, role: 'admin', ...stamps }
const reader: User = { username: 'reader', display_name: null, role: 'reader', ...stamps }

beforeEach(() => {
  vi.clearAllMocks()
  setupHooks()
  useAuthStore.setState({ user: null, isEditing: false })
})

describe('EditLockButton', () => {
  it('renders nothing when no user', () => {
    const { container } = render(<EditLockButton projectId="p-1" />)
    expect(container).toBeEmptyDOMElement()
  })

  it('shows Request Edit Mode when admin and no lock', () => {
    useAuthStore.setState({ user: admin, isEditing: false })
    render(<EditLockButton projectId="p-1" />)
    expect(screen.getByRole('button', { name: /request edit mode/i })).toBeInTheDocument()
  })

  it('shows You • Editor and Release button when admin is editing', () => {
    useAuthStore.setState({ user: admin, isEditing: true })
    render(<EditLockButton projectId="p-1" />)
    expect(screen.getByText(/you.*editor/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /release/i })).toBeInTheDocument()
  })

  it('shows Locked by when admin and lock held by another user', () => {
    setupHooks({ is_locked: true, locked_by_username: 'alice' })
    useAuthStore.setState({ user: admin, isEditing: false })
    render(<EditLockButton projectId="p-1" />)
    expect(screen.getByText(/locked by alice/i)).toBeInTheDocument()
  })

  it('renders nothing when non-admin and no lock', () => {
    useAuthStore.setState({ user: reader, isEditing: false })
    const { container } = render(<EditLockButton projectId="p-1" />)
    expect(container).toBeEmptyDOMElement()
  })

  it('shows Locked by when non-admin and lock held by another user', () => {
    setupHooks({ is_locked: true, locked_by_username: 'alice' })
    useAuthStore.setState({ user: reader, isEditing: false })
    render(<EditLockButton projectId="p-1" />)
    expect(screen.getByText(/locked by alice/i)).toBeInTheDocument()
  })

  it('calls acquire.mutate when Request Edit Mode is clicked', async () => {
    useAuthStore.setState({ user: admin, isEditing: false })
    render(<EditLockButton projectId="p-1" />)
    await userEvent.click(screen.getByRole('button', { name: /request edit mode/i }))
    expect(acquireMutate).toHaveBeenCalledOnce()
  })

  it('calls release.mutate when Release is clicked', async () => {
    useAuthStore.setState({ user: admin, isEditing: true })
    render(<EditLockButton projectId="p-1" />)
    await userEvent.click(screen.getByRole('button', { name: /release/i }))
    expect(releaseMutate).toHaveBeenCalledOnce()
  })
})

describe('EditLockButton — how long the lock has been held', () => {
  it('says since when someone else has held the lock, and when it lapses if they stop', () => {
    const lockedAt = new Date()
    lockedAt.setHours(Math.max(0, lockedAt.getHours() - 1), 5, 0, 0)
    const expires = new Date(Date.now() + 25 * 60_000)
    setupHooks({
      is_locked: true,
      locked_by_username: 'alice',
      locked_at: lockedAt.toISOString(),
      expires_at: expires.toISOString(),
    })
    useAuthStore.setState({ user: reader, isEditing: false })
    render(<EditLockButton projectId="p-1" />)

    const hh = String(lockedAt.getHours()).padStart(2, '0')
    const badge = screen.getByText(/locked by alice/i)
    expect(badge).toHaveTextContent(`Locked by alice· since ${hh}:05`)
    const lapse = `${String(expires.getHours()).padStart(2, '0')}:${String(expires.getMinutes()).padStart(2, '0')}`
    expect(badge).toHaveAttribute('title', expect.stringContaining(`The lock lapses at ${lapse} if they stop working`))
  })

  it('wires the freed-lock notice to this project', () => {
    useAuthStore.setState({ user: admin, isEditing: false })
    render(<EditLockButton projectId="p-1" />)
    expect(useLockFreedNotice).toHaveBeenCalledWith('p-1')
  })
})

describe('EditLockButton heartbeat', () => {
  // When it beats is useLockHeartbeat's spec (useEditLock.test.tsx); the button's
  // part is to run it for this project, armed exactly while editing.
  it('runs the heartbeat for the project, armed only while editing', () => {
    useAuthStore.setState({ user: admin, isEditing: false })
    const { rerender } = render(<EditLockButton projectId="p-1" />)
    expect(useLockHeartbeat).toHaveBeenLastCalledWith('p-1', false)

    act(() => useAuthStore.setState({ isEditing: true }))
    rerender(<EditLockButton projectId="p-1" />)
    expect(useLockHeartbeat).toHaveBeenLastCalledWith('p-1', true)
  })
})
