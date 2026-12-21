import { useDroppable } from '@dnd-kit/core'
import { sprintColumnProps } from '@/utils/boardLayout'
import { GroupCard } from './GroupCard'
import type { Group } from '@/types'

interface Props {
  readonly swimlaneId: string
  readonly sprintIndex: number
  readonly groups: Group[]
  readonly projectId: string
  readonly featureId?: string
  readonly featureTitle?: string
  /** This cell's column on the board, and the column of the sprint that contains today. */
  readonly column: number
  readonly currentColumn?: number | null
}

/**
 * One sprint's column in a feature's row. The whole column cell takes the drop,
 * as tall as the row and with no gap to its neighbours: a row is as tall as its
 * feature card or its fullest cell, and a pointer under a short cell's cards is
 * still over that sprint. The highlight is the inset box, stretched to match.
 */

export function SprintCell({ swimlaneId, sprintIndex, groups, projectId, featureId, featureTitle, column, currentColumn = null }: Props) {
  const cellGroups = groups.filter((g) => g.sprint_index === sprintIndex)

  const droppableId = featureId
    ? `sprintcell:${swimlaneId}:${featureId}:${sprintIndex}`
    : `sprintcell:${swimlaneId}:${sprintIndex}`

  const { setNodeRef, isOver } = useDroppable({
    id: droppableId,
    // featureId: a story or card only moves within its own feature's row (boardDrop).
    data: { type: 'sprintcell', swimlaneId, featureId: featureId ?? '', sprintIndex },
  })

  const columnProps = sprintColumnProps(column, currentColumn)

  return (
    <div
      {...columnProps}
      ref={setNodeRef}
      // An empty cell has no text until a drag hovers it, so E2E has nothing else
      // to aim at — the same reason backlog-panel and backlog-list carry one.
      data-testid={droppableId}
      data-drop-over={isOver ? '' : undefined}
      className={`${columnProps.className} flex flex-col`}
    >
      <div
        className={`flex-1 m-1.5 p-2 rounded-xl min-h-16 space-y-2 transition-colors ${
          isOver ? 'bg-blue-50/80 dark:bg-blue-900/30 ring-1 ring-blue-200' : ''
        }`}
      >
        {cellGroups.length === 0 && isOver && (
          <p className="text-xs text-blue-400 text-center py-2">Drop group here</p>
        )}
        {cellGroups.map((group) => (
          <GroupCard key={group.system_id} group={group} projectId={projectId} featureTitle={featureTitle} />
        ))}
      </div>
    </div>
  )
}
