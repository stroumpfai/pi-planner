import { useEffect, useState } from 'react'
import { useDndMonitor, useDroppable } from '@dnd-kit/core'
import type { JSX, RefObject } from 'react'
import { useDragStore } from '@/stores/dragStore'
import { inTrayZone, TRAY_HEIGHT_PX, TRAY_TARGETS, TRAY_WIDTH_CSS, type TrayAction, type TrayDropData, type TrayItem } from '@/utils/boardDrop'
import { useSettingsStore } from '@/stores/settingsStore'
import { DEFAULT_TERM, type IncrementTerm } from '@/utils/incrementTerm'

export type { TrayAction, TrayDropData, TrayItem } from '@/utils/boardDrop'

const isTrayItem = (t: string | null): t is TrayItem => t === 'group' || t === 'feature' || t === 'pbi'

interface Props {
  /** The board's scroll viewport; the tray's zone is measured from its bottom edge and its middle. */
  readonly viewportRef: RefObject<HTMLElement | null>
  /** Whether a later open PI exists — without one, "Next PI" cannot take a drop. */
  readonly nextPiAvailable: boolean
  /** What the project calls its increments, for "Next PI…" (D6). */
  readonly term?: IncrementTerm
}

function labels(t: IncrementTerm): Record<TrayAction, string> {
  return {
    return: 'Return to feature zone',
    backlog: 'Backlog',
    nextpi: `Next ${t.One}…`,
    delete: 'Delete…',
  }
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

function Target({ action, compact, disabled, t }: { readonly action: TrayAction; readonly compact: boolean; readonly disabled?: boolean; readonly t: IncrementTerm }) {
  const { setNodeRef, isOver } = useDroppable({
    id: `tray:${action}`,
    data: { type: 'tray', action } satisfies TrayDropData,
    disabled,
  })
  const Icon = ICONS[action]
  const danger = action === 'delete'
  const label = disabled && action === 'nextpi' ? `No later ${t.one}` : labels(t)[action]

  if (compact) {
    return (
      <div
        ref={setNodeRef}
        data-tray-target={action}
        className={`flex items-center gap-1.5 px-2 py-1 rounded-md text-xs ${
          disabled ? 'text-gray-300 dark:text-gray-600' : danger ? 'text-red-600 dark:text-red-400' : 'text-gray-500 dark:text-gray-400'
        } ${isOver ? (danger ? 'bg-red-50 dark:bg-red-900/30' : 'bg-blue-50 dark:bg-blue-900/30') : ''}`}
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
        ? 'border-solid border-red-700 bg-red-100 text-red-900 dark:border-red-400 dark:bg-red-900/40 dark:text-red-200'
        : 'border-dashed border-red-300 bg-red-50 text-red-700 dark:bg-red-900/20 dark:text-red-300'
      : isOver
        ? 'border-solid border-blue-700 bg-blue-100 text-blue-900 dark:border-blue-400 dark:bg-blue-900/40 dark:text-blue-200'
        : 'border-dashed border-blue-300 bg-blue-50/60 text-blue-800 dark:bg-blue-900/20 dark:text-blue-200'

  return (
    <div
      ref={setNodeRef}
      data-tray-target={action}
      className={`flex items-center justify-center gap-2 h-10 rounded-xl border-2 text-sm font-semibold ${tone} ${
        action === 'return' || action === 'backlog' ? 'flex-2' : action === 'nextpi' ? 'flex-[1.2]' : 'flex-[0.8]'
      }`}
    >
      <Icon />
      {label}
    </div>
  )
}

function ScrollHint() {
  return (
    <div className="flex-1 min-w-0 flex items-end justify-center pb-2 overflow-hidden" aria-hidden="true">
      <span className="flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] text-gray-500 dark:text-gray-400 bg-white/80 dark:bg-gray-900/80 whitespace-nowrap">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="m6 9 6 6 6-6" />
        </svg>
        Scroll
      </span>
    </div>
  )
}

/**
 * The tray or rail, centred along the board's bottom edge. The corners either
 * side are no part of it: they stay board, where a feature dragged down keeps
 * the board auto-scrolling, and say so (*scrollHints*) while a feature is dragged.
 */
function BottomDock({ children, scrollHints }: { readonly children: JSX.Element; readonly scrollHints: boolean }) {
  return (
    <div className="absolute inset-x-0 bottom-0 z-20 flex pointer-events-none">
      {scrollHints ? <ScrollHint /> : <div className="flex-1" />}
      <div className="pointer-events-auto" style={{ width: TRAY_WIDTH_CSS }}>{children}</div>
      {scrollHints ? <ScrollHint /> : <div className="flex-1" />}
    </div>
  )
}

/** One target, with the divider that sets Delete apart from the moves. */
function TargetSlot({ action, compact, nextPiAvailable, t }: { readonly action: TrayAction; readonly compact: boolean; readonly nextPiAvailable: boolean; readonly t: IncrementTerm }) {
  const target = <Target action={action} compact={compact} disabled={action === 'nextpi' && !nextPiAvailable} t={t} />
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
 * rises only while one is dragged into the bottom band of the board, under the
 * middle where it rises; with "Keep action rail visible" a slim rail stays
 * docked there and opens the same way. Keyboard drags get the tray at once,
 * since there is no pointer to bring near the edge. Tray and rail leave the
 * bottom corners to the board, which auto-scrolls a feature dragged there.
 */
export function ActionTray({ viewportRef, nextPiAvailable, term = DEFAULT_TERM }: Props) {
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
    onDragEnd() {
      setNearEdge(false)
    },
    onDragCancel() {
      setNearEdge(false)
    },
  })

  // The pointer itself, not dnd-kit's drag delta: that delta grows as the board
  // auto-scrolls, so a pointer worked out from it sinks below the real one and
  // opened the tray before the pointer got there.
  const pointerDrag = item !== null && !keyboardDrag
  useEffect(() => {
    if (!pointerDrag) return
    function onPointerMove(e: PointerEvent) {
      const board = viewportRef.current?.getBoundingClientRect()
      setNearEdge((open) => board !== undefined && inTrayZone(e.clientX, e.clientY, board, open))
    }
    document.addEventListener('pointermove', onPointerMove)
    return () => document.removeEventListener('pointermove', onPointerMove)
  }, [pointerDrag, viewportRef])

  // The board keeps bottom padding deeper than the band, so the last swimlane can
  // always be scrolled above it and stays usable for sprint moves.
  const open = item !== null && (keyboardDrag || nearEdge)
  // Idle, the docked rail shows a card's targets: the drag it is mostly used for.
  const targets = TRAY_TARGETS[item ?? 'group']
  const label = item === 'feature' ? 'Feature actions' : item === 'pbi' ? 'Story actions' : 'Card actions'
  // Cards and PBIs never leave their lane, so the board does not scroll down under them.
  const scrollHints = item === 'feature' && !keyboardDrag

  if (open) {
    return (
      <BottomDock scrollHints={scrollHints}>
        <div
          role="region"
          aria-label={label}
          style={{ height: TRAY_HEIGHT_PX }}
          className="flex items-center gap-2 px-3 bg-white/95 dark:bg-gray-900/95 border-t border-x rounded-t-xl border-gray-300 dark:border-gray-700 shadow-[0_-6px_16px_rgba(15,23,42,0.08)]"
        >
          <span className="text-xs text-gray-500 dark:text-gray-400 whitespace-nowrap">Drop to</span>
          {targets.map((action) => (
            <TargetSlot key={action} action={action} compact={false} nextPiAvailable={nextPiAvailable} t={term} />
          ))}
        </div>
      </BottomDock>
    )
  }

  if (!keepRail) return null

  return (
    <BottomDock scrollHints={false}>
      <div
        role="region"
        aria-label={label}
        className="flex items-center gap-1 px-3 h-[30px] bg-white dark:bg-gray-900 border-t border-x rounded-t-lg border-gray-200 dark:border-gray-700"
      >
        {targets.map((action) => (
          <TargetSlot key={action} action={action} compact nextPiAvailable={nextPiAvailable} t={term} />
        ))}
        <button
          type="button"
          onClick={() => setKeepRail(false)}
          aria-pressed="true"
          aria-label="Hide the action rail"
          title="Hide the action rail"
          className="ml-auto p-1 rounded-sm text-blue-700 bg-blue-50 dark:bg-blue-900/30 dark:text-blue-300"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M9 4h6l-1 6 3 3H7l3-3Z" />
            <path d="M12 13v7" fill="none" />
          </svg>
        </button>
      </div>
    </BottomDock>
  )
}
