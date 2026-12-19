import { useRef } from 'react'
import { useIncrementTerm } from '@/hooks/useIncrementTerm'
import * as Dialog from '@radix-ui/react-dialog'
import { useDeletionPreview } from '@/hooks/useFeatures'
import type { Feature, FeatureStory } from '@/types'

interface Props {
  /** The feature to delete; null keeps the dialog closed. */
  readonly feature: Feature | null
  readonly pending?: boolean
  readonly onConfirm: () => void
  readonly onCancel: () => void
}

const plural = (n: number) => (n === 1 ? '1 story' : `${n} stories`)

function itemLabel(item: { readonly id?: number | null; readonly title: string }): string {
  return item.id == null ? item.title : `[${item.id}] ${item.title}`
}

function where(story: FeatureStory): string | null {
  if (!story.planned) return null
  const sprint = story.sprint_index == null ? 'unsprinted' : `Sprint ${story.sprint_index + 1}`
  return story.group_name ? `card "${story.group_name}", ${sprint}` : sprint
}

function StoryList({ stories }: { readonly stories: readonly FeatureStory[] }) {
  return (
    <ul className="pl-5 list-disc space-y-0.5">
      {stories.map((s) => {
        const at = where(s)
        return (
          <li key={s.system_id} className="wrap-break-word">
            {s.item_type === 'bug' ? 'Bug ' : ''}{itemLabel(s)}{at ? ` · ${at}` : ''}
          </li>
        )
      })}
    </ul>
  )
}

/**
 * Delete… for a feature dropped on the tray (ADR 0021). It names everything the
 * delete takes: the feature's stories and cards, and each continuation in a later
 * PI with its own stories (ADR 0004), which gets a warning of its own. It starts
 * on Cancel, and stays disabled until the preview has loaded.
 */
export function DeleteFeatureDialog({ feature, pending = false, onConfirm, onCancel }: Props) {
  const cancelRef = useRef<HTMLButtonElement>(null)
  const t = useIncrementTerm(feature?.project_id)
  const { data: preview, isLoading, isError } = useDeletionPreview(feature?.system_id ?? null)
  const own = preview?.features.find((f) => !f.is_continuation)
  const continuations = preview?.features.filter((f) => f.is_continuation) ?? []
  const count = preview?.story_count ?? 0
  const label = feature ? itemLabel(feature) : ''

  return (
    <Dialog.Root open={!!feature} onOpenChange={(o) => !o && onCancel()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/40 z-40" />
        <Dialog.Content
          onOpenAutoFocus={(e) => {
            e.preventDefault()
            cancelRef.current?.focus()
          }}
          className="fixed z-50 left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 bg-white dark:bg-gray-800 rounded-lg shadow-xl p-6 w-full max-w-lg max-h-[90vh] overflow-y-auto"
        >
          <Dialog.Title className="text-base font-semibold text-gray-900 dark:text-gray-100 wrap-break-word">
            {preview ? `Delete ${label} and its ${plural(count)}?` : `Delete ${label}?`}
          </Dialog.Title>

          {isLoading && <p className="mt-3 text-sm text-gray-500">Working out what goes with it…</p>}
          {isError && <p className="mt-3 text-sm text-red-700">Could not work out what goes with it. Close and try again.</p>}

          {own && own.stories.length > 0 && (
            <div className="mt-3 text-sm text-gray-700 dark:text-gray-300">
              <p className="text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">In {own.pi_name ?? 'the backlog'}</p>
              <StoryList stories={own.stories} />
            </div>
          )}

          {continuations.length > 0 && (
            <div role="alert" className="mt-3 text-sm rounded-md border border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-900/30 dark:text-amber-100 px-3 py-2 space-y-2">
              <p className="font-semibold">
                It continues in {continuations.map((c) => c.pi_name ?? `another ${t.one}`).join(', ')}, which goes too
              </p>
              {continuations.map((c) => (
                <div key={c.system_id}>
                  {continuations.length > 1 && <p className="text-xs font-semibold">{c.pi_name ?? `Another ${t.one}`}</p>}
                  {c.stories.length > 0 ? <StoryList stories={c.stories} /> : <p className="text-xs">No stories.</p>}
                </div>
              ))}
              <p className="text-xs">To keep it, cancel its continuation first, or delete only the stories you no longer need.</p>
            </div>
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
              disabled={pending || !preview}
              className="px-4 py-2 text-sm font-medium text-white rounded-md bg-red-600 hover:bg-red-700 disabled:opacity-50"
            >
              {count > 0 ? `Delete feature and ${plural(count)}` : 'Delete feature'}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
