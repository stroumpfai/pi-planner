import { useEffect, useState } from 'react'

export type PresencePhase = 'enter' | 'stay' | 'leave'

export interface Presence<T> {
  readonly item: T
  readonly key: string
  readonly phase: PresencePhase
}

interface Leaving<T> {
  readonly item: T
  readonly index: number
}

const prefersReducedMotion = (): boolean =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true

/**
 * A list whose rows move in and out: *items* as given, each one tagged with the
 * phase to animate it by.
 *
 * - `enter` — the row arrived after the list first rendered. The tag stays on it,
 *   so its CSS animation plays once, when the row mounts, and no re-render restarts it.
 * - `leave` — the row has just left *items*. It stays at its old position for
 *   *exitMs*, so its exit animation can play, and then it is dropped. A row that
 *   comes back before that simply stays.
 * - `stay` — the rows the list opened with, for as long as they stay in it.
 *
 * With reduced motion asked for, a row that leaves is dropped at once.
 */
export function usePresence<T>(items: readonly T[], keyOf: (item: T) => string, exitMs: number): Presence<T>[] {
  const keys = items.map(keyOf)
  const signature = keys.join('\n')
  const [initial, setInitial] = useState<ReadonlySet<string>>(() => new Set(keys))
  const [shown, setShown] = useState({ signature, items })
  const [leaving, setLeaving] = useState<ReadonlyMap<string, Leaving<T>>>(new Map())

  // Work out what left during render, not in an effect: an effect runs after the
  // paint, and the row would blink out for a frame before coming back to leave.
  if (shown.signature !== signature) {
    const present = new Set(keys)
    const next = new Map<string, Leaving<T>>()
    for (const [key, row] of leaving) if (!present.has(key)) next.set(key, row)
    if (!prefersReducedMotion()) {
      shown.items.forEach((item, index) => {
        const key = keyOf(item)
        if (!present.has(key)) next.set(key, { item, index })
      })
    }
    // A row the list opened with that leaves is new when it comes back.
    setInitial(new Set([...initial].filter((key) => present.has(key))))
    setShown({ signature, items })
    setLeaving(next)
  }

  useEffect(() => {
    if (leaving.size === 0) return
    const gone = new Set(leaving.keys())
    const timer = setTimeout(() => {
      setLeaving((current) => new Map([...current].filter(([key]) => !gone.has(key))))
    }, exitMs)
    return () => clearTimeout(timer)
  }, [leaving, exitMs])

  const rows: Presence<T>[] = items.map((item, i) => ({
    item,
    key: keys[i],
    phase: initial.has(keys[i]) ? 'stay' : 'enter',
  }))
  const present = new Set(keys)
  const left = [...leaving].filter(([key]) => !present.has(key)).sort(([, a], [, b]) => a.index - b.index)
  for (const [key, { item, index }] of left) {
    rows.splice(Math.min(index, rows.length), 0, { item, key, phase: 'leave' })
  }
  return rows
}
