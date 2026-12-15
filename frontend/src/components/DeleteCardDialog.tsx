import { useRef } from 'react'
import * as Dialog from '@radix-ui/react-dialog'

export interface DeleteCardTarget {
  /** The group's name, or the story's label for a lone story. */
  readonly label: string
  /** True for a named group: the dialog then lists every story it deletes. */
  readonly isGroup: boolean
  readonly stories: readonly { readonly id: string; readonly label: string }[]
}

interface Props {
  readonly target: DeleteCardTarget | null
  readonly pending?: boolean
  readonly onConfirm: () => void
  readonly onCancel: () => void
}

const plural = (n: number) => (n === 1 ? '1 story' : `${n} stories`)

/**
 * The only way a card leaves the board for good. It names exactly what goes —
 * the story, or the group and each of its stories — and starts on Cancel, so a
 * stray Enter never deletes anything. Deletions are permanent: there is no trash.
 */
export function DeleteCardDialog({ target, pending = false, onConfirm, onCancel }: Props) {
  const cancelRef = useRef<HTMLButtonElement>(null)
  const count = target?.stories.length ?? 0
  const title = target?.isGroup
    ? `Delete "${target.label}" and its ${plural(count)}?`
    : `Delete ${target?.label ?? ''}?`

  return (
    <Dialog.Root open={!!target} onOpenChange={(o) => !o && onCancel()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/40 z-40" />
        <Dialog.Content
          onOpenAutoFocus={(e) => {
            e.preventDefault()
            cancelRef.current?.focus()
          }}
          className="fixed z-50 left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 bg-white dark:bg-gray-800 rounded-lg shadow-xl p-6 w-full max-w-md"
        >
          <Dialog.Title className="text-base font-semibold text-gray-900 dark:text-gray-100 wrap-break-word">{title}</Dialog.Title>
          {target?.isGroup && count > 0 && (
            <ul className="mt-3 max-h-40 overflow-auto space-y-1 text-sm text-gray-700 dark:text-gray-300">
              {target.stories.map((s) => (
                <li key={s.id} className="wrap-break-word">{s.label}</li>
              ))}
            </ul>
          )}
          <Dialog.Description className="mt-3 text-sm rounded-md border border-red-200 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-900/30 dark:text-red-200 px-3 py-2">
            Permanent. There is no trash and no undo.
          </Dialog.Description>
          <div className="mt-5 flex justify-end gap-3">
            <button
              ref={cancelRef}
              type="button"
              onClick={onCancel}
              className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-md hover:bg-gray-50 dark:hover:bg-gray-600"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={onConfirm}
              disabled={pending}
              className="px-4 py-2 text-sm font-medium text-white rounded-md bg-red-600 hover:bg-red-700 disabled:opacity-50"
            >
              {target?.isGroup ? `Delete ${plural(count)}` : 'Delete story'}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
