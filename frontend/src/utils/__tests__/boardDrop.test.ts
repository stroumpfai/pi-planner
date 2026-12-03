import type { GroupDragData } from '@/components/GroupCard'
import { canDrop } from '../boardDrop'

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
