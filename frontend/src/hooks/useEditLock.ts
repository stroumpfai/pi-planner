import { useEffect } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { editLockApi } from '@/services/editLock'
import { useAuthStore } from '@/stores/authStore'
import { toast } from '@/stores/toastStore'
import type { EditLock } from '@/types'

const key = (projectId: string) => ['editLock', projectId] as const

const UNLOCKED: EditLock = {
  project_id: '',
  is_locked: false,
  locked_by_username: null,
  locked_at: null,
  expires_at: null,
}

export const useEditLock = (projectId: string) =>
  useQuery({
    queryKey: key(projectId),
    queryFn: () => editLockApi.get(projectId),
    enabled: !!projectId,
    refetchInterval: 30_000,
  })

export const useAcquireEditLock = (projectId: string) => {
  const qc = useQueryClient()
  const setIsEditing = useAuthStore((s) => s.setIsEditing)
  return useMutation({
    mutationFn: () => editLockApi.acquire(projectId),
    onSuccess: (lock) => {
      // Seed the status with the lock just granted, so useEditMode agrees at once
      // instead of reading the stale "unlocked" until the refetch lands.
      qc.setQueryData(key(projectId), lock)
      setIsEditing(true)
      qc.invalidateQueries({ queryKey: key(projectId) })
    },
  })
}

export const useReleaseEditLock = (projectId: string) => {
  const qc = useQueryClient()
  const setIsEditing = useAuthStore((s) => s.setIsEditing)
  return useMutation({
    mutationFn: () => editLockApi.release(projectId),
    onSuccess: () => {
      // Edit mode off first: useEditMode then sees a release this tab asked for,
      // not a lock lost from under it, and says nothing.
      setIsEditing(false)
      qc.setQueryData(key(projectId), UNLOCKED)
      qc.invalidateQueries({ queryKey: key(projectId) })
    },
  })
}

export const useKeepaliveEditLock = (projectId: string) => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => editLockApi.keepalive(projectId),
    // A refused beat means the lock ended — released in another tab, or timed
    // out. Re-read it, and useEditMode takes this tab out of edit mode.
    onError: () => qc.invalidateQueries({ queryKey: key(projectId) }),
  })
}

/**
 * Keeps `authStore.isEditing` equal to "I hold the lock on the project this tab
 * shows" — so edit mode follows the lock, not the tab that asked for it.
 *
 * - A tab opened (or reloaded) on a project whose lock you hold starts editing.
 * - Releasing in one tab ends edit mode in every tab: the release event refetches
 *   the lock everywhere. Losing it any other way (timeout, refused heartbeat)
 *   says so with a toast.
 * - Leaving a project leaves its edit mode: holding A's lock is not holding B's.
 */
export function useEditMode(projectId: string) {
  const user = useAuthStore((s) => s.user)
  const setIsEditing = useAuthStore((s) => s.setIsEditing)
  const { data: lock } = useEditLock(projectId)
  // Undefined until this project's status is known; the effect waits for it.
  const holdsLock =
    lock === undefined ? undefined : !!user && lock.is_locked && lock.locked_by_username === user.username

  useEffect(() => () => setIsEditing(false), [projectId, setIsEditing])

  useEffect(() => {
    if (holdsLock === undefined) return
    const wasEditing = useAuthStore.getState().isEditing
    if (holdsLock === wasEditing) return
    if (wasEditing) toast.info('Edit mode ended — your edit lock was released or expired')
    setIsEditing(holdsLock)
  }, [holdsLock, projectId, setIsEditing])
}
