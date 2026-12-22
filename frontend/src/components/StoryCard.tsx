import { useId, type ReactNode } from 'react'
import type { useDraggable } from '@dnd-kit/core'
import { useEffortUnit } from '@/hooks/useProjects'
import { useOwnerTeam } from '@/hooks/useOwnerTeam'
import { DIMMED, useStoryDimmed } from '@/hooks/useBoardFilterMatch'
import { usePressToOpen, type DragListeners } from '@/hooks/usePressToOpen'
import { useSettingsStore } from '@/stores/settingsStore'
import { ownerMark } from '@/utils/ownership'
import { OwnerLabel, describedBy } from './OwnerLabel'
import { ProgressIcon, useProgress } from './ProgressIcon'
import type { PBI } from '@/types'

export const CARD_BASE = 'rounded-xl2 transition-shadow select-none'
/** A done story sinks into the board: flatter, on the band colour. */
export const CARD_SURFACE = 'bg-canvas shadow-soft'
export const CARD_SURFACE_DONE = 'bg-band shadow-soft-sm'
/** A card being dragged leaves this outline behind. */
export const CARD_DRAGGING = 'opacity-40 border border-dashed border-blue-400'

/**
 * A story's line: icon, badges, title, effort. It wraps, so in a narrow card the
 * effort pill drops to a second line, right-aligned, instead of leaving the card.
 */
export const STORY_LINE = 'flex flex-wrap items-start gap-1.5'

interface StoryTextProps {
  readonly pbi: PBI | undefined
  readonly fallbackTitle: string
  readonly muted?: boolean
  /** The owner in words, added to the tooltip under the title. */
  readonly ownerLabel?: string
}

/** The visible text of a story: optional ID, then the title. Never narrower than 3rem: past that, its line wraps. */
export function StoryText({ pbi, fallbackTitle, muted = false, ownerLabel }: StoryTextProps) {
  const showIds = useSettingsStore((s) => s.showIds)
  const title = pbi?.title ?? fallbackTitle
  const tone = muted ? 'text-gray-500 dark:text-gray-400' : 'text-gray-700 dark:text-gray-200'
  return (
    <span className={`line-clamp-2 wrap-break-word text-xs ${tone} flex-1 min-w-12`} title={ownerLabel ? `${title}\n${ownerLabel}` : title}>
      {showIds && pbi?.id != null && <span className="font-mono text-gray-500 dark:text-gray-400">[{pbi.id}] </span>}
      {title}
    </span>
  )
}

export function EffortPill({ pbi, projectId }: { readonly pbi: PBI | undefined; readonly projectId: string }) {
  const effortUnit = useEffortUnit(projectId)
  const showEffortUnit = useSettingsStore((s) => s.showEffortUnit)
  if (pbi?.effort == null) return null
  return (
    <span className="ml-auto shrink-0 text-xs font-mono bg-band text-gray-500 dark:text-gray-400 px-1.5 py-0.5 rounded-full whitespace-nowrap">
      {pbi.effort}{showEffortUnit ? effortUnit : ''}
    </span>
  )
}

export function BugBadge() {
  return (
    <span className="shrink-0 text-xs font-medium bg-red-50 dark:bg-red-900/30 text-red-600 dark:text-red-400 border border-red-200 dark:border-red-800 px-1.5 rounded-sm">
      Bug
    </span>
  )
}

interface Props {
  readonly pbi: PBI
  readonly projectId: string
  /** Opens the story's form: editable or read-only, as the caller decides. */
  readonly onOpen: () => void
  /** dnd-kit's draggable, when the card is a drag source; without it the card only opens. */
  readonly drag?: {
    readonly setNodeRef: (el: HTMLElement | null) => void
    readonly attributes: ReturnType<typeof useDraggable>['attributes']
    readonly listeners: DragListeners | undefined
    readonly isDragging: boolean
  }
  /** Beside the face, before it, and outside what opens or drags: a checkbox. */
  readonly leading?: ReactNode
  /** Beside the face, after it, and outside what opens or drags: a delete button. */
  readonly trailing?: ReactNode
  /** Greyed text, for a story already planned on a card. */
  readonly muted?: boolean
}

/**
 * A story as a card, wherever it is listed: the same face as a lone story in a
 * sprint cell, and the same handling. A press opens it, a drag past the board's
 * 6 px moves it (usePressToOpen); Enter opens it, Space picks it up. Anything
 * else on the card (*leading*, *trailing*) sits beside the face, so ticking or
 * deleting never opens the story or starts a drag.
 *
 * The strip is the story's effective owner — its own team, else its feature's,
 * else the project's default team — which is not always its feature's.
 */
export function StoryCard({ pbi, projectId, onOpen, drag, leading, trailing, muted = false }: Props) {
  const progress = useProgress(projectId, pbi)
  const owner = ownerMark(useOwnerTeam(projectId, pbi, pbi.parent_feature_system_id))
  const ownerLabelId = useId()
  const press = usePressToOpen(onOpen, drag?.listeners)
  const done = progress?.category === 'done'

  const surface = done ? CARD_SURFACE_DONE : CARD_SURFACE
  const frame = drag?.isDragging ? CARD_DRAGGING : owner.strip
  // The board's filter: a story it does not light steps back, and still opens and drags.
  // The outline a dragged card leaves has its own opacity; the two are never both on.
  const dimmed = useStoryDimmed(pbi.system_id) && !drag?.isDragging

  return (
    <div
      ref={drag?.setNodeRef}
      title={owner.label}
      data-filter-dim={dimmed || undefined}
      className={`group flex items-start ${CARD_BASE} ${surface} ${frame} ${dimmed ? DIMMED : ''}`}
    >
      {leading}
      <div
        role="button"
        tabIndex={0}
        {...drag?.attributes}
        {...drag?.listeners}
        onPointerDown={press.onPointerDown}
        onKeyDown={press.onKeyDown}
        onClick={press.onClick}
        aria-label={`${pbi.title} — open`}
        aria-describedby={describedBy(drag?.attributes['aria-describedby'], ownerLabelId)}
        className={`flex-1 min-w-0 ${STORY_LINE} px-2 py-1.5 rounded-xl2 cursor-pointer active:shadow-soft-inset focus:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-400`}
      >
        {progress && <ProgressIcon category={progress.category} state={progress.state} />}
        {pbi.item_type === 'bug' && <BugBadge />}
        <StoryText pbi={pbi} fallbackTitle={pbi.title} muted={muted || done} ownerLabel={owner.label} />
        <EffortPill pbi={pbi} projectId={projectId} />
      </div>
      <OwnerLabel id={ownerLabelId} mark={owner} />
      {trailing}
    </div>
  )
}
