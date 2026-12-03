import type { ReactNode } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { fmtDate } from '@/utils/dates'

/** One dated version, as the drawer lists it. */
export interface VersionRow {
  readonly id: string
  readonly effectiveFrom: string
  /** The day before the next version starts, or `null` for the latest. */
  readonly until: string | null
  /** What the version says, in a line — the caller knows how to put it. */
  readonly summary: ReactNode
  readonly note?: string | null
  /** It repeats the version before it, so it changes nothing. A hint, never acted on. */
  readonly sameAsPrevious?: boolean
}

/** What the drawer's bottom panel is doing, if anything. */
export type VersionAction =
  | { readonly kind: 'add' }
  | { readonly kind: 'redate'; readonly id: string }
  | { readonly kind: 'delete'; readonly id: string }

interface Props {
  readonly open: boolean
  /** Esc, ✕ — the caller decides whether unsaved input needs asking about first. */
  readonly onRequestClose: () => void
  readonly title: string
  /** Ascending by `effectiveFrom`. The first is the earliest and is never deletable. */
  readonly versions: readonly VersionRow[]
  /** The version on screen behind the drawer, highlighted here. */
  readonly showingId: string | null
  readonly onShow: (effectiveFrom: string) => void
  readonly canEdit: boolean
  readonly active: VersionAction | null
  readonly onActivate: (action: VersionAction) => void
  /** The add / change-date / delete panel for `active`, with its own effect and buttons. */
  readonly panel: ReactNode
  /** Why the earliest version has no Delete, in the words of what is versioned. */
  readonly earliestHint: string
  /** Spread on the content, so a discard guard sees the user's first interaction. */
  readonly contentProps?: Record<string, unknown>
  /** Said above the list — what frames the versions, e.g. the period they fall in. */
  readonly header?: ReactNode
  /** How a start date reads; an allocation's first version says "since ever". */
  readonly formatStart?: (iso: string) => string
}

/**
 * A side drawer listing the dated versions of something, with every change made
 * from it: add a version, move one to another date, delete one (ADR 0019).
 *
 * Generic: it knows the dated-version rules — intervals derived from start dates,
 * the earliest undeletable — and nothing about what is versioned. A working
 * pattern is the first user; a team's project allocation is the second.
 *
 * **Non-modal, and it stays open.** "Show" moves the view behind it to that
 * version's date, and the point is to watch that happen while browsing the
 * list, so the page behind stays live and an outside click does not close it.
 */
export function VersionsDrawer({
  open,
  onRequestClose,
  title,
  versions,
  showingId,
  onShow,
  canEdit,
  active,
  onActivate,
  panel,
  earliestHint,
  contentProps,
  header,
  formatStart = fmtDate,
}: Props) {
  const busyWith = (id: string) =>
    active !== null && active.kind !== 'add' && active.id === id

  return (
    <Dialog.Root modal={false} open={open} onOpenChange={(next) => { if (!next) onRequestClose() }}>
      <Dialog.Portal>
        <Dialog.Content
          {...contentProps}
          aria-describedby={undefined}
          onInteractOutside={(event) => event.preventDefault()}
          className="fixed z-40 right-0 top-0 h-full w-full max-w-xl bg-white dark:bg-gray-800 shadow-2xl flex flex-col"
        >
          <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-gray-100 dark:border-gray-700">
            <Dialog.Title className="text-base font-semibold text-gray-900 dark:text-gray-100">
              {title}
            </Dialog.Title>
            <Dialog.Close
              aria-label="Close"
              className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 text-lg leading-none"
            >
              ✕
            </Dialog.Close>
          </div>

          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
            {header}
            <ol aria-label="Versions" className="divide-y divide-gray-100 dark:divide-gray-700">
              {versions.map((version, index) => {
                const earliest = index === 0
                const showing = version.id === showingId
                return (
                  <li
                    key={version.id}
                    aria-current={showing ? 'true' : undefined}
                    className={`py-2 px-2 -mx-2 rounded-md ${showing ? 'bg-blue-50 dark:bg-blue-900/20' : ''} ${busyWith(version.id) ? 'ring-1 ring-blue-300' : ''}`}
                  >
                    <div className="flex items-baseline gap-3 text-sm">
                      <span className="w-48 shrink-0 tabular-nums text-gray-900 dark:text-gray-100">
                        {formatStart(version.effectiveFrom)}
                        <span className="text-gray-400"> – {version.until ? fmtDate(version.until) : 'open'}</span>
                      </span>
                      <span className="flex-1 min-w-0 text-gray-700 dark:text-gray-200">{version.summary}</span>
                      {earliest && (
                        <span title={earliestHint} aria-label={earliestHint} className="text-gray-400">🔒</span>
                      )}
                    </div>
                    <div className="mt-1 flex items-center gap-2 text-xs">
                      <span className="flex-1 min-w-0 truncate text-gray-500 dark:text-gray-400">
                        {version.note ? `“${version.note}”` : ''}
                        {version.sameAsPrevious && (
                          <span className="ml-1 text-blue-600 dark:text-blue-400" title="It changes nothing — you may want to delete it.">
                            ⓘ same as the previous version
                          </span>
                        )}
                      </span>
                      {showing ? (
                        <span className="text-blue-600 dark:text-blue-400">showing</span>
                      ) : (
                        <ActionButton label="Show" of={formatStart(version.effectiveFrom)} onClick={() => onShow(version.effectiveFrom)} />
                      )}
                      {canEdit && (
                        <ActionButton
                          label="Change date"
                          of={formatStart(version.effectiveFrom)}
                          onClick={() => onActivate({ kind: 'redate', id: version.id })}
                        />
                      )}
                      {canEdit && !earliest && (
                        <ActionButton
                          label="Delete"
                          of={formatStart(version.effectiveFrom)}
                          destructive
                          onClick={() => onActivate({ kind: 'delete', id: version.id })}
                        />
                      )}
                    </div>
                  </li>
                )
              })}
            </ol>
            {!canEdit && (
              <p className="text-xs text-gray-400 dark:text-gray-500">Enter edit mode to change these versions.</p>
            )}
          </div>

          {canEdit && (
            <div className="border-t border-gray-100 dark:border-gray-700 px-5 py-4 max-h-[60%] overflow-y-auto">
              {active === null ? (
                <button
                  type="button"
                  onClick={() => onActivate({ kind: 'add' })}
                  className="px-3 py-2 text-sm rounded-lg bg-canvas shadow-soft-sm text-blue-600 hover:shadow-soft-hover"
                >
                  + New version from…
                </button>
              ) : (
                panel
              )}
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function ActionButton({
  label,
  of,
  onClick,
  destructive = false,
}: {
  readonly label: string
  /** The version's start date as shown, so each row's buttons have a name of their own. */
  readonly of: string
  readonly onClick: () => void
  readonly destructive?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`${label} — version from ${of}`}
      className={`px-2 py-0.5 rounded-md ${destructive ? 'text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20' : 'text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-900/20'}`}
    >
      {label}
    </button>
  )
}
