import { useEffect, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '@/hooks/useMutation'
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
    meta: { silentError: true }, // a refused beat ends edit mode, and useEditMode says so
    mutationFn: () => editLockApi.keepalive(projectId),
    // The beat pushes expires_at out; show that at once, so an expiry warning the
    // beat answered goes away without waiting for the next poll.
    onSuccess: (lock) => qc.setQueryData(key(projectId), lock),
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

/** How often an active editor's tab tells the server it is still there. */
export const HEARTBEAT_MS = 60_000
/** How long before the lock lapses the editor is warned, and can keep it. */
export const EXPIRY_WARNING_MS = 2 * 60_000
/** What counts as someone at the tab: any pointer, key, wheel or touch input. */
const ACTIVITY_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const

/** Milliseconds until the lock lapses, or null when there is no live lock to lapse. */
export function msUntilExpiry(lock: EditLock | undefined, now: number): number | null {
  if (!lock?.is_locked || !lock.expires_at) return null
  return Date.parse(lock.expires_at) - now
}

/**
 * Keeps the lock alive while — and only while — the editor is at work.
 *
 * The lock lapses after 30 minutes of inactivity (spec §2, ADR 0018). A tab beats
 * once a minute, but only if it saw input since its last beat, so an editing tab
 * left open overnight no longer holds the project for everyone else. Input in the
 * last minutes before expiry beats at once, rather than up to a minute later —
 * which could be after the lock has gone.
 *
 * Each tab beats on its own input; any active tab keeps the lock for all of them.
 */
export function useLockHeartbeat(projectId: string, isEditing: boolean): void {
  const { data: lock } = useEditLock(projectId)
  const keepalive = useKeepaliveEditLock(projectId)
  // Depend on `mutate` (stable), not the mutation object React Query rebuilds on
  // every render: depending on the object restarted the interval before it could
  // fire, and the lock silently expired mid-edit.
  const beat = keepalive.mutate
  const lastActivity = useRef(0)
  const lastBeat = useRef(0)
  const latestLock = useRef<EditLock | undefined>(undefined)
  latestLock.current = lock

  useEffect(() => {
    if (!isEditing) return
    // Entering edit mode is itself activity: the acquire just set a fresh expiry.
    lastActivity.current = Date.now()
    lastBeat.current = Date.now()

    function beatNow() {
      lastBeat.current = Date.now()
      beat()
    }
    function onActivity() {
      const now = Date.now()
      lastActivity.current = now
      const left = msUntilExpiry(latestLock.current, now)
      // Close to expiry, a minute's wait for the next tick may be too long.
      if (left !== null && left <= EXPIRY_WARNING_MS && now - lastBeat.current > 5_000) beatNow()
    }
    const tick = setInterval(() => {
      if (lastActivity.current > lastBeat.current) beatNow()
    }, HEARTBEAT_MS)
    for (const ev of ACTIVITY_EVENTS) window.addEventListener(ev, onActivity, { capture: true, passive: true })
    return () => {
      clearInterval(tick)
      for (const ev of ACTIVITY_EVENTS) window.removeEventListener(ev, onActivity, { capture: true })
    }
  }, [isEditing, beat])
}

/**
 * Tells an editor who was waiting that the lock is free: "X stopped editing".
 *
 * There is no queue (single-writer pattern), so without this a waiting editor had
 * to keep glancing at the header. Fires when the lock this tab saw held by someone
 * else ends — released (the SSE release event refetches it) or lapsed (the 30s
 * poll sees it). Readers aren't told: they can't take the lock.
 */
export function useLockFreedNotice(projectId: string): void {
  const user = useAuthStore((s) => s.user)
  const { data: lock } = useEditLock(projectId)
  const seen = useRef<{ projectId: string; holder: string | null } | null>(null)

  useEffect(() => {
    if (lock === undefined) return
    const holder = lock.is_locked ? lock.locked_by_username : null
    const prev = seen.current
    seen.current = { projectId, holder }
    // The first status seen for a project is where we start, not a change.
    if (prev?.projectId !== projectId) return
    const freed = prev.holder !== null && prev.holder !== user?.username && holder === null
    if (freed && user && user.role !== 'reader') {
      toast.info(`${prev.holder} stopped editing — you can request edit mode now`)
    }
  }, [lock, projectId, user])
}
