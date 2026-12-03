import { useState } from 'react'
import { useDndMonitor, useDroppable } from '@dnd-kit/core'
import type { RefObject } from 'react'
import { useDragStore } from '@/stores/dragStore'
import { useSettingsStore } from '@/stores/settingsStore'

export type TrayAction = 'return' | 'backlog' | 'nextpi' | 'delete'

/** What is being dragged: a story or group card, a feature card, or a PBI from a feature zone. */
export type TrayItem = 'group' | 'feature' | 'pbi'

/**
 * The targets each dragged item gets (ADR 0021). A card returns to its feature
 * zone, a feature to the backlog; a PBI from the zone is already there.
 */
export const TRAY_TARGETS: Record<TrayItem, readonly TrayAction[]> = {
  group: ['return', 'nextpi', 'delete'],
  feature: ['backlog', 'nextpi', 'delete'],
  pbi: ['nextpi', 'delete'],
}

const isTrayItem = (t: string | null): t is TrayItem => t === 'group' || t === 'feature' || t === 'pbi'

export interface TrayDropData {
  type: 'tray'
  action: TrayAction
}

/** Height of the strip above the board's bottom edge where a dragged card opens the tray. */
export const TRAY_BAND_PX = 56

interface Props {
  /** The board's scroll viewport; the band is measured from its bottom edge. */
  readonly viewportRef: RefObject<HTMLElement>
  /** Whether a later open PI exists — without one, "Next PI" cannot take a drop. */
  readonly nextPiAvailable: boolean
}

const LABELS: Record<TrayAction, string> = {
  return: 'Return to feature zone',
  backlog: 'Backlog',
  nextpi: 'Next PI…',
  delete: 'Delete…',
}

function ReturnIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 14 4 9l5-5" />
      <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
    </svg>
  )
}

function NextIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12h14" />
      <path d="m13 6 6 6-6 6" />
    </svg>
  )
}

function DeleteIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 6h18" />
      <path d="M8 6V4h8v2" />
      <path d="M6 6l1 14h10l1-14" />
    </svg>
  )
}

const ICONS: Record<TrayAction, () => JSX.Element> = { return: ReturnIcon, backlog: ReturnIcon, nextpi: NextIcon, delete: DeleteIcon }

function Target({ action, compact, disabled }: { readonly action: TrayAction; readonly compact: boolean; readonly disabled?: boolean }) {
  const { setNodeRef, isOver } = useDroppable({
    id: `tray:${action}`,
    data: { type: 'tray', action } satisfies TrayDropData,
    disabled,
  })
  const Icon = ICONS[action]
  const danger = action === 'delete'
  const label = disabled && action === 'nextpi' ? 'No later PI' : LABELS[action]

  if (compact) {
    return (
      <div
        ref={setNodeRef}
        data-tray-target={action}
        className={`flex items-center gap-1.5 px-2 py-1 rounded-md text-xs ${
          disabled ? 'text-gray-300 dark:text-gray-600' : danger ? 'text-red-600 dark:text-red-400' : 'text-gray-500 dark:text-gray-400'
        } ${isOver ? (danger ? 'bg-red-50' : 'bg-blue-50') : ''}`}
      >
        <Icon />
        {label.replace('…', '').replace(' to feature zone', '')}
      </div>
    )
  }

  const tone = disabled
    ? 'border-gray-200 text-gray-400 bg-gray-50 dark:border-gray-700 dark:bg-gray-800'
    : danger
      ? isOver
        ? 'border-solid border-red-700 bg-red-100 text-red-900'
        : 'border-dashed border-red-300 bg-red-50 text-red-700 dark:bg-red-900/20 dark:text-red-300'
      : isOver
        ? 'border-solid border-blue-700 bg-blue-100 text-blue-900'
        : 'border-dashed border-blue-300 bg-blue-50/60 text-blue-800 dark:bg-blue-900/20 dark:text-blue-200'

  return (
    <div
      ref={setNodeRef}
      data-tray-target={action}
      className={`flex items-center justify-center gap-2 h-10 rounded-xl border-2 text-sm font-semibold ${tone} ${
        action === 'return' || action === 'backlog' ? 'flex-[2]' : action === 'nextpi' ? 'flex-[1.2]' : 'flex-[0.8]'
      }`}
    >
      <Icon />
      {label}
    </div>
  )
}

