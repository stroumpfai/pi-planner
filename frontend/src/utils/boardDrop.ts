import { closestCenter, pointerWithin, type CollisionDetection, type DroppableContainer } from '@dnd-kit/core'
import type { FeatureDragData } from '@/components/BacklogPanel'
import type { GroupDragData } from '@/components/GroupCard'
import type { PBIDragData } from '@/components/PBISelectList'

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

/**
 * The board's whole content, under every other target. It takes no drop: it is
 * there so that dnd-kit, which auto-scrolls the scroll containers of whatever is
 * under the pointer (or, with nothing there, of the dragged card), scrolls the
 * board for a feature dragged from the backlog panel over a spot that refuses it.
 */
export interface BoardAreaData {
  type: 'boardarea'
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
  | BoardAreaData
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
 * A feature over the board but on no accepted target is over the board area,
 * which never takes the drop but keeps the board auto-scrolling (BoardAreaData).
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
  if (onTray.length > 0) return onTray
  if (hits.length > 0 || drag.type !== 'feature') return hits
  return pointerWithin({ ...args, droppableContainers: args.droppableContainers.filter((c) => targetOf(c)?.type === 'boardarea') })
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

/** Height of the strip above the board's bottom edge where a dragged card opens the tray. */
export const TRAY_BAND_PX = 56

/** Height of the open tray, which rises past the band. */
export const TRAY_HEIGHT_PX = 64

/**
 * How high above the board's bottom edge an open tray stays open: over all of
 * it, and a little above. Closing at the band, below the tray's top, would let a
 * pointer touching the tray close it and the band open it again, flickering.
 */
export const TRAY_HOLD_PX = TRAY_HEIGHT_PX + 8

/**
 * Share of the board's width the tray takes, centred. The corners either side
 * stay board, so a feature dragged down there keeps the board auto-scrolling.
 */
export const TRAY_WIDTH_SHARE = 0.6

/** The tray never gets narrower than this, so its targets stay readable. */
export const TRAY_MIN_WIDTH_PX = 440

/** The tray's width on a board *boardWidth* wide: a narrow board gives it all. */
export function trayWidth(boardWidth: number): number {
  return Math.min(boardWidth, Math.max(boardWidth * TRAY_WIDTH_SHARE, TRAY_MIN_WIDTH_PX))
}

/** The same width as CSS, for the tray and the rail. */
export const TRAY_WIDTH_CSS = `min(100%, max(${TRAY_WIDTH_SHARE * 100}%, ${TRAY_MIN_WIDTH_PX}px))`

/**
 * Whether a pointer at *x*, *y* opens the tray: low on the board, and under where
 * the tray rises. An *open* tray stays open over a taller strip (TRAY_HOLD_PX).
 */
export function inTrayZone(
  x: number,
  y: number,
  board: { left: number; right: number; bottom: number },
  open = false,
): boolean {
  if (y < board.bottom - (open ? TRAY_HOLD_PX : TRAY_BAND_PX)) return false
  const middle = (board.left + board.right) / 2
  return Math.abs(x - middle) <= trayWidth(board.right - board.left) / 2
}
