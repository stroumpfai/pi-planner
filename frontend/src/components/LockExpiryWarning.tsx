import { useEffect, useState } from 'react'
import {
  EXPIRY_WARNING_MS,
  msUntilExpiry,
  useEditLock,
  useKeepaliveEditLock,
  useReleaseEditLock,
} from '@/hooks/useEditLock'

interface Props {
  readonly projectId: string
}

function formatLeft(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

/**
 * The last two minutes of an idle editor's lock (ADR 0018): a countdown, and the
 * choice to keep the lock or hand it over now. Rendered only while editing.
 *
 * Any input in the tab also keeps the lock (useLockHeartbeat), so the buttons are
 * the obvious way, not the only one. When the countdown runs out, useEditMode ends
 * edit mode and says so.
 */
export function LockExpiryWarning({ projectId }: Props) {
  const { data: lock } = useEditLock(projectId)
  const keepalive = useKeepaliveEditLock(projectId)
  const release = useReleaseEditLock(projectId)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])

  const left = msUntilExpiry(lock, now)
  if (left === null || left <= 0 || left > EXPIRY_WARNING_MS) return null

  return (
    <div
      role="alertdialog"
      aria-labelledby="lock-expiry-title"
      aria-describedby="lock-expiry-body"
      className="fixed top-16 left-1/2 -translate-x-1/2 z-50 w-[22rem] rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950 shadow-lg px-4 py-3"
    >
      <p id="lock-expiry-title" className="text-sm font-semibold text-amber-900 dark:text-amber-200">
        Your edit lock expires in {formatLeft(left)}
      </p>
      <p id="lock-expiry-body" className="mt-0.5 text-xs text-amber-800 dark:text-amber-300">
        You have been inactive. When it expires, others can take over editing.
      </p>
      <div className="mt-2 flex justify-end gap-2">
        <button
          type="button"
          onClick={() => release.mutate()}
          disabled={release.isPending}
          className="px-2.5 py-1 text-xs font-medium text-amber-900 dark:text-amber-200 hover:underline disabled:opacity-50"
        >
          Release now
        </button>
        <button
          type="button"
          autoFocus
          onClick={() => keepalive.mutate()}
          disabled={keepalive.isPending}
          className="px-2.5 py-1 text-xs font-medium text-white bg-amber-600 hover:bg-amber-700 rounded-md disabled:opacity-50"
        >
          Keep editing
        </button>
      </div>
    </div>
  )
}
