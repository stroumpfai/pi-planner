import { useState } from 'react'
import { useDraggable } from '@dnd-kit/core'
import { usePBIs, useUpdatePBI } from '@/hooks/usePBIs'
import { useAuthStore } from '@/stores/authStore'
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
 */
function PBISelectRow({ pbi, projectId, selected, onToggle, swimlaneId, canDragToSprint }: {
  readonly pbi: PBI
  readonly projectId: string
  readonly selected: boolean
  readonly onToggle: () => void
  readonly swimlaneId: string
  readonly canDragToSprint: boolean
}) {
  const isEditing = useAuthStore((s) => s.isEditing)
  const updatePBI = useUpdatePBI(projectId)
  const [editing, setEditing] = useState(false)
  const isGrouped = pbi.group_id != null
  const draggable = canDragToSprint && !isGrouped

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
    <>
      <StoryCard
        pbi={pbi}
        projectId={projectId}
        onOpen={() => setEditing(true)}
        drag={{ setNodeRef, attributes, listeners: listeners as DragListeners | undefined, isDragging }}
        muted={isGrouped}
        leading={
          <input
            type="checkbox"
            aria-label={`Select ${pbi.title}`}
            checked={selected}
            onChange={onToggle}
            disabled={isGrouped}
            className="shrink-0 ml-2 mt-2 rounded border-gray-300 text-blue-600 focus:ring-blue-500 disabled:opacity-40"
          />
        }
      />
      <PBIFormModal
        projectId={projectId}
        open={editing}
        pbi={pbi}
        readOnly={!isEditing}
        onClose={() => setEditing(false)}
        onSubmit={(values) => updatePBI.mutateAsync({ pbiId: pbi.system_id, body: values })}
      />
    </>
  )
}

export function PBISelectList({ featureId, projectId, selectedIds, onToggle, swimlaneId = '', canDragToSprint = false }: Props) {
  const { data: pbis, isLoading } = usePBIs(projectId, featureId)

  if (isLoading) return <p className="text-xs text-gray-400 px-2 py-1">Loading…</p>
  if (!pbis?.length) return <p className="text-xs text-gray-300 px-2 py-1">No PBIs</p>

  return (
    <div className="space-y-1">
      {pbis.map((pbi) => (
        <PBISelectRow
          key={pbi.system_id}
          pbi={pbi}
          projectId={projectId}
          selected={selectedIds.has(pbi.system_id)}
          onToggle={() => onToggle(pbi.system_id)}
          swimlaneId={swimlaneId}
          canDragToSprint={canDragToSprint}
        />
      ))}
    </div>
  )
}
