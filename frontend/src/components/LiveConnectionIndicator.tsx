import { useLiveUpdatesDown } from '@/stores/liveConnectionStore'

/**
 * Says so while live updates are down (UX backlog #7). Without it a reader's
 * board goes stale after a laptop sleep or a dropped proxy connection while
 * still looking current.
 */
export function LiveConnectionIndicator() {
  const down = useLiveUpdatesDown()
  return (
    // The region stays in the page so the change is announced when it comes.
    <span role="status" aria-live="polite" className="inline-flex">
      {down && (
        <span
          title="Live updates are paused while the connection is down. The page refreshes when it is back."
          className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-800 bg-amber-100 dark:bg-amber-900/40 dark:text-amber-300 rounded-full px-2.5 py-0.5"
        >
          <span aria-hidden="true" className="h-2 w-2 rounded-full bg-amber-500 animate-pulse" />
          Reconnecting…
        </span>
      )}
    </span>
  )
}
