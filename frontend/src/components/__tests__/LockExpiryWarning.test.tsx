import { vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { LockExpiryWarning } from '../LockExpiryWarning'
import { useEditLock, useKeepaliveEditLock, useReleaseEditLock } from '@/hooks/useEditLock'
import type { EditLock } from '@/types'

// The timing helpers stay real; only the server hooks are stubbed.
vi.mock('@/hooks/useEditLock', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/useEditLock')>()
  return { ...actual, useEditLock: vi.fn(), useKeepaliveEditLock: vi.fn(), useReleaseEditLock: vi.fn() }
})

const keepaliveMutate = vi.fn()
const releaseMutate = vi.fn()

function withLockExpiringIn(ms: number | null) {
  const lock: EditLock | undefined = ms === null
    ? undefined
    : {
        project_id: 'p-1',
        is_locked: true,
        locked_by_username: 'alice',
        locked_at: new Date(Date.now() - 28 * 60_000).toISOString(),
        expires_at: new Date(Date.now() + ms).toISOString(),
      }
  vi.mocked(useEditLock).mockReturnValue({ data: lock } as ReturnType<typeof useEditLock>)
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(useKeepaliveEditLock).mockReturnValue(
    { mutate: keepaliveMutate, isPending: false } as unknown as ReturnType<typeof useKeepaliveEditLock>,
  )
  vi.mocked(useReleaseEditLock).mockReturnValue(
    { mutate: releaseMutate, isPending: false } as unknown as ReturnType<typeof useReleaseEditLock>,
  )
})

describe('LockExpiryWarning', () => {
  it('stays out of the way while the lock has more than two minutes left', () => {
    withLockExpiringIn(10 * 60_000)
    render(<LockExpiryWarning projectId="p-1" />)
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('stays out of the way with no lock to lose', () => {
    withLockExpiringIn(null)
    render(<LockExpiryWarning projectId="p-1" />)
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('counts down the last two minutes', () => {
    vi.useFakeTimers()
    try {
      withLockExpiringIn(90_000)
      render(<LockExpiryWarning projectId="p-1" />)
      expect(screen.getByRole('alertdialog', { name: 'Your edit lock expires in 1:30' })).toBeInTheDocument()

      act(() => { vi.advanceTimersByTime(31_000) })
      expect(screen.getByRole('alertdialog', { name: 'Your edit lock expires in 0:59' })).toBeInTheDocument()

      act(() => { vi.advanceTimersByTime(60_000) })
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps the lock on Keep editing, with focus already there', async () => {
    withLockExpiringIn(60_000)
    render(<LockExpiryWarning projectId="p-1" />)
    const keep = screen.getByRole('button', { name: 'Keep editing' })
    expect(keep).toHaveFocus()
    await userEvent.click(keep)
    expect(keepaliveMutate).toHaveBeenCalledOnce()
  })

  it('hands the lock over at once on Release now', async () => {
    withLockExpiringIn(60_000)
    render(<LockExpiryWarning projectId="p-1" />)
    await userEvent.click(screen.getByRole('button', { name: 'Release now' }))
    expect(releaseMutate).toHaveBeenCalledOnce()
    expect(keepaliveMutate).not.toHaveBeenCalled()
  })
})
