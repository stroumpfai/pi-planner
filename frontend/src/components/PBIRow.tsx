import { useState } from 'react'
import type { PBI } from '@/types'
import { PBIFormModal } from './PBIFormModal'
import { ConfirmDialog } from './ConfirmDialog'
import { ItemDeleteButton } from './ItemDeleteButton'
import { StoryCard } from './StoryCard'
import { useUpdatePBI, useDeletePBI } from '@/hooks/usePBIs'
import { useAuthStore } from '@/stores/authStore'

interface Props {
  readonly pbi: PBI
  readonly projectId: string
}

/**
 * A story in the Backlog page's list, as a card: a press opens it, as on the
 * board, editable in edit mode and read-only otherwise. In edit mode the card
 * also offers Delete; the board has its tray for that, the backlog does not.
 */
export function PBIRow({ pbi, projectId }: Props) {
  const [editing, setEditing] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const isEditing = useAuthStore((s) => s.isEditing)

  const updatePBI = useUpdatePBI(projectId)
  const deletePBI = useDeletePBI(projectId)

  return (
    <>
      <StoryCard
        pbi={pbi}
        projectId={projectId}
        onOpen={() => setEditing(true)}
        trailing={isEditing && (
          <span className="flex self-center pr-2">
            <ItemDeleteButton onActivate={() => setConfirming(true)} />
          </span>
        )}
      />

      <PBIFormModal
        projectId={projectId}
        open={editing}
        pbi={pbi}
        readOnly={!isEditing}
        onClose={() => setEditing(false)}
        onSubmit={(values) => updatePBI.mutateAsync({ pbiId: pbi.system_id, body: values })}
      />

      <ConfirmDialog
        open={confirming}
        title="Delete PBI"
        description={`"${pbi.title}" will be permanently deleted.`}
        confirmLabel="Delete"
        destructive
        onConfirm={() => { deletePBI.mutate(pbi.system_id); setConfirming(false) }}
        onCancel={() => setConfirming(false)}
      />
    </>
  )
}
