import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { groupsApi } from '@/services/groups'
import { pbisApi } from '@/services/pbis'
import { toast } from '@/stores/toastStore'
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
  const qc = useQueryClient()
  const [pending, setPending] = useState<Pending | null>(null)

  function refresh(swimlaneId: string) {
    void qc.invalidateQueries({ queryKey: ['groups', swimlaneId] })
    void qc.invalidateQueries({ queryKey: ['pbis', projectId] })
  }

  function run(call: Promise<unknown>, swimlaneId: string) {
    call
      .then(() => refresh(swimlaneId))
      .catch(() => toast.error('Could not return the story to the feature zone'))
  }

  function request(source: ReturnSource & { readonly swimlaneId: string }) {
    const action = returnActionFor(source)
    if (action.kind === 'unplace') run(pbisApi.unplace(action.pbiId), source.swimlaneId)
    else if (action.kind === 'ungroup') run(groupsApi.delete(action.groupId), source.swimlaneId)
    else setPending({ ...action, swimlaneId: source.swimlaneId })
  }

  const stories = pending?.storyCount === 1 ? '1 story returns' : `${pending?.storyCount ?? 0} stories return`
  const dialog = (
    <ConfirmDialog
      open={!!pending}
      title={`Ungroup "${pending?.name ?? ''}"?`}
      description={`Its ${stories} to the feature zone. The group name is lost.`}
      confirmLabel="Ungroup"
      onConfirm={() => {
        if (pending) run(groupsApi.delete(pending.groupId), pending.swimlaneId)
        setPending(null)
      }}
      onCancel={() => setPending(null)}
    />
  )

  return { request, dialog }
}
