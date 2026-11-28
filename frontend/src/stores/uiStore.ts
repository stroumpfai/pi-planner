import { create } from 'zustand'

/**
 * Transient UI state. Where the user *is* — project, PI, team, calendar — is not
 * here: it lives in the URL (`useRoute`, `paths`), so it can be bookmarked and
 * walked with the browser's Back and Forward.
 */
interface UiState {
  activeModal: string | null
  openModal: (id: string) => void
  closeModal: () => void
}

export const useUiStore = create<UiState>((set) => ({
  activeModal: null,
  openModal: (id) => set({ activeModal: id }),
  closeModal: () => set({ activeModal: null }),
}))
