import { useState } from 'react'
import { useDraggable } from '@dnd-kit/core'
import { useCanEditBoard } from '@/hooks/useCanEditBoard'
import { useUpdateFeature } from '@/hooks/useFeatures'
import { useUpdatePBI } from '@/hooks/usePBIs'
import { usePressToOpen } from '@/hooks/usePressToOpen'
import { useAuthStore } from '@/stores/authStore'
import { useSettingsStore } from '@/stores/settingsStore'
import type { Feature, PBI } from '@/types'
import type { FeatureDragData } from './BacklogPanel'
import { FeatureEffortBadge } from './FeatureEffortBadge'
import { FeatureFormModal } from './FeatureFormModal'
import { PBIFormModal } from './PBIFormModal'
import { PlaceholderBadge } from './PlaceholderBadge'
import { StoryCard } from './StoryCard'
import { DisclosureIcon } from './DisclosureIcon'

interface Props {
  readonly feature: Feature
  readonly projectId: string
  /** The feature's PBIs and bugs; undefined while they load. */
  readonly stories: readonly PBI[] | undefined
}

/** What the toggle says: how many PBIs and bugs the feature holds. */
function storiesLabel(stories: readonly PBI[]): string {
  const bugs = stories.filter((s) => s.item_type === 'bug').length
  const pbis = stories.length - bugs
  const parts = [
    pbis > 0 && `${pbis} PBI${pbis === 1 ? '' : 's'}`,
    bugs > 0 && `${bugs} bug${bugs === 1 ? '' : 's'}`,
  ].filter(Boolean)
  return parts.length > 0 ? parts.join(' · ') : 'No PBIs'
}

/**
 * A feature in the board's backlog column. Its face handles like a feature card
 * on the board: a press opens the feature (read-only without the lock), a held
 * press moved past 6 px drags it onto a swimlane; Enter opens it, Space picks it
 * up. Below the face, a toggle lists its PBIs and bugs to look at and open,
 * so its content can be checked without planning it. They neither drag nor
 * select: the feature is in no PI, so there is no sprint to put them in.
 */
export function BacklogFeatureCard({ feature, projectId, stories }: Props) {
  const [expanded, setExpanded] = useState(false)
  const [editing, setEditing] = useState(false)
  const isEditing = useAuthStore((s) => s.isEditing)
  const showIds = useSettingsStore((s) => s.showIds)
  const canEditBoard = useCanEditBoard()
  const updateFeature = useUpdateFeature(projectId)
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `feature:${feature.system_id}`,
    disabled: !canEditBoard,
    data: {
      type: 'feature',
      featureId: feature.system_id,
      fromLocation: 'backlog',
    } satisfies FeatureDragData,
  })
  const press = usePressToOpen(() => setEditing(true), listeners)

  const displayId = showIds && feature.id != null ? `[${feature.id}] ` : ''
  const hasStories = !!stories && stories.length > 0

  return (
    <div
      ref={setNodeRef}
      className={`rounded-lg bg-canvas text-sm select-none transition-all ${
        isDragging
          ? 'opacity-40 shadow-soft-sm border border-blue-300'
          : 'shadow-soft-sm hover:shadow-soft'
      } text-gray-800 dark:text-gray-200`}
    >
      {/* The face: title | effort. dnd-kit's attributes make it a focusable button. */}
      <div
        {...attributes}
        {...listeners}
        onPointerDown={press.onPointerDown}
        onKeyDown={press.onKeyDown}
        onClick={press.onClick}
        aria-label={`${feature.title} — open`}
        className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-1 px-2 pt-1.5 pb-0.5 rounded-lg cursor-pointer active:shadow-soft-inset focus:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-400"
      >
        <span className="min-w-0 line-clamp-2 wrap-break-word" title={feature.title}>
          {displayId && <span className="font-mono text-xs text-gray-400">{displayId}</span>}
          <span className="text-gray-800 dark:text-gray-200">{feature.title}</span>
          <PlaceholderBadge feature={feature} />
        </span>
        <FeatureEffortBadge feature={feature} projectId={projectId} />
      </div>

      <div className="px-2 pb-1.5">
        {hasStories ? (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            title={expanded ? 'Hide PBIs' : 'Show PBIs'}
            className="inline-flex items-center gap-1 text-xs text-gray-400 dark:text-gray-500 hover:text-blue-500"
          >
            <DisclosureIcon open={expanded} />
            {storiesLabel(stories)}
          </button>
        ) : (
          <span className="text-xs text-gray-300 dark:text-gray-600">{stories ? storiesLabel(stories) : '…'}</span>
        )}
      </div>

      {expanded && hasStories && <StoryList stories={stories} projectId={projectId} />}

      <FeatureFormModal
        projectId={projectId}
        open={editing}
        feature={feature}
        readOnly={!isEditing}
        onClose={() => setEditing(false)}
        onSubmit={(values) => updateFeature.mutateAsync({ featureId: feature.system_id, body: values })}
      />
    </div>
  )
}

/** The feature's stories, to look at: a press opens one, editable in edit mode, read-only otherwise. */
function StoryList({ stories, projectId }: { readonly stories: readonly PBI[]; readonly projectId: string }) {
  const isEditing = useAuthStore((s) => s.isEditing)
  const updatePBI = useUpdatePBI(projectId)
  // Held by id, not by row: a story edited away from this feature must not take its form with it.
  const [openId, setOpenId] = useState<string | null>(null)
  const open = stories.find((s) => s.system_id === openId)

  return (
    <div className="border-t border-white/60 dark:border-white/10 px-1.5 py-1.5 space-y-1">
      {stories.map((pbi) => (
        <StoryCard key={pbi.system_id} pbi={pbi} projectId={projectId} onOpen={() => setOpenId(pbi.system_id)} />
      ))}
      {open && (
        <PBIFormModal
          projectId={projectId}
          open
          pbi={open}
          readOnly={!isEditing}
          onClose={() => setOpenId(null)}
          onSubmit={(values) => updatePBI.mutateAsync({ pbiId: open.system_id, body: values })}
        />
      )}
    </div>
  )
}
