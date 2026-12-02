import { create } from 'zustand'

/**
 * The find on the PI board (UX backlog #8): whether its box is open, what is
 * typed, and which match is the current one. UI state only — the matches
 * themselves are derived from the features query wherever they are needed.
 */
interface BoardFindState {
  /** The box under the Swimlane / Features header is showing. */
  open: boolean
  query: string
  /** system_id of the match the board has scrolled to, or null. */
  activeId: string | null
  setOpen: (open: boolean) => void
  setQuery: (query: string) => void
  setActiveId: (id: string | null) => void
  /** Empties and closes the box. */
  clear: () => void
}

export const useBoardFindStore = create<BoardFindState>((set) => ({
  open: false,
  query: '',
  activeId: null,
  setOpen: (open) => set({ open }),
  setQuery: (query) => set({ query }),
  setActiveId: (activeId) => set({ activeId }),
  clear: () => set({ open: false, query: '', activeId: null }),
}))
