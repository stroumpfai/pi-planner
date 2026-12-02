import { useState } from 'react'
import { useReturnCard } from '@/hooks/useBoardDrops'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import type { GroupDragData } from '@/components/GroupCard'

export type ReturnAction =
  | { readonly kind: 'unplace'; readonly pbiId: string }
  | { readonly kind: 'ungroup'; readonly groupId: string }
  | { readonly kind: 'confirm-ungroup'; readonly groupId: string; readonly name: string; readonly storyCount: number }

type ReturnSource = Pick<GroupDragData, 'groupId' | 'storyId' | 'isImplicit' | 'label' | 'storyCount'>

/**
 * What sending a sprint card back to its feature zone means.
 *
 * A lone story goes straight back: an implicit group is unplaced through its
 * story; a group renamed to its story's title is simply ungrouped. A named group
 * asks first, because ungrouping loses its name and the app has no undo. Both
 * paths end in the same state (no group, no swimlane — see DELETE /groups).
 */
export function returnActionFor(source: ReturnSource): ReturnAction {
  if (source.storyId) {
    return source.isImplicit
      ? { kind: 'unplace', pbiId: source.storyId }
      : { kind: 'ungroup', groupId: source.groupId }
  }
  return { kind: 'confirm-ungroup', groupId: source.groupId, name: source.label, storyCount: source.storyCount }
}

type Pending = Extract<ReturnAction, { kind: 'confirm-ungroup' }> & { readonly swimlaneId: string }

/**
 * Sends a dragged story or group back to its feature zone, confirming first for
 * a named group. Render `dialog` once; call `request` from a drop handler.
 */
export function useReturnToFeatureZone(projectId: string) {
  const returnCard = useReturnCard(projectId)
  const [pending, setPending] = useState<Pending | null>(null)

  function request(source: ReturnSource & { readonly swimlaneId: string }) {
    const action = returnActionFor(source)
    if (action.kind === 'confirm-ungroup') {
      setPending({ ...action, swimlaneId: source.swimlaneId })
      return
    }
    returnCard.mutate({
      groupId: source.groupId,
      swimlaneId: source.swimlaneId,
      unplacePbiId: action.kind === 'unplace' ? action.pbiId : null,
    })
  }

  const stories = pending?.storyCount === 1 ? '1 story returns' : `${pending?.storyCount ?? 0} stories return`
  const dialog = (
    <ConfirmDialog
      open={!!pending}
      title={`Ungroup "${pending?.name ?? ''}"?`}
      description={`Its ${stories} to the feature zone. The group name is lost.`}
      confirmLabel="Ungroup"
      onConfirm={() => {
        if (pending) returnCard.mutate({ groupId: pending.groupId, swimlaneId: pending.swimlaneId, unplacePbiId: null })
        setPending(null)
      }}
      onCancel={() => setPending(null)}
    />
  )

  return { request, dialog }
}