/** One target, with the divider that sets Delete apart from the moves. */
function TargetSlot({ action, compact, nextPiAvailable }: { readonly action: TrayAction; readonly compact: boolean; readonly nextPiAvailable: boolean }) {
  const target = <Target action={action} compact={compact} disabled={action === 'nextpi' && !nextPiAvailable} />
  if (action !== 'delete') return target
  return (
    <>
      <span
        className={compact ? 'w-px h-4 bg-gray-200 dark:bg-gray-700' : 'w-px self-stretch my-3 bg-gray-200 dark:bg-gray-700'}
        aria-hidden="true"
      />
      {target}
    </>
  )
}

/**
 * Drop targets for what is dragged on the board (TRAY_TARGETS): a story or group
 * card, a feature card, or a PBI from a feature zone. Off by default, the tray
 * rises only while one is dragged into the bottom band of the board; with "Keep action rail visible" a slim rail
 * stays docked and opens the same way. Keyboard drags get the tray at once,
 * since there is no pointer to bring near the edge.
 */
export function ActionTray({ viewportRef, nextPiAvailable }: Props) {
  const keepRail = useSettingsStore((s) => s.keepActionRail)
  const setKeepRail = useSettingsStore((s) => s.setKeepActionRail)
  const dragged = useDragStore((s) => s.draggingType)
  const item: TrayItem | null = isTrayItem(dragged) ? dragged : null
  const [nearEdge, setNearEdge] = useState(false)
  const [keyboardDrag, setKeyboardDrag] = useState(false)

  useDndMonitor({
    onDragStart(e) {
      setKeyboardDrag(!('clientY' in e.activatorEvent))
      setNearEdge(false)
    },
    onDragMove(e) {
      const start = e.activatorEvent
      if (!('clientY' in start)) return
      const y = (start as PointerEvent).clientY + e.delta.y
      const bottom = viewportRef.current?.getBoundingClientRect().bottom
      setNearEdge(bottom !== undefined && y >= bottom - TRAY_BAND_PX)
    },
    onDragEnd() {
      setNearEdge(false)
    },
    onDragCancel() {
      setNearEdge(false)
    },
  })

  // The board keeps bottom padding deeper than the band, so the last swimlane can
  // always be scrolled above it and stays usable for sprint moves.
  const open = item !== null && (keyboardDrag || nearEdge)
  // Idle, the docked rail shows a card's targets: the drag it is mostly used for.
  const targets = TRAY_TARGETS[item ?? 'group']
  const label = item === 'feature' ? 'Feature actions' : item === 'pbi' ? 'Story actions' : 'Card actions'

  if (open) {
    return (
      <div
        role="region"
        aria-label={label}
        className="absolute inset-x-0 bottom-0 z-20 flex items-center gap-2 px-3 h-16 bg-white/95 dark:bg-gray-900/95 border-t border-gray-300 dark:border-gray-700 shadow-[0_-6px_16px_rgba(15,23,42,0.08)]"
      >
        <span className="text-xs text-gray-500 dark:text-gray-400 whitespace-nowrap">Drop to</span>
        {targets.map((action) => (
          <TargetSlot key={action} action={action} compact={false} nextPiAvailable={nextPiAvailable} />
        ))}
      </div>
    )
  }

  if (!keepRail) return null

  return (
    <div
      role="region"
      aria-label={label}
      className="absolute inset-x-0 bottom-0 z-20 flex items-center gap-1 px-3 h-[30px] bg-white dark:bg-gray-900 border-t border-gray-200 dark:border-gray-700"
    >
      {targets.map((action) => (
        <TargetSlot key={action} action={action} compact nextPiAvailable={nextPiAvailable} />
      ))}
      <button
        type="button"
        onClick={() => setKeepRail(false)}
        aria-pressed="true"
        aria-label="Hide the action rail"
        title="Hide the action rail"
        className="ml-auto p-1 rounded text-blue-700 bg-blue-50 dark:bg-blue-900/30 dark:text-blue-300"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M9 4h6l-1 6 3 3H7l3-3Z" />
          <path d="M12 13v7" fill="none" />
        </svg>
      </button>
    </div>
  )
}
