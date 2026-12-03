import { createContext, useContext, type ReactNode } from 'react'
import { useAuthStore } from '@/stores/authStore'

/** Whether the PI board on screen belongs to a closed PI. Outside a board, it does not. */
const PIClosedContext = createContext(false)

interface Props {
  readonly piClosed: boolean
  readonly children: ReactNode
}

/** Set by the PI board, so every card on it knows whether its PI can still change. */
export function BoardEditScope({ piClosed, children }: Props) {
  return <PIClosedContext.Provider value={piClosed}>{children}</PIClosedContext.Provider>
}

/**
 * Whether the board can be changed here: the user holds the edit lock and the PI
 * is not closed. Every drag handle on the board asks this, so a drag it would
 * refuse on drop never starts.
 */
export function useCanEditBoard(): boolean {
  const isEditing = useAuthStore((s) => s.isEditing)
  const piClosed = useContext(PIClosedContext)
  return isEditing && !piClosed
}
