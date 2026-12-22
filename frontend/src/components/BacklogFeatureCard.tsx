import { useId, useState } from 'react'
import { useDraggable } from '@dnd-kit/core'
import { useCanEditBoard } from '@/hooks/useCanEditBoard'
import { useUpdateFeature } from '@/hooks/useFeatures'
import { useOwnerTeam } from '@/hooks/useOwnerTeam'
import { HALF_DIMMED, useFeatureHalfDimmed } from '@/hooks/useBoardFilterMatch'
import { useUpdatePBI } from '@/hooks/usePBIs'
import { useAuthStore } from '@/stores/authStore'
import { ownerMark } from '@/utils/ownership'
import type { Feature, PBI } from '@/types'
import type { FeatureDragData } from './BacklogPanel'
import { FEATURE_CARD_ACTIONS, FEATURE_CARD_DRAGGING, FEATURE_CARD_FRAME, FEATURE_CARD_PANEL, FEATURE_CARD_TOGGLE, FeatureCardFace } from './FeatureCardFace'
import { FeatureFormModal } from './FeatureFormModal'
import { PBIFormModal } from './PBIFormModal'
import { OwnerLabel } from './OwnerLabel'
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
 * A feature in the board's backlog column. It has the feature column card's
 * frame, face and owner strip (`FeatureCardFace`), and handles like it: a press opens the feature (read-only without the lock), a held
 * press moved past 6 px drags it onto a swimlane; Enter opens it, Space picks it
 * up. Below the face, a toggle lists its PBIs and bugs to look at and open,
 * so its content can be checked without planning it. They neither drag nor
 * select: the feature is in no PI, so there is no sprint to put them in.
 */
export function BacklogFeatureCard({ feature, projectId, stories }: Props) {
  const [expanded, setExpanded] = useState(false)
  const [editing, setEditing] = useState(false)
  const isEditing = useAuthStore((s) => s.isEditing)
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
  const owner = ownerMark(useOwnerTeam(projectId, feature))
  const ownerLabelId = useId()
  const hasStories = !!stories && stories.length > 0
  // Lit only through its stories: the card's own part steps half back, its story list does not.
  const halfDimmed = useFeatureHalfDimmed()

  return (
    <div
      ref={setNodeRef}
      title={owner.label}
      data-filter-dim={halfDimmed ? 'half' : undefined}
      className={`${FEATURE_CARD_FRAME} ${isDragging ? FEATURE_CARD_DRAGGING : owner.strip} ${halfDimmed ? HALF_DIMMED : ''}`}
    >
      <OwnerLabel id={ownerLabelId} mark={owner} />
      {/* No ✓ here: nothing in the backlog is placed. Its slot stays, so the effort lines up with the board's. */}
      <FeatureCardFace
        feature={feature}
        projectId={projectId}
        attributes={attributes}
        listeners={listeners}
        onOpen={() => setEditing(true)}
        owner={owner}
        ownerLabelId={ownerLabelId}
      />

      {/* The card's own action row: the story count. No "← Backlog", no group or split actions. */}
      <div className={FEATURE_CARD_ACTIONS}>
        {hasStories ? (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            title={expanded ? 'Hide PBIs' : 'Show PBIs'}
            className={FEATURE_CARD_TOGGLE}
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
    <div data-stories className={FEATURE_CARD_PANEL}>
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
