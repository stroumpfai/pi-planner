import { useEffect, useState } from 'react'
import { DEFAULT_TERM, type IncrementTerm } from '@/utils/incrementTerm'
import { useDiscardGuard } from '@/hooks/useDiscardGuard'
import * as Dialog from '@radix-ui/react-dialog'
import { useCreatePIEvent, useDeletePIEvent, useUpdatePIEvent } from '@/hooks/usePIEvents'
import { DateInput, type DateRangeHighlight } from './DateInput'
import { DEFAULT_EVENT_COLOR, EVENT_COLOR_CONFIG, EVENT_COLORS, EVENT_NOTES_MAX } from '@/utils/piEvents'
import { toInputDate } from '@/utils/dates'
import type { PIEvent, PIEventColor } from '@/types'

interface Props {
  readonly open: boolean
  readonly piId: string
  readonly event?: PIEvent
  /** The PI's dates: the calendar shades and opens on them, and a date outside gets a warning. */
  readonly piRange?: DateRangeHighlight
  /** What the project calls its increments (D6). */
  readonly term?: IncrementTerm
  readonly onClose: () => void
}

export function PIEventModal({ open, piId, event, piRange, term: t = DEFAULT_TERM, onClose }: Props) {
  const isEdit = !!event

  const [name, setName] = useState(event?.name ?? '')
  const [date, setDate] = useState(event?.event_date ?? '')
  const [color, setColor] = useState<PIEventColor>(event?.color ?? DEFAULT_EVENT_COLOR)
  const [notes, setNotes] = useState(event?.description ?? '')
  const [error, setError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)

  useEffect(() => {
    if (open) {
      setName(event?.name ?? '')
      setDate(event?.event_date ?? '')
      setColor(event?.color ?? DEFAULT_EVENT_COLOR)
      setNotes(event?.description ?? '')
      setError(null)
      setConfirmDelete(false)
    }
    // Re-sync the form only when the modal opens or a different event is loaded,
    // not on every field change — otherwise in-progress edits would be clobbered.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, event?.system_id])

  const create = useCreatePIEvent(piId)
  const update = useUpdatePIEvent(piId)
  const del = useDeletePIEvent(piId)

  function reset() {
    setName(event?.name ?? '')
    setDate(event?.event_date ?? '')
    setColor(event?.color ?? DEFAULT_EVENT_COLOR)
    setNotes(event?.description ?? '')
    setError(null)
    setConfirmDelete(false)
  }

  function handleClose() {
    reset()
    onClose()
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!name.trim()) { setError('Name is required'); return }
    if (!date) { setError('Date is required'); return }
    setError(null)
    try {
      const body = { name: name.trim(), event_date: date, color, description: notes.trim() || null }
      if (isEdit) {
        await update.mutateAsync({ eventId: event.system_id, body })
      } else {
        await create.mutateAsync(body)
      }
      handleClose()
    } catch {
      setError('Failed to save event')
    }
  }

  async function handleDelete() {
    if (!confirmDelete) { setConfirmDelete(true); return }
    try {
      await del.mutateAsync(event!.system_id)
      handleClose()
    } catch {
      setError('Failed to delete event')
    }
  }

  const isPending = create.isPending || update.isPending || del.isPending
  const outsidePI = !!piRange && !!date && (date < piRange.from || date > piRange.to)
  const inputClass = 'w-full border border-gray-300 dark:border-gray-600 rounded-sm px-3 py-2 text-sm focus:outline-hidden focus:ring-2 focus:ring-blue-500 bg-white dark:bg-gray-800 dark:text-gray-100'

  // Esc, an outside click and Cancel ask first when something was entered (UX backlog #6).
  const guard = useDiscardGuard({ open, onClose: handleClose, values: { name, date, color, notes } })

  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) guard.requestClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/30 z-40" />
        <Dialog.Content {...guard.contentProps}
          aria-describedby={undefined}
          className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 bg-white dark:bg-gray-900 rounded-lg shadow-xl p-6 w-96 max-w-[calc(100vw-2rem)]"
        >
          <Dialog.Title className="text-base font-semibold text-gray-900 dark:text-gray-100 mb-4">
            {isEdit ? 'Edit Event' : 'Add Event'}
          </Dialog.Title>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="event-name" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                Name
              </label>
              <input
                id="event-name"
                type="text"
                maxLength={100}
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoFocus
                placeholder="e.g. Release v2.0"
                className={inputClass}
              />
            </div>

            <div>
              <label htmlFor="event-date" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                Date
              </label>
              <DateInput
                id="event-date"
                value={date}
                onChange={setDate}
                highlight={piRange}
                className={inputClass}
              />
              {outsidePI && piRange && (
                <p className="mt-1 text-xs text-amber-800 bg-amber-50 border border-amber-200 dark:text-amber-200 dark:bg-amber-900/30 dark:border-amber-800 rounded-sm px-2 py-1.5">
                  Outside {piRange.label} ({toInputDate(piRange.from)} – {toInputDate(piRange.to)}). You can still save it,
                  but it won&apos;t appear on this {t.one}&apos;s Timeline.
                </p>
              )}
            </div>

            <div>
              <span id="event-color-label" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1.5">
                Color
              </span>
              <div role="radiogroup" aria-labelledby="event-color-label" className="flex items-center gap-2.5">
                {EVENT_COLORS.map((c) => {
                  const cfg = EVENT_COLOR_CONFIG[c]
                  const checked = c === color
                  return (
                    <button
                      key={c}
                      type="button"
                      role="radio"
                      aria-checked={checked}
                      aria-label={cfg.label}
                      title={cfg.label}
                      tabIndex={checked ? 0 : -1}
                      onClick={() => setColor(c)}
                      onKeyDown={(e) => {
                        const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1
                          : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
                        if (!step) return
                        e.preventDefault()
                        const next = EVENT_COLORS[(EVENT_COLORS.indexOf(c) + step + EVENT_COLORS.length) % EVENT_COLORS.length]
                        setColor(next)
                        const group = e.currentTarget.parentElement
                        group?.querySelector<HTMLButtonElement>(`[aria-label="${EVENT_COLOR_CONFIG[next].label}"]`)?.focus()
                      }}
                      className={`h-6 w-6 rounded-full ${cfg.swatchClass} focus:outline-hidden focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-blue-500 dark:ring-offset-gray-900 ${
                        checked ? 'ring-2 ring-offset-2 ring-gray-400 dark:ring-gray-300' : ''
                      }`}
                    />
                  )
                })}
                <span className="ml-1 text-xs text-gray-500 dark:text-gray-400">{EVENT_COLOR_CONFIG[color].label}</span>
              </div>
            </div>

            <div>
              <div className="flex items-baseline justify-between mb-1">
                <label htmlFor="event-notes" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                  Notes <span className="font-normal text-gray-500 dark:text-gray-400">(optional)</span>
                </label>
                <span className="text-[11px] text-gray-500 dark:text-gray-400" aria-hidden="true">
                  {notes.length} / {EVENT_NOTES_MAX}
                </span>
              </div>
              <textarea
                id="event-notes"
                rows={3}
                maxLength={EVENT_NOTES_MAX}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="What happens on this date, who is involved…"
                className={`${inputClass} resize-y`}
              />
            </div>

            {error && (
              <p className="text-xs text-red-600 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 rounded-sm px-3 py-2">{error}</p>
            )}

            <div className="flex items-center justify-between pt-1">
              {isEdit ? (
                <button
                  type="button"
                  onClick={handleDelete}
                  disabled={isPending}
                  className="text-sm text-red-500 hover:text-red-700 disabled:opacity-50"
                >
                  {confirmDelete ? 'Confirm delete?' : 'Delete'}
                </button>
              ) : <span />}

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={guard.requestClose}
                  className="px-3 py-1.5 text-sm text-gray-600 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isPending}
                  className="px-4 py-1.5 text-sm bg-blue-600 text-white rounded-sm hover:bg-blue-700 disabled:opacity-50"
                >
                  {isPending ? 'Saving…' : isEdit ? 'Save' : 'Add'}
                </button>
              </div>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
      {guard.confirm}
    </Dialog.Root>
  )
}
