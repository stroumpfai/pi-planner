import { create } from 'zustand'

/**
 * The find box on the PI board (UX backlog #8): what is typed, and which match is
 * the current one. UI state only — the matches themselves are derived from the
 * features query wherever they are needed.
 */
interface BoardFindState {
  query: string
  /** system_id of the match the board has scrolled to, or null. */
  activeId: string | null
  setQuery: (query: string) => void
  setActiveId: (id: string | null) => void
  clear: () => void
}

export const useBoardFindStore = create<BoardFindState>((set) => ({
  query: '',
  activeId: null,
  setQuery: (query) => set({ query }),
  setActiveId: (activeId) => set({ activeId }),
  clear: () => set({ query: '', activeId: null }),
}))
