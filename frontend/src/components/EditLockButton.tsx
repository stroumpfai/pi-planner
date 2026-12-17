import {
  useAcquireEditLock,
  useEditLock,
  useEditMode,
  useLockFreedNotice,
  useLockHeartbeat,
  useReleaseEditLock,
} from '@/hooks/useEditLock'
import { useAuthStore } from '@/stores/authStore'
import { fmtDateTime, fmtSince, fmtTime } from '@/utils/dates'
import type { EditLock } from '@/types'
import { LockExpiryWarning } from './LockExpiryWarning'

/**
 * Who holds the lock and since when, so a waiting user can judge whether to wait
 * (UX backlog #4). The expiry is in the tooltip: it moves while the holder works
 * (ADR 0018), so it is a "no later than if they stop", not a promise.
 */
function LockedBy({ lock }: { readonly lock: EditLock }) {
  const since = lock.locked_at ? fmtSince(lock.locked_at) : null
  const lapses = lock.expires_at ? fmtTime(lock.expires_at) : null
  const title = [
    lock.locked_at && `Editing since ${fmtDateTime(lock.locked_at)}`,
    lapses && `The lock lapses at ${lapses} if they stop working`,
  ].filter(Boolean).join('. ')
  return (
    <span className="inline-flex items-center gap-1 text-sm text-amber-700" title={title || undefined}>
      <span className="h-2 w-2 rounded-full bg-amber-500" />
      Locked by {lock.locked_by_username}
      {since && <span className="text-amber-600/80 dark:text-amber-500/80">· since {since}</span>}
    </span>
  )
}

interface Props {
  readonly projectId: string
}

export function EditLockButton({ projectId }: Props) {
  const { data: lock } = useEditLock(projectId)
  const acquire = useAcquireEditLock(projectId)
  const release = useReleaseEditLock(projectId)
  const { user, isEditing } = useAuthStore()
  // Edit mode follows the lock across tabs and reloads (useEditMode). This button
  // is mounted exactly while a project is open, which is when that applies.
  useEditMode(projectId)

  // Keeps the lock only while this tab sees input (ADR 0018).
  useLockHeartbeat(projectId, isEditing)
  // A waiting editor hears when the lock comes free.
  useLockFreedNotice(projectId)

  if (!user) return null

  const lockedByOther = lock?.is_locked === true && lock.locked_by_username !== user.username

  if (user.role === 'reader') {
    if (lockedByOther) {
      return <LockedBy lock={lock} />
    }
    return null
  }

  if (isEditing) {
    return (
      <div className="flex items-center gap-2">
        <span className="inline-flex items-center gap-1 text-sm text-green-700 font-medium">
          <span className="h-2 w-2 rounded-full bg-green-500" />{' '}You • Editor
        </span>
        <button
          onClick={() => release.mutate()}
          disabled={release.isPending}
          className="text-xs text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 underline"
        >
          Release
        </button>
        <LockExpiryWarning projectId={projectId} />
      </div>
    )
  }

  if (lockedByOther) {
    return <LockedBy lock={lock} />
  }

  return (
    <button
      onClick={() => acquire.mutate()}
      disabled={acquire.isPending}
      className="px-3 py-1.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md disabled:opacity-50"
    >
      {acquire.isPending ? 'Requesting…' : 'Request Edit Mode'}
    </button>
  )
}
