import { closestCenter, pointerWithin, type CollisionDetection, type DroppableContainer } from '@dnd-kit/core'
import type { FeatureDragData } from '@/components/BacklogPanel'
import type { GroupDragData } from '@/components/GroupCard'
import type { PBIDragData } from '@/components/PBIRow'

export type TrayAction = 'return' | 'backlog' | 'nextpi' | 'delete'

/** What is being dragged: a story or group card, a feature card, or a PBI from a feature zone. */
export type TrayItem = 'group' | 'feature' | 'pbi'

/**
 * The targets each dragged item gets (ADR 0021). A card returns to its feature
 * zone, a feature to the backlog; a PBI from the zone is already there.
 */
export const TRAY_TARGETS: Record<TrayItem, readonly TrayAction[]> = {
  group: ['return', 'nextpi', 'delete'],
  feature: ['backlog', 'nextpi', 'delete'],
  pbi: ['nextpi', 'delete'],
}

/** What a tray target's droppable carries. */
export interface TrayDropData {
  type: 'tray'
  action: TrayAction
}

/** A swimlane being reordered by its handle. */
export interface SwimlaneDragData {
  type: 'swimlane'
  swimlaneId: string
}

/** Anything the PI board lets the user drag. */
export type BoardDrag = FeatureDragData | GroupDragData | PBIDragData | SwimlaneDragData

/** Every drop target on the PI board, as its droppable's data describes it. */
export type BoardTarget =
  | { type: 'sprintcell'; swimlaneId: string; featureId: string; sprintIndex: number }
  | { type: 'featurezone'; swimlaneId: string; piId: string }
  | { type: 'lanehead'; swimlaneId: string; piId: string }
  | { type: 'storyhome'; featureId: string; swimlaneId: string }
  | { type: 'backlog' }
  | TrayDropData
  | SwimlaneDragData

const targetOf = (c: DroppableContainer) => c.data.current as BoardTarget | undefined

/**
 * The PI board's collision detection. Only targets `canDrop` accepts are
 * considered, so a refused one never reports isOver (and never highlights), and
 * the drop is the accepted target under the pointer — not whichever centre is
 * nearest, which once let a drag resolve to a zone the pointer was nowhere near.
 * The tray floats over the board's bottom edge, so it wins over the cell beneath
 * it. A keyboard drag has no pointer and steps to the nearest accepted target.
 */
export const boardCollision: CollisionDetection = (args) => {
  const drag = args.active.data.current as BoardDrag | undefined
  if (!drag) return []
  const droppableContainers = args.droppableContainers.filter((c) => {
    const target = targetOf(c)
    return target !== undefined && canDrop(drag, target)
  })
  const accepted = { ...args, droppableContainers }
  if (!args.pointerCoordinates) return closestCenter(accepted)

  const hits = pointerWithin(accepted)
  const trayIds = new Set(droppableContainers.filter((c) => targetOf(c)?.type === 'tray').map((c) => c.id))
  const onTray = hits.filter((h) => trayIds.has(h.id))
  return onTray.length > 0 ? onTray : hits
}

/** Whether `drag` may land on `target`. */
export function canDrop(drag: BoardDrag, target: BoardTarget): boolean {
  if (drag.type === 'feature') return featureCanDrop(drag, target)
  if (drag.type === 'group') return groupCanDrop(drag, target)
  if (drag.type === 'pbi') return storyCanDrop(drag, target)
  return target.type === 'swimlane'
}

/** A story from a feature column is already home: it goes to a sprint of that feature, or to the tray. */
function storyCanDrop(drag: PBIDragData, target: BoardTarget): boolean {
  if (target.type === 'sprintcell') {
    return target.swimlaneId === drag.swimlaneId && target.featureId === drag.featureId
  }
  return target.type === 'tray' && TRAY_TARGETS.pbi.includes(target.action)
}

/** A card never leaves its feature's row: only its sprint changes. */
function groupCanDrop(drag: GroupDragData, target: BoardTarget): boolean {
  switch (target.type) {
    case 'sprintcell':
      return target.swimlaneId === drag.swimlaneId
        && target.featureId === drag.featureId
        && target.sprintIndex !== drag.fromSprintIndex
    case 'storyhome':
      return target.featureId === drag.featureId
    case 'tray':
      return TRAY_TARGETS.group.includes(target.action)
    default:
      return false
  }
}

function featureCanDrop(drag: FeatureDragData, target: BoardTarget): boolean {
  switch (target.type) {
    // Anywhere in a lane's feature column moves the feature to that lane.
    case 'featurezone':
    case 'lanehead':
    case 'storyhome':
      return target.swimlaneId !== drag.fromSwimlaneId
    // A backlog feature has no PI to leave.
    case 'backlog':
      return drag.fromLocation === 'pi'
    case 'tray':
      return drag.fromLocation === 'pi' && TRAY_TARGETS.feature.includes(target.action)
    default:
      return false
  }
}
