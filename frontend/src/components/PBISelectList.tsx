import { useState } from 'react'
import { useDraggable } from '@dnd-kit/core'
import { usePBIs, useUpdatePBI } from '@/hooks/usePBIs'
import { useAuthStore } from '@/stores/authStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { usePresence, type PresencePhase } from '@/hooks/usePresence'
import type { DragListeners } from '@/hooks/usePressToOpen'
import { PBIFormModal } from './PBIFormModal'
import { StoryCard } from './StoryCard'
import type { PBI } from '@/types'

/** A story dragged from its feature's zone. */
export interface PBIDragData {
  type: 'pbi'
  pbiId: string
  pbiLabel: string
  featureId: string
  swimlaneId: string
}

interface Props {
  readonly featureId: string
  readonly projectId: string
  readonly selectedIds: Set<string>
  readonly onToggle: (pbiId: string) => void
  readonly swimlaneId?: string
  readonly canDragToSprint?: boolean
}

/**
 * One story under its feature, as a card: a press opens it, a drag takes it to a
 * sprint or the tray, like a story in a sprint cell. The checkbox beside it picks
 * it for "+ Group" and "→ Move to PI". A planned story (already on a card) is
 * greyed and cannot be picked or dragged; it moves with its card, and still opens.
 * A *leaving* story is on its way out of the list: shown, but out of reach.
 */
function PBISelectRow({ pbi, projectId, selected, onToggle, onOpen, swimlaneId, canDragToSprint, leaving }: {
  readonly pbi: PBI
  readonly projectId: string
  readonly selected: boolean
  readonly onToggle: () => void
  readonly onOpen: () => void
  readonly swimlaneId: string
  readonly canDragToSprint: boolean
  readonly leaving: boolean
}) {
  const isGrouped = pbi.group_id != null
  const draggable = canDragToSprint && !isGrouped && !leaving

  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `pbi:${pbi.system_id}`,
    disabled: !draggable,
    data: {
      type: 'pbi',
      pbiId: pbi.system_id,
      pbiLabel: pbi.title,
      featureId: pbi.parent_feature_system_id,
      swimlaneId,
    } satisfies PBIDragData,
  })

  return (
    <StoryCard
      pbi={pbi}
      projectId={projectId}
      onOpen={onOpen}
      drag={{ setNodeRef, attributes, listeners: listeners as DragListeners | undefined, isDragging }}
      muted={isGrouped}
      leading={
        <input
          type="checkbox"
          aria-label={`Select ${pbi.title}`}
          checked={selected && !isGrouped}
          onChange={onToggle}
          disabled={isGrouped}
          className="shrink-0 ml-2 mt-2 rounded-sm border-gray-300 dark:border-gray-600 text-blue-600 focus:ring-blue-500 disabled:opacity-40"
        />
      }
    />
  )
}

const EXIT_MS = 200

/** How each phase of a row moves: in from above, out to the side as its height folds away. */
const PHASE_CLASS: Record<PresencePhase, string> = {
  enter: 'motion-safe:animate-story-in',
  stay: '',
  leave: 'grid overflow-hidden pointer-events-none animate-story-out *:min-h-0',
}

/**
 * A feature's stories. With "Hide placed stories" (the default) only the ones
 * still to place are listed: a story leaves the list when it is placed in a
 * sprint and comes back when it is unplanned, so what is left shows at a glance.
 */
export function PBISelectList({ featureId, projectId, selectedIds, onToggle, swimlaneId = '', canDragToSprint = false }: Props) {
  const { data: pbis, isLoading } = usePBIs(projectId, featureId)

  if (isLoading) return <p className="text-xs text-gray-400 px-2 py-1">Loading…</p>
  if (!pbis?.length) return <p className="text-xs text-gray-300 px-2 py-1">No PBIs</p>

  return (
    <StoryRows
      pbis={pbis}
      projectId={projectId}
      selectedIds={selectedIds}
      onToggle={onToggle}
      swimlaneId={swimlaneId}
      canDragToSprint={canDragToSprint}
    />
  )
}

/** The loaded list: mounted only once the stories are in, so the first ones do not animate in. */
function StoryRows({ pbis, projectId, selectedIds, onToggle, swimlaneId, canDragToSprint }: {
  readonly pbis: readonly PBI[]
  readonly projectId: string
  readonly selectedIds: Set<string>
  readonly onToggle: (pbiId: string) => void
  readonly swimlaneId: string
  readonly canDragToSprint: boolean
}) {
  const isEditing = useAuthStore((s) => s.isEditing)
  const hidePlaced = useSettingsStore((s) => s.hidePlacedStories)
  const updatePBI = useUpdatePBI(projectId)
  // The open story is held here, not in its row: a story placed while it is open
  // (by another tab, say) leaves the list, and must not take its form with it.
  const [openId, setOpenId] = useState<string | null>(null)
  const listed = hidePlaced ? pbis.filter((p) => p.group_id == null) : pbis
  const rows = usePresence(listed, (p) => p.system_id, EXIT_MS)
  const open = pbis.find((p) => p.system_id === openId)

  return (
    <div className="space-y-1">
      {rows.map(({ item: pbi, key, phase }) => (
        <div
          key={key}
          className={PHASE_CLASS[phase]}
          aria-hidden={phase === 'leave' || undefined}
          inert={phase === 'leave' || undefined}
        >
          <PBISelectRow
            pbi={pbi}
            projectId={projectId}
            selected={selectedIds.has(pbi.system_id)}
            onToggle={() => onToggle(pbi.system_id)}
            onOpen={() => setOpenId(pbi.system_id)}
            swimlaneId={swimlaneId}
            canDragToSprint={canDragToSprint}
            leaving={phase === 'leave'}
          />
        </div>
      ))}
      {listed.length === 0 && (
        <p className="text-xs text-gray-400 dark:text-gray-500 px-2 py-1">All PBIs placed</p>
      )}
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
