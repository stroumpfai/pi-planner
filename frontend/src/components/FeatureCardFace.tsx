import type { useDraggable } from '@dnd-kit/core'
import { usePressToOpen, type DragListeners } from '@/hooks/usePressToOpen'
import { useSettingsStore } from '@/stores/settingsStore'
import type { OwnerMark } from '@/utils/ownership'
import type { Feature } from '@/types'
import { FeatureEffortBadge } from './FeatureEffortBadge'
import { describedBy } from './OwnerLabel'
import { PlaceholderBadge } from './PlaceholderBadge'

/** The frame of a feature card, in the feature column and in the backlog column alike. */
export const FEATURE_CARD_FRAME = 'bg-canvas rounded-xl2 shadow-soft transition-shadow select-none'
/** What a feature card being dragged leaves behind, in place of its owner strip. */
export const FEATURE_CARD_DRAGGING = 'opacity-40 border border-blue-400'
/** The row under the face: the story toggle and the card's own actions. */
export const FEATURE_CARD_ACTIONS = 'flex items-center gap-2 px-3 pb-2'
/** The story toggle in that row. */
export const FEATURE_CARD_TOGGLE = 'inline-flex items-center gap-1 text-xs text-gray-400 dark:text-gray-500 hover:text-blue-500'
/** The panel a card opens under its actions. */
export const FEATURE_CARD_PANEL = 'border-t border-white/60 dark:border-white/10 px-2 py-1.5 space-y-1'

interface Props {
  readonly feature: Feature
  readonly projectId: string
  /** dnd-kit's draggable: its attributes make the face a focusable button. */
  readonly attributes: ReturnType<typeof useDraggable>['attributes']
  readonly listeners: DragListeners | undefined
  /** Opens the feature's form. */
  readonly onOpen: () => void
  /** The owner, for the tooltip. */
  readonly owner: OwnerMark
  /** The id of the element that says the owner in words (`OwnerLabel`). */
  readonly ownerLabelId: string
  /** Every story is in a sprint: the ✓. The slot is kept either way, so the columns line up. */
  readonly fullyPlanned?: boolean
}

/**
 * The face of a feature card: title with optional ID, placeholder badge, effort
 * and the ✓ slot. Like a story card, a press opens the feature and a drag past
 * the board's 6 px moves it; Enter opens it, Space picks it up.
 *
 * The grid mirrors the group-card story rows: title | effort (36px) | ✓ (auto).
 */
export function FeatureCardFace({ feature, projectId, attributes, listeners, onOpen, owner, ownerLabelId, fullyPlanned = false }: Props) {
  const showIds = useSettingsStore((s) => s.showIds)
  const press = usePressToOpen(onOpen, listeners)
  const idPrefix = showIds && feature.id != null ? `[${feature.id}] ` : ''

  return (
    <div
      {...attributes}
      {...listeners}
      onPointerDown={press.onPointerDown}
      onKeyDown={press.onKeyDown}
      onClick={press.onClick}
      aria-label={`${feature.title} — open`}
      aria-describedby={describedBy(attributes['aria-describedby'], ownerLabelId)}
      className="grid grid-cols-[minmax(0,1fr)_36px_auto] items-start gap-x-0.5 px-3 py-2 rounded-xl2 cursor-pointer active:shadow-soft-inset focus:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-400"
    >
      <span
        className="text-sm text-gray-900 dark:text-gray-100 leading-snug min-w-0 line-clamp-2 wrap-break-word"
        title={`${feature.title}\n${owner.label}`}
      >
        <span className="text-gray-400 dark:text-gray-500 font-mono text-xs">{idPrefix}</span>
        {feature.title}
        <PlaceholderBadge feature={feature} />
      </span>
      <div className="flex items-center justify-center">
        <FeatureEffortBadge feature={feature} projectId={projectId} />
      </div>
      <div className="flex items-center justify-center">
        {fullyPlanned && (
          <span
            className="text-xs bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300 rounded-full shadow-soft-sm px-1.5 py-0.5 font-medium"
            title="All PBIs assigned to sprints"
          >
            ✓
          </span>
        )}
      </div>
    </div>
  )
}
