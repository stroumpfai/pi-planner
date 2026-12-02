import { create } from 'zustand'

/**
 * Which live-update streams are down right now (UX backlog #7), keyed by stream
 * URL: a page can watch a project, a team and the calendars at once, and the
 * header has one indicator for all of them.
 */
interface LiveConnectionState {
  down: Record<string, true>
  setDown: (stream: string, down: boolean) => void
}

export const useLiveConnectionStore = create<LiveConnectionState>((set) => ({
  down: {},
  setDown: (stream, down) =>
    set((s) => {
      if (down === Boolean(s.down[stream])) return s
      const next = { ...s.down }
      if (down) next[stream] = true
      else delete next[stream]
      return { down: next }
    }),
}))

/** True while any live-update stream is down. */
export const useLiveUpdatesDown = (): boolean =>
  useLiveConnectionStore((s) => Object.keys(s.down).length > 0)
