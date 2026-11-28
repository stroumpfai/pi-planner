import { useRef } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'

/**
 * Longest press that still counts as "open". Held longer, the user was about to
 * drag and changed their mind, so letting go does nothing.
 */
export const OPEN_PRESS_MAX_MS = 500

/** The two dnd-kit listeners a card passes through (dnd-kit types them loosely). */
export interface DragListeners {
  onPointerDown?: (e: PointerEvent<HTMLElement>) => void
  onKeyDown?: (e: KeyboardEvent<HTMLElement>) => void
}

interface Handlers {
  onPointerDown: (e: PointerEvent<HTMLElement>) => void
  onClick: () => void
  onKeyDown: (e: KeyboardEvent<HTMLElement>) => void
}

/**
 * Click-to-open for a card that is also a drag source.
 *
 * Who wins is settled without guessing:
 * - moved ≥ the sensor's distance → dnd-kit starts a drag and swallows the click;
 * - released within {@link OPEN_PRESS_MAX_MS} without moving → open;
 * - held longer, then released → nothing (a drag the user abandoned).
 *
 * Enter opens too. It is kept from the drag listeners, so on a card only Space
 * picks it up for a keyboard drag. `passOn` receives the card's dnd-kit
 * listeners so both sets of handlers run.
 */
export function usePressToOpen(
  onOpen: () => void,
  passOn?: DragListeners,
): Handlers {
  const pressedAt = useRef<number | null>(null)

  return {
    onPointerDown: (e) => {
      pressedAt.current = Date.now()
      passOn?.onPointerDown?.(e)
    },
    onClick: () => {
      const at = pressedAt.current
      pressedAt.current = null
      // No recorded press: the click came from assistive tech, which always opens.
      if (at !== null && Date.now() - at > OPEN_PRESS_MAX_MS) return
      onOpen()
    },
    onKeyDown: (e) => {
      if (e.key === 'Enter') {
        e.preventDefault()
        onOpen()
        return
      }
      passOn?.onKeyDown?.(e)
    },
  }
}
