import { useAcquireEditLock, useEditLock, useEditMode, useLockHeartbeat, useReleaseEditLock } from '@/hooks/useEditLock'
import { useAuthStore } from '@/stores/authStore'
import { LockExpiryWarning } from './LockExpiryWarning'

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

  if (!user) return null

  const lockedByOther = lock?.is_locked && lock.locked_by_username !== user.username

  if (user.role === 'reader') {
    if (lockedByOther) {
      return (
        <span className="inline-flex items-center gap-1 text-sm text-amber-700">
          <span className="h-2 w-2 rounded-full bg-amber-500" />
          Locked by {lock?.locked_by_username}
        </span>
      )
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
          className="text-xs text-gray-500 hover:text-gray-700 underline"
        >
          Release
        </button>
        <LockExpiryWarning projectId={projectId} />
      </div>
    )
  }

  if (lockedByOther) {
    return (
      <span className="inline-flex items-center gap-1 text-sm text-amber-700">
        <span className="h-2 w-2 rounded-full bg-amber-500" />
        Locked by {lock?.locked_by_username}
      </span>
    )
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
