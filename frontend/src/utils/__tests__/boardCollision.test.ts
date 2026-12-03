import type { Active, ClientRect, DroppableContainer } from '@dnd-kit/core'
import { boardCollision } from '../boardDrop'

// dnd-kit asks the board which droppable a drag is over. The answer drives both
// the highlight (isOver) and the drop, so a refused target must never come back.

type Data = Record<string, unknown>

const rect = (left: number, top: number, width: number, height: number): ClientRect =>
  ({ left, top, width, height, right: left + width, bottom: top + height })

function board(targets: { id: string; data: Data; rect: ClientRect }[]) {
  return {
    droppableContainers: targets.map((t) => ({ id: t.id, data: { current: t.data }, disabled: false }) as unknown as DroppableContainer),
    droppableRects: new Map(targets.map((t) => [t.id, t.rect])),
  }
}

const dragging = (data: Data) => ({ id: 'active', data: { current: data } }) as unknown as Active

const boardFeature = { type: 'feature', featureId: 'f-1', fromLocation: 'pi', fromSwimlaneId: 'sw-1' }

// Lane sw-2: its feature column (strip) on the left, one sprint cell beside it.
const strip = { id: 'featurezone:sw-2', data: { type: 'featurezone', swimlaneId: 'sw-2', piId: 'pi-1' }, rect: rect(0, 100, 200, 60) }
const cell = { id: 'sprintcell:sw-2:f-9:0', data: { type: 'sprintcell', swimlaneId: 'sw-2', featureId: 'f-9', sprintIndex: 0 }, rect: rect(200, 100, 200, 60) }
const trayDelete = { id: 'tray:delete', data: { type: 'tray', action: 'delete' }, rect: rect(200, 120, 100, 40) }

const ids = (result: { id: unknown }[]) => result.map((c) => c.id)

describe('boardCollision', () => {
  it('finds nothing when the pointer is on a target the drag cannot take', () => {
    const result = boardCollision({
      active: dragging(boardFeature),
      collisionRect: rect(190, 110, 40, 20), // its centre is nearest the strip
      pointerCoordinates: { x: 250, y: 130 }, // but the pointer is on the cell
      ...board([strip, cell]),
    })
    expect(ids(result)).toEqual([])
  })

  it('finds the accepted target under the pointer', () => {
    const result = boardCollision({
      active: dragging(boardFeature),
      collisionRect: rect(300, 110, 40, 20),
      pointerCoordinates: { x: 50, y: 130 },
      ...board([strip, cell]),
    })
    expect(ids(result)).toEqual(['featurezone:sw-2'])
  })

  it('prefers the tray over the board beneath it', () => {
    const group = { type: 'group', groupId: 'g-1', swimlaneId: 'sw-2', featureId: 'f-9', fromSprintIndex: 3 }
    const result = boardCollision({
      active: dragging(group),
      collisionRect: rect(240, 130, 40, 20),
      pointerCoordinates: { x: 250, y: 140 },
      ...board([cell, trayDelete]),
    })
    expect(ids(result)).toEqual(['tray:delete'])
  })

  it('falls back to the nearest accepted target for a keyboard drag', () => {
    const result = boardCollision({
      active: dragging(boardFeature),
      collisionRect: rect(220, 110, 40, 20), // nearest centre is the cell — refused
      pointerCoordinates: null,
      ...board([strip, cell]),
    })
    expect(ids(result)).toEqual(['featurezone:sw-2'])
  })
})
