import { useId, useState } from 'react'
import { useIncrementTerm } from '@/hooks/useIncrementTerm'
import { Link } from 'react-router'
import { useDraggable } from '@dnd-kit/core'
import { useOwnerTeam } from '@/hooks/useOwnerTeam'
import { HALF_DIMMED, useFeatureHalfDimmed } from '@/hooks/useBoardFilterMatch'
import { useCanEditBoard } from '@/hooks/useCanEditBoard'
import { useAuthStore } from '@/stores/authStore'
import { useCancelContinuation, useFeatures, useUpdateFeature } from '@/hooks/useFeatures'
import { usePIs } from '@/hooks/usePIs'
import { usePBIs } from '@/hooks/usePBIs'
import { paths } from '@/routes/paths'
import { toast } from '@/stores/toastStore'
import { PBISelectList } from './PBISelectList'
import { SplitFeatureModal } from './SplitFeatureModal'
import { FeatureFormModal } from './FeatureFormModal'
import { ConfirmDialog } from './ConfirmDialog'
import { ownerMark } from '@/utils/ownership'
import type { Feature } from '@/types'
import type { FeatureDragData } from './BacklogPanel'
import { FEATURE_CARD_ACTIONS, FEATURE_CARD_DRAGGING, FEATURE_CARD_FRAME, FEATURE_CARD_PANEL, FEATURE_CARD_TOGGLE, FeatureCardFace } from './FeatureCardFace'
import { OwnerLabel } from './OwnerLabel'
import { DisclosureIcon } from './DisclosureIcon'

interface Props {
  readonly feature: Feature
  readonly projectId: string
  readonly onCreateGroup?: (featureId: string, pbiIds: string[]) => void
}

// Every PI the whole continuation lineage spans (all transitive predecessors and
// successors, not just the direct neighbours), minus the PI currently being viewed,
// in chronological order (oldest predecessor first, successors last).
function lineagePIs(feature: Feature, allFeatures: readonly Feature[]): string[] {
  const byId = new Map(allFeatures.map((f) => [f.system_id, f]))
  const ancestors: Feature[] = []
  for (
    let cur = feature.continued_from_feature_id ? byId.get(feature.continued_from_feature_id) : undefined;
    cur && !ancestors.includes(cur);
    cur = cur.continued_from_feature_id ? byId.get(cur.continued_from_feature_id) : undefined
  ) {
    ancestors.push(cur)
  }
  ancestors.reverse()

  const descendants: Feature[] = []
  const queue = allFeatures.filter((f) => f.continued_from_feature_id === feature.system_id)
  while (queue.length > 0) {
    const node = queue.shift()!
    if (descendants.some((d) => d.system_id === node.system_id)) continue
    descendants.push(node)
    queue.push(...allFeatures.filter((f) => f.continued_from_feature_id === node.system_id))
  }

  const relatedPIs: string[] = []
  const seen = new Set<string>(feature.pi_id ? [feature.pi_id] : [])
  for (const f of [...ancestors, ...descendants]) {
    if (f.pi_id && !seen.has(f.pi_id)) {
      seen.add(f.pi_id)
      relatedPIs.push(f.pi_id)
    }
  }
  return relatedPIs
}

/** What the PBI toggle says: what is left to place, all placed, or nothing to place. */
function toggleLabel(total: number, toPlace: number): string {
  if (total === 0) return 'No PBIs'
  return toPlace > 0 ? `${toPlace} to place` : 'All placed'
}

