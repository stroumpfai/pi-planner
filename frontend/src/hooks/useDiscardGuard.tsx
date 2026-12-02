import { useRef, useState, type ReactNode } from 'react'
import { ConfirmDialog } from '@/components/ConfirmDialog'

interface Options {
  /** Whether the dialog is open; closing it forgets what it was compared with. */
  readonly open: boolean
  /** Closes the dialog, as it did before the guard. */
  readonly onClose: () => void
  /** A form library's own answer (react-hook-form's `isDirty`), when there is one. */
  readonly isDirty?: boolean
  /**
   * Everything else the user can type or pick in the dialog. It is compared
   * with what it was at the user's first key press or click inside the dialog —
   * by then any setup from props has settled, so a dialog only opened and looked
   * at never counts as changed.
   */
  readonly values?: unknown
}

export interface DiscardGuard {
  /** For Esc, an outside click (via `onOpenChange`) and the Cancel button. */
  readonly requestClose: () => void
  /** Spread on `Dialog.Content`, so the guard sees the user's first interaction. */
  readonly contentProps: {
    readonly onKeyDownCapture: () => void
    readonly onPointerDownCapture: () => void
  }
  /** Render once inside the component: the "Discard changes?" question. */
  readonly confirm: ReactNode
}

/**
 * Asks before a dialog with unsaved changes is closed (UX backlog #6), so one
 * stray Esc or click beside a dialog doesn't throw away a long description.
 * Saving closes through `onClose` directly and is never asked about.
 */
export function useDiscardGuard({ open, onClose, isDirty, values }: Options): DiscardGuard {
  const [asking, setAsking] = useState(false)
  const baseline = useRef<string | null>(null)
  const current = JSON.stringify(values ?? null)

  if (!open && baseline.current !== null) baseline.current = null

  const capture = () => {
    if (baseline.current === null) baseline.current = current
  }
  const dirty = Boolean(isDirty) || (baseline.current !== null && baseline.current !== current)

  const close = () => {
    setAsking(false)
    baseline.current = null
    onClose()
  }

  return {
    requestClose: () => (dirty ? setAsking(true) : close()),
    contentProps: { onKeyDownCapture: capture, onPointerDownCapture: capture },
    confirm: (
      <ConfirmDialog
        open={asking}
        title="Discard your changes?"
        description="What you entered in this form has not been saved."
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        destructive
        onConfirm={close}
        onCancel={() => setAsking(false)}
      />
    ),
  }
}
