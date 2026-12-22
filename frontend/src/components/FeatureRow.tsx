import { useId, useState } from 'react'
import type { Feature } from '@/types'
import { FeatureFormModal } from './FeatureFormModal'
import { ConfirmDialog } from './ConfirmDialog'
import { PBIList } from './PBIList'
import { ItemDeleteButton } from './ItemDeleteButton'
import { useUpdateFeature, useDeleteFeature } from '@/hooks/useFeatures'
import { useOwnerTeam } from '@/hooks/useOwnerTeam'
import { useAuthStore } from '@/stores/authStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { ownerMark } from '@/utils/ownership'
import { OwnerLabel } from './OwnerLabel'
import { PlaceholderBadge } from './PlaceholderBadge'
import { FeatureEffortBadge } from './FeatureEffortBadge'
import { DisclosureIcon } from './DisclosureIcon'

interface Props {
  readonly feature: Feature
  readonly projectId: string
}

export function FeatureRow({ feature, projectId }: Props) {
  const [expanded, setExpanded] = useState(false)
  const [editing, setEditing] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const isEditing = useAuthStore((s) => s.isEditing)
  const showIds = useSettingsStore((s) => s.showIds)

  const updateFeature = useUpdateFeature(projectId)
  const deleteFeature = useDeleteFeature(projectId)

  const owner = ownerMark(useOwnerTeam(projectId, feature))
  const ownerLabelId = useId()

  const displayId = showIds && feature.id != null ? `[${feature.id}] ` : ''

  return (
    <div className="border-b border-gray-100 dark:border-gray-700 last:border-0">
      {/* The strip is the feature's owner; its stories below carry their own. */}
      <div title={owner.label} className={`flex items-center gap-2 px-4 py-2.5 hover:bg-gray-50 dark:hover:bg-band/40 group ${owner.strip}`}>
        {/* Expand toggle */}
        <button
          onClick={() => setExpanded((e) => !e)}
          className="flex items-center justify-center text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300 w-5 shrink-0"
          aria-label={expanded ? 'Collapse' : 'Expand'}
          aria-expanded={expanded}
        >
          <DisclosureIcon open={expanded} />
        </button>

        {/* Title — a click opens the feature, editable in edit mode and read-only
            otherwise, as a press on a card does on the board. */}
        <button
          type="button"
          onClick={() => setEditing(true)}
          aria-label={`${feature.title} — open`}
          aria-describedby={ownerLabelId}
          className="flex-1 min-w-0 text-left text-sm text-gray-900 dark:text-gray-100 truncate cursor-pointer rounded-sm hover:text-blue-600 dark:hover:text-blue-400 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-400"
        >
          {displayId && <span className="font-mono text-gray-500 dark:text-gray-400">{displayId}</span>}
          {feature.title}
          <PlaceholderBadge feature={feature} />
        </button>
        <OwnerLabel id={ownerLabelId} mark={owner} />

        {/* Trailing controls, mirroring the cards: delete, effort.
            Delete is hover-revealed and only in edit mode. */}
        {isEditing && <ItemDeleteButton onActivate={() => setConfirming(true)} />}

        <FeatureEffortBadge feature={feature} projectId={projectId} />
      </div>

      {expanded && (
        <div className="pl-9 pr-4 pb-2">
          <PBIList featureId={feature.system_id} projectId={projectId} />
        </div>
      )}

      <FeatureFormModal
        projectId={projectId}
        open={editing}
        feature={feature}
        readOnly={!isEditing}
        onClose={() => setEditing(false)}
        onSubmit={(values) =>
          updateFeature.mutateAsync({ featureId: feature.system_id, body: values })
        }
      />

      <ConfirmDialog
        open={confirming}
        title="Delete feature"
        description={`"${feature.title}" and all its PBIs will be permanently deleted.`}
        confirmLabel="Delete"
        destructive
        onConfirm={() => { deleteFeature.mutate(feature.system_id); setConfirming(false) }}
        onCancel={() => setConfirming(false)}
      />
    </div>
  )
}
