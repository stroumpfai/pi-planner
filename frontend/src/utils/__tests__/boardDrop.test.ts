import type { GroupDragData } from '@/components/GroupCard'
import type { ClientRect, CollisionDetection, DroppableContainer } from '@dnd-kit/core'
import { boardCollision, canDrop, inTrayZone, trayWidth, TRAY_BAND_PX, TRAY_HOLD_PX } from '../boardDrop'

// What each drag on the PI board may land on. Everything the board highlights
// or acts on goes through this rule, so a target it refuses never lights up.

const boardFeature = { type: 'feature', featureId: 'f-1', fromLocation: 'pi', fromSwimlaneId: 'sw-1' } as const

const backlogFeature = { type: 'feature', featureId: 'f-5', fromLocation: 'backlog' } as const

const tray = (action: 'return' | 'backlog' | 'nextpi' | 'delete') => ({ type: 'tray', action }) as const

const sprintcell =(swimlaneId: string, featureId: string, sprintIndex: number) =>
  ({ type: 'sprintcell', swimlaneId, featureId, sprintIndex }) as const

describe('canDrop — a feature', () => {
  it('never lands on a sprint cell', () => {
    expect(canDrop(boardFeature, sprintcell('sw-2', 'f-9', 0))).toBe(false)
  })

  it.each([
    ['drop strip', { type: 'featurezone', swimlaneId: 'sw-2', piId: 'pi-1' }],
    ['header', { type: 'lanehead', swimlaneId: 'sw-2', piId: 'pi-1' }],
    ["other feature's column", { type: 'storyhome', swimlaneId: 'sw-2', featureId: 'f-9' }],
  ] as const)("lands on another lane's %s", (_, target) => {
    expect(canDrop(boardFeature, target)).toBe(true)
  })

  it.each([
    ['drop strip', { type: 'featurezone', swimlaneId: 'sw-1', piId: 'pi-1' }],
    ['header', { type: 'lanehead', swimlaneId: 'sw-1', piId: 'pi-1' }],
    ['own column', { type: 'storyhome', swimlaneId: 'sw-1', featureId: 'f-1' }],
    ["neighbour's column", { type: 'storyhome', swimlaneId: 'sw-1', featureId: 'f-2' }],
  ] as const)("does not land on its own lane's %s", (_, target) => {
    expect(canDrop(boardFeature, target)).toBe(false)
  })

  it('returns to the backlog from the board, but not from the backlog itself', () => {
    expect(canDrop(boardFeature, { type: 'backlog' })).toBe(true)
    expect(canDrop(backlogFeature, { type: 'backlog' })).toBe(false)
  })

  it('lands in any lane from the backlog', () => {
    expect(canDrop(backlogFeature, { type: 'featurezone', swimlaneId: 'sw-1', piId: 'pi-1' })).toBe(true)
  })

  it("takes a feature's tray actions only, and only from the board", () => {
    expect(canDrop(boardFeature, tray('backlog'))).toBe(true)
    expect(canDrop(boardFeature, tray('nextpi'))).toBe(true)
    expect(canDrop(boardFeature, tray('delete'))).toBe(true)
    expect(canDrop(boardFeature, tray('return'))).toBe(false)
    expect(canDrop(backlogFeature, tray('delete'))).toBe(false)
  })

  it('never lands on a swimlane being reordered', () => {
    expect(canDrop(boardFeature, { type: 'swimlane', swimlaneId: 'sw-2' })).toBe(false)
  })
})

const group: GroupDragData = {
  type: 'group',
  groupId: 'g-1',
  swimlaneId: 'sw-1',
  fromSprintIndex: 1,
  label: 'Login',
  featureId: 'f-1',
  storyId: null,
  isImplicit: false,
  storyCount: 2,
  stories: [],
}

describe('canDrop — a group card', () => {
  it('moves to another sprint of its own feature', () => {
    expect(canDrop(group, sprintcell('sw-1', 'f-1', 2))).toBe(true)
  })

  it.each([
    ['the sprint it is already in', sprintcell('sw-1', 'f-1', 1)],
    ["another feature's row", sprintcell('sw-1', 'f-2', 2)],
    ['another lane', sprintcell('sw-2', 'f-1', 2)],
  ] as const)('does not land on a cell in %s', (_, target) => {
    expect(canDrop(group, target)).toBe(false)
  })

  it("returns to its own feature's column only", () => {
    expect(canDrop(group, { type: 'storyhome', swimlaneId: 'sw-1', featureId: 'f-1' })).toBe(true)
    expect(canDrop(group, { type: 'storyhome', swimlaneId: 'sw-1', featureId: 'f-2' })).toBe(false)
  })

  it.each([
    ['backlog', { type: 'backlog' }],
    ['drop strip', { type: 'featurezone', swimlaneId: 'sw-1', piId: 'pi-1' }],
    ['lane header', { type: 'lanehead', swimlaneId: 'sw-1', piId: 'pi-1' }],
    ['swimlane', { type: 'swimlane', swimlaneId: 'sw-1' }],
  ] as const)('never lands on the %s', (_, target) => {
    expect(canDrop(group, target)).toBe(false)
  })

  it("takes a card's tray actions only", () => {
    expect(canDrop(group, tray('return'))).toBe(true)
    expect(canDrop(group, tray('nextpi'))).toBe(true)
    expect(canDrop(group, tray('delete'))).toBe(true)
    expect(canDrop(group, tray('backlog'))).toBe(false)
  })
})

