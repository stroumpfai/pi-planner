import { useEffect, useRef, useState } from 'react'
import { useDroppable } from '@dnd-kit/core'
import { useDragStore } from '@/stores/dragStore'
import { useBoardFindStore } from '@/stores/boardFindStore'
import { DIMMED, RowDimScope, useRowMatch } from '@/hooks/useBoardFilterMatch'
import { matchesFeatureQuery } from '@/utils/featureSearch'
import { FeatureCard } from './FeatureCard'
import { SprintCell } from './SprintCell'
import { GroupCard } from './GroupCard'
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
  // A group card of this feature returns here; a feature from another lane moves
  // to this lane. The board's collision offers it to nothing else (boardDrop).
  const { setNodeRef, isOver: highlight } = useDroppable({
    id: `storyhome:${feature.system_id}`,
    data: { type: 'storyhome', featureId: feature.system_id, swimlaneId },
  })
  const returning = useDragStore((s) => s.featureId === feature.system_id)
  // A group whose sprint went away (a removed sprint, a move to a shorter PI)
  // waits here until it is dragged onto a sprint again.
  const unscheduled = groups.filter((g) => g.sprint_index == null)

  // The board's find (UX backlog #8): a match is ringed, the current one more
  // strongly and scrolled to, and everything else steps back.
  const finding = useBoardFindStore((s) => s.query.trim() !== '')
  const isMatch = useBoardFindStore((s) => matchesFeatureQuery(feature, s.query))
  const isCurrent = useBoardFindStore((s) => s.activeId === feature.system_id)
  const rowRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (isCurrent) rowRef.current?.scrollIntoView?.({ block: 'center', inline: 'nearest' })
  }, [isCurrent])
  // Find and filter combine: the row is lit only if it passes both. An unlit row
  // dims whole, here and nowhere below; in a lit row each card answers for itself.
  const match = useRowMatch(feature.system_id)
  const lit = (!finding || isMatch) && (match?.lit ?? true)
  let findRing = ''
  if (finding && isCurrent) findRing = 'rounded-xl2 ring-2 ring-amber-500 ring-offset-1'
  else if (finding && isMatch) findRing = 'rounded-xl2 ring-2 ring-amber-300/70'

  return (
    <RowDimScope match={match} lit={lit}>
      <div
        ref={rowRef}
        data-find-current={isCurrent || undefined}
        data-filter-dim={(match !== null && !match.lit) || undefined}
        className={`flex border-b border-white/50 dark:border-white/5 min-h-16 transition-opacity ${
          lit ? '' : DIMMED
        }`}
      >
        <div
          ref={setNodeRef}
          className={`relative shrink-0 border-r border-white/50 dark:border-white/5 p-2 transition-colors ${
            highlight ? 'bg-blue-50/80 dark:bg-blue-900/30 ring-1 ring-inset ring-blue-300' : ''
          }`}
          style={{ width: 'var(--feature-col-width, 192px)' }}
        >
          {highlight && (
            <p className="absolute inset-x-2 bottom-1 text-[11px] font-medium text-blue-600 text-center pointer-events-none">
              {returning ? 'Return to feature zone' : 'Move to this lane'}
            </p>
          )}
          <div className={findRing}>
            <FeatureCard
              feature={feature}
              projectId={projectId}
              onCreateGroup={(featureId, pbiIds) => setPendingGroup({ featureId, pbiIds })}
            />
          </div>
          {unscheduled.length > 0 && (
            <section aria-label="Not in a sprint" className="mt-2 space-y-1">
              <p className="text-[11px] font-medium text-amber-700 dark:text-amber-400">
                Not in a sprint — drag onto one
              </p>
              {unscheduled.map((group) => (
                <GroupCard key={group.system_id} group={group} projectId={projectId} featureTitle={feature.title} />
              ))}
            </section>
          )}
        </div>

        {sprints.map((sprint, column) => (
          <SprintCell
            key={sprint.system_id}
            swimlaneId={swimlaneId}
            sprintIndex={sprint.sprint_index ?? 0}
            groups={groups}
            projectId={projectId}
            featureId={feature.system_id}
            featureTitle={feature.title}
            column={column}
            currentColumn={currentColumn}
          />
        ))}
      </div>

      {pendingGroup && (
        <CreateGroupModal
          open
          swimlaneId={swimlaneId}
          featureId={pendingGroup.featureId}
          pbiIds={pendingGroup.pbiIds}
          sprintCount={sprints.length}
          onClose={() => setPendingGroup(null)}
        />
      )}
    </RowDimScope>
  )
}