export function FeatureCard({ feature, projectId, onCreateGroup }: Props) {
  const t = useIncrementTerm(projectId)
  const [expanded, setExpanded] = useState(false)
  const [selectedPbiIds, setSelectedPbiIds] = useState<Set<string>>(new Set())
  const [splitModalOpen, setSplitModalOpen] = useState(false)
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  const isEditing = useAuthStore((s) => s.isEditing)
  const canEditBoard = useCanEditBoard()
  const updateFeature = useUpdateFeature(projectId)
  const cancelContinuation = useCancelContinuation(projectId)
  const { data: featurePbis = [] } = usePBIs(projectId, feature.system_id)
  const { data: allFeatures = [] } = useFeatures(projectId)
  const { data: pis = [] } = usePIs(projectId)
  const unplacedIds = new Set(featurePbis.filter((p) => p.group_id == null).map((p) => p.system_id))
  const toPlace = unplacedIds.size
  const isFullyPlanned = featurePbis.length > 0 && toPlace === 0
  // A story ticked and then placed (here, or in another tab) is out of the
  // choice: "+ Group" and "→ Move to PI" act on the unplaced ones only.
  const picked = [...selectedPbiIds].filter((id) => unplacedIds.has(id))
  const owner = ownerMark(useOwnerTeam(projectId, feature))
  const ownerLabelId = useId()
  // Lit only through its stories: the card's own part steps half back, its story list does not.
  const halfDimmed = useFeatureHalfDimmed()

  const continuedFrom = allFeatures.find((f) => f.system_id === feature.continued_from_feature_id)
  const continuations = allFeatures.filter((f) => f.continued_from_feature_id === feature.system_id)
  const piName = (piId: string | null) => pis.find((p) => p.system_id === piId)?.name ?? `another ${t.one}`
  const relatedPIs = lineagePIs(feature, allFeatures)
  // A continuation can be cancelled only when it is a leaf (not split further downstream).
  const canCancelContinuation = isEditing && !!continuedFrom && continuations.length === 0

  function handleCancelContinuation() {
    setCancelConfirmOpen(false)
    cancelContinuation.mutate(feature.system_id, {
      onSuccess: () => toast.success('Continuation cancelled'),
      onError: () => toast.error('Failed to cancel continuation'),
    })
  }

  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `feature:${feature.system_id}`,
    disabled: !canEditBoard,
    data: {
      type: 'feature',
      featureId: feature.system_id,
      fromLocation: 'pi',
      fromSwimlaneId: feature.swimlane_id,
    } satisfies FeatureDragData,
  })

  function handleReturnToBacklog() {
    updateFeature.mutate({ featureId: feature.system_id, body: { location: 'backlog' } })
  }

  function togglePbi(pbiId: string) {
    setSelectedPbiIds((prev) => {
      const next = new Set(prev)
      if (next.has(pbiId)) {
        next.delete(pbiId)
      } else {
        next.add(pbiId)
      }
      return next
    })
  }

  function handleCreateGroup() {
    onCreateGroup?.(feature.system_id, picked)
    setSelectedPbiIds(new Set())
    setExpanded(false)
  }

  return (
    <div
      ref={setNodeRef}
      title={owner.label}
      data-filter-dim={halfDimmed ? 'half' : undefined}
      className={`${FEATURE_CARD_FRAME} ${isDragging ? FEATURE_CARD_DRAGGING : owner.strip} ${halfDimmed ? HALF_DIMMED : ''}`}
    >
      <OwnerLabel id={ownerLabelId} mark={owner} />
      <FeatureCardFace
        feature={feature}
        projectId={projectId}
        attributes={attributes}
        listeners={listeners}
        onOpen={() => setEditing(true)}
        owner={owner}
        ownerLabelId={ownerLabelId}
        fullyPlanned={isFullyPlanned}
      />

      {/* Continuation lineage — this feature's work also lives in these PIs */}
      {relatedPIs.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-1 px-3 pb-1 text-xs text-gray-400 dark:text-gray-500">
          <span>⟲ also in</span>
          {relatedPIs.map((piId, idx) => (
            <span key={piId} className="flex items-center gap-x-1">
              {idx > 0 && <span aria-hidden>/</span>}
              {/* draggable={false}: the card is a drag source, and a native link drag
                  would start instead of dnd-kit's. */}
              <Link
                to={paths.pi(projectId, piId)}
                onClick={(e) => e.stopPropagation()}
                draggable={false}
                title={`Jump to ${piName(piId)}`}
                className="hover:text-blue-500 hover:underline"
              >
                {piName(piId)}
              </Link>
            </span>
          ))}
          {canCancelContinuation && (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); setCancelConfirmOpen(true) }}
              disabled={cancelContinuation.isPending}
              title="Move these PBIs back to the origin feature and remove this continuation"
              className="ml-1 hover:text-red-500 hover:underline disabled:cursor-not-allowed"
            >
              ✕ cancel
            </button>
          )}
        </div>
      )}

      {/* Action row */}
      <div className={FEATURE_CARD_ACTIONS}>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); setExpanded((v) => !v) }}
          className={FEATURE_CARD_TOGGLE}
          title={expanded ? 'Hide PBIs' : 'Select PBIs to group'}
          aria-expanded={expanded}
        >
          <DisclosureIcon open={expanded} />
          {toggleLabel(featurePbis.length, toPlace)}
        </button>

        <button
          type="button"
          onClick={handleReturnToBacklog}
          disabled={!isEditing || updateFeature.isPending}
          title={isEditing ? 'Return to backlog' : 'Request Edit Mode to move features'}
          className="text-xs text-gray-400 dark:text-gray-500 hover:text-red-500 disabled:text-gray-200 dark:disabled:text-gray-700 disabled:cursor-not-allowed ml-auto"
        >
          ← Backlog
        </button>
      </div>

      {/* PBI selection panel */}
      {expanded && (
        <div data-stories className={FEATURE_CARD_PANEL}>
          <PBISelectList
            featureId={feature.system_id}
            projectId={projectId}
            selectedIds={selectedPbiIds}
            onToggle={togglePbi}
            swimlaneId={feature.swimlane_id ?? ''}
            canDragToSprint={feature.location === 'pi' && !!feature.swimlane_id && canEditBoard}
          />
          {isEditing && picked.length > 0 && (
            <button
              type="button"
              onClick={handleCreateGroup}
              className="w-full mt-1 text-xs bg-blue-600 text-white rounded-sm px-2 py-1 hover:bg-blue-700"
            >
              + Group {picked.length} PBI{picked.length === 1 ? '' : 's'}
            </button>
          )}
          {isEditing && picked.length > 0 && feature.location === 'pi' && (
            <button
              type="button"
              onClick={() => setSplitModalOpen(true)}
              className="w-full mt-1 text-xs border border-blue-400 text-blue-600 rounded-sm px-2 py-1 hover:bg-blue-50 dark:hover:bg-blue-900/30"
            >
              → Move {picked.length} PBI{picked.length === 1 ? '' : 's'} to {t.One}
            </button>
          )}
        </div>
      )}

      <FeatureFormModal
        projectId={projectId}
        open={editing}
        feature={feature}
        readOnly={!isEditing}
        onClose={() => setEditing(false)}
        onSubmit={(values) => updateFeature.mutateAsync({ featureId: feature.system_id, body: values })}
      />

      <SplitFeatureModal
        open={splitModalOpen}
        projectId={projectId}
        featureId={feature.system_id}
        currentPiId={feature.pi_id}
        currentSwimlaneId={feature.swimlane_id}
        pbiIds={picked}
        onClose={() => {
          setSplitModalOpen(false)
          setSelectedPbiIds(new Set())
          setExpanded(false)
        }}
      />

      <ConfirmDialog
        open={cancelConfirmOpen}
        title="Cancel continuation?"
        description={`The PBIs carried into ${piName(feature.pi_id)} will move back to the origin feature in ${piName(continuedFrom?.pi_id ?? null)} (unsprinted), and this continuation will be removed.`}
        confirmLabel="Cancel continuation"
        destructive
        onConfirm={handleCancelContinuation}
        onCancel={() => setCancelConfirmOpen(false)}
      />
    </div>
  )
}