const story = { type: 'pbi', pbiId: 'p-1', pbiLabel: 'Login form', featureId: 'f-1', swimlaneId: 'sw-1' } as const

describe('canDrop — a story from a feature column', () => {
  it('lands on any sprint of its own feature', () => {
    expect(canDrop(story, sprintcell('sw-1', 'f-1', 0))).toBe(true)
    expect(canDrop(story, sprintcell('sw-1', 'f-1', 3))).toBe(true)
  })

  it("does not land on another feature's row or another lane", () => {
    expect(canDrop(story, sprintcell('sw-1', 'f-2', 0))).toBe(false)
    expect(canDrop(story, sprintcell('sw-2', 'f-1', 0))).toBe(false)
  })

  it('does not land back on the feature column it is already in', () => {
    expect(canDrop(story, { type: 'storyhome', swimlaneId: 'sw-1', featureId: 'f-1' })).toBe(false)
  })

  it("takes a story's tray actions only", () => {
    expect(canDrop(story, tray('nextpi'))).toBe(true)
    expect(canDrop(story, tray('delete'))).toBe(true)
    expect(canDrop(story, tray('return'))).toBe(false)
  })

  it('never lands on the backlog', () => {
    expect(canDrop(story, { type: 'backlog' })).toBe(false)
  })
})

describe('canDrop — a swimlane', () => {
  it('lands only on swimlanes', () => {
    const lane = { type: 'swimlane', swimlaneId: 'sw-1' } as const
    expect(canDrop(lane, { type: 'swimlane', swimlaneId: 'sw-2' })).toBe(true)
    expect(canDrop(lane, sprintcell('sw-2', 'f-1', 0))).toBe(false)
    expect(canDrop(lane, { type: 'featurezone', swimlaneId: 'sw-2', piId: 'pi-1' })).toBe(false)
    expect(canDrop(lane, { type: 'backlog' })).toBe(false)
    expect(canDrop(lane, tray('delete'))).toBe(false)
  })
})

describe('the tray zone', () => {
  const board = { left: 100, right: 1100, bottom: 800 }

  it('takes 60% of a wide board, the whole of a narrow one, and never less than 440 px', () => {
    expect(trayWidth(1000)).toBe(600)
    expect(trayWidth(600)).toBe(440)
    expect(trayWidth(300)).toBe(300)
  })

  it('opens under the middle of the bottom band', () => {
    expect(inTrayZone(600, 800 - TRAY_BAND_PX, board)).toBe(true)
    expect(inTrayZone(300, 790, board)).toBe(true)
    expect(inTrayZone(900, 790, board)).toBe(true)
  })

  it('keeps an open tray open over a taller strip than the band that opens it', () => {
    expect(inTrayZone(600, 800 - TRAY_BAND_PX - 4, board)).toBe(false)
    expect(inTrayZone(600, 800 - TRAY_BAND_PX - 4, board, true)).toBe(true)
    expect(inTrayZone(600, 800 - TRAY_HOLD_PX - 1, board, true)).toBe(false)
  })

  it('leaves the bottom corners, and everything above the band, to the board', () => {
    expect(inTrayZone(299, 790, board)).toBe(false)
    expect(inTrayZone(901, 790, board)).toBe(false)
    expect(inTrayZone(600, 800 - TRAY_BAND_PX - 1, board)).toBe(false)
  })
})

describe('boardCollision — the board area', () => {
  const rect = (top: number, left: number, height: number, width: number): ClientRect =>
    ({ top, left, height, width, bottom: top + height, right: left + width })

  const container = (id: string, data: object): DroppableContainer =>
    ({ id, data: { current: data }, rect: { current: null }, disabled: false, node: { current: null } }) as unknown as DroppableContainer

  const area = container('board-area', { type: 'boardarea' })
  const zone = container('zone', { type: 'featurezone', swimlaneId: 'sw-2', piId: 'pi-1' })
  const rects = new Map([
    ['board-area', rect(0, 0, 2000, 1000)],
    ['zone', rect(100, 0, 100, 200)],
  ])

  const collide = (drag: object, x: number, y: number) =>
    boardCollision({
      active: { data: { current: drag } },
      collisionRect: rect(y, x, 1, 1),
      droppableRects: rects,
      droppableContainers: [area, zone],
      pointerCoordinates: { x, y },
    } as unknown as Parameters<CollisionDetection>[0]).map((c) => c.id)

  it('is what a feature is over where nothing takes it, so the board keeps scrolling', () => {
    expect(collide(backlogFeature, 500, 1500)).toEqual(['board-area'])
  })

  it('gives way to any target that takes the feature', () => {
    expect(collide(backlogFeature, 50, 150)).toEqual(['zone'])
  })

  it('is never over for a card, which is dragged from the board already', () => {
    expect(collide({ type: 'group', groupId: 'g-1', swimlaneId: 'sw-1', featureId: 'f-1', fromSprintIndex: 0, label: '', stories: [] }, 500, 1500)).toEqual([])
  })

  it('takes no drop', () => {
    expect(canDrop(backlogFeature, { type: 'boardarea' })).toBe(false)
    expect(canDrop(boardFeature, { type: 'boardarea' })).toBe(false)
  })
})
