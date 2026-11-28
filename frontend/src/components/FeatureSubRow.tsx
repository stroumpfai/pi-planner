import { useState } from 'react'
import { useDroppable } from '@dnd-kit/core'
import { sprintColumnProps } from '@/utils/boardLayout'
import { useDragStore } from '@/stores/dragStore'
import { FeatureCard } from './FeatureCard'
import { SprintCell } from './SprintCell'
import { CreateGroupModal } from './CreateGroupModal'
import type { Feature, Group, Sprint } from '@/types'

interface Props {
  readonly feature: Feature
  readonly sprints: Sprint[]
  readonly groups: Group[]
  readonly projectId: string
  readonly swimlaneId: string
  /** Column of the sprint that contains today, tinted; null when today is in none. */
  readonly currentColumn?: number | null
}

export function FeatureSubRow({ feature, sprints, groups, projectId, swimlaneId, currentColumn = null }: Props) {
  const [pendingGroup, setPendingGroup] = useState<{ featureId: string; pbiIds: string[] } | null>(null)
  // A story or group card of this feature can be dropped back here (it never
  // accepts another feature's cards — handleDragEnd checks the feature too).
  const { setNodeRef, isOver } = useDroppable({
    id: `storyhome:${feature.system_id}`,
    data: { type: 'storyhome', featureId: feature.system_id, swimlaneId },
  })
  const returning = useDragStore((s) => s.featureId === feature.system_id)
  const highlight = returning && isOver

  return (
    <>
      <div className="flex border-b border-white/50 dark:border-white/5 min-h-16">
        <div
          ref={setNodeRef}
          className={`relative flex-shrink-0 border-r border-white/50 dark:border-white/5 p-2 transition-colors ${
            highlight ? 'bg-blue-50/80 ring-1 ring-inset ring-blue-300' : ''
          }`}
          style={{ width: 'var(--feature-col-width, 192px)' }}
        >
          {highlight && (
            <p className="absolute inset-x-2 bottom-1 text-[11px] font-medium text-blue-600 text-center pointer-events-none">
              Return to feature zone
            </p>
          )}
          <FeatureCard
            feature={feature}
            projectId={projectId}
            onCreateGroup={(featureId, pbiIds) => setPendingGroup({ featureId, pbiIds })}
          />
        </div>

        {sprints.map((sprint, column) => (
          <div key={sprint.system_id} {...sprintColumnProps(column, currentColumn)}>
            <SprintCell
              swimlaneId={swimlaneId}
              sprintIndex={sprint.sprint_index ?? 0}
              groups={groups}
              projectId={projectId}
              featureId={feature.system_id}
              featureTitle={feature.title}
            />
          </div>
        ))}
      </div>

      {pendingGroup && (
        <CreateGroupModal
          open
          swimlaneId={swimlaneId}
          featureId={pendingGroup.featureId}
          pbiIds={pendingGroup.pbiIds}
          onClose={() => setPendingGroup(null)}
        />
      )}
    </>
  )
}
