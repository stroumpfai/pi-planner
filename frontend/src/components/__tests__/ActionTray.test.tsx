import { vi } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type * as dndCore from '@dnd-kit/core'
import { ActionTray } from '../ActionTray'
import { TRAY_BAND_PX, TRAY_HOLD_PX } from '@/utils/boardDrop'
import { useDragStore } from '@/stores/dragStore'
import { useSettingsStore } from '@/stores/settingsStore'

// The tray learns of a drag from dnd-kit's monitor, and follows the pointer's
// own moves; capturing the monitor's handlers lets the spec play a drag.
type Monitor = Parameters<typeof dndCore.useDndMonitor>[0]
const monitor: { current?: Monitor } = {}

vi.mock('@dnd-kit/core', async (importOriginal) => {
  const actual = await importOriginal<typeof dndCore>()
  return {
    ...actual,
    useDndMonitor: (m: Monitor) => { monitor.current = m },
    useDroppable: () => ({ setNodeRef: () => {}, isOver: false }),
  }
})

const BOTTOM = 600
// A 1000 px board: the tray takes the middle 600 px, from 200 to 800.
const MIDDLE = 500
const viewport = { current: { getBoundingClientRect: () => ({ left: 0, right: 1000, bottom: BOTTOM }) } as unknown as HTMLElement }

function renderTray(nextPiAvailable = true) {
  render(<ActionTray viewportRef={viewport} nextPiAvailable={nextPiAvailable} />)
}

/** Move the pointer to *x*, *y*. */
function pointerTo(x: number, y: number) {
  act(() => {
    document.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y }))
  })
}

/** Start a pointer drag of *type*: the drag store and dnd-kit's monitor both hear of it. */
function startPointerDrag(id: string, type: 'group' | 'feature' | 'pbi' | 'swimline') {
  const activatorEvent = { clientX: 100, clientY: 100 } as unknown as Event
  act(() => {
    if (type === 'group' || type === 'pbi') useDragStore.getState().setDragging(id, type, { laneId: 'sw-1', featureId: 'f-1' })
    else useDragStore.getState().setDragging(id, type)
    monitor.current!.onDragStart!({ activatorEvent } as never)
  })
}

/** Start a pointer drag of a card and move the pointer to `y`, and `x` (the board's middle by default). */
function pointerDragTo(y: number, x = MIDDLE) {
  startPointerDrag('g-1', 'group')
  pointerTo(x, y)
}

const region = () => screen.queryByRole('region', { name: 'Card actions' })

beforeEach(() => {
  useDragStore.getState().clearDragging()
  useSettingsStore.setState({ keepActionRail: false })
})

describe('ActionTray — rail off (default)', () => {
  it('shows nothing at rest', () => {
    renderTray()
    expect(region()).not.toBeInTheDocument()
  })

  it('stays hidden while a card is dragged away from the bottom edge', () => {
    renderTray()
    pointerDragTo(BOTTOM - TRAY_BAND_PX - 10)
    expect(region()).not.toBeInTheDocument()
  })

  it('rises when the card reaches the bottom band, with the three targets', () => {
    renderTray()
    pointerDragTo(BOTTOM - 10)
    const tray = within(region()!)
    expect(tray.getByText('Return to feature zone')).toBeInTheDocument()
    expect(tray.getByText('Next PI…')).toBeInTheDocument()
    expect(tray.getByText('Delete…')).toBeInTheDocument()
  })

  it('stays open over all of itself, not only the band that opens it, so touching its top does not close it', () => {
    renderTray()
    pointerDragTo(BOTTOM - 10)
    pointerTo(MIDDLE, BOTTOM - TRAY_BAND_PX - 10)
    expect(region()).toBeInTheDocument()
    pointerTo(MIDDLE, BOTTOM - TRAY_HOLD_PX - 1)
    expect(region()).not.toBeInTheDocument()
  })

  it('follows the pointer, not the drag delta, which also grows as the board scrolls', () => {
    renderTray()
    pointerDragTo(BOTTOM - 200)
    // The board auto-scrolled 300 px under a still pointer.
    act(() => {
      monitor.current!.onDragMove?.({ activatorEvent: { clientX: 100, clientY: 100 }, delta: { x: 0, y: 400 } } as never)
    })
    expect(region()).not.toBeInTheDocument()
  })

  it.each([['left', 150], ['right', 850]])('stays hidden in the bottom %s corner, which the board keeps for scrolling', (_, x) => {
    renderTray()
    pointerDragTo(BOTTOM - 10, x)
    expect(region()).not.toBeInTheDocument()
  })

  it('goes away when the drag ends', () => {
    renderTray()
    pointerDragTo(BOTTOM - 10)
    act(() => {
      monitor.current!.onDragEnd!({} as never)
      useDragStore.getState().clearDragging()
    })
    expect(region()).not.toBeInTheDocument()
  })

  /** Drag *type* to the bottom band, under the board's middle. */
  function dragToEdge(id: string, type: 'feature' | 'pbi' | 'swimline') {
    startPointerDrag(id, type)
    pointerTo(MIDDLE, BOTTOM - 10)
  }

  it('marks the corners beside the tray as scrolling for a feature, which can change lane', () => {
    renderTray()
    dragToEdge('f-1', 'feature')
    expect(screen.getAllByText('Scroll')).toHaveLength(2)
  })

  it('marks no scrolling corners for a card, which never leaves its lane', () => {
    renderTray()
    pointerDragTo(BOTTOM - 10)
    expect(screen.queryByText('Scroll')).not.toBeInTheDocument()
  })

  it('offers a feature card Backlog, Next PI and Delete', () => {
    renderTray()
    dragToEdge('f-1', 'feature')
    const tray = within(screen.getByRole('region', { name: 'Feature actions' }))
    expect(tray.getByText('Backlog')).toBeInTheDocument()
    expect(tray.getByText('Next PI…')).toBeInTheDocument()
    expect(tray.getByText('Delete…')).toBeInTheDocument()
    expect(tray.queryByText('Return to feature zone')).not.toBeInTheDocument()
  })

  it('offers a PBI from the feature zone only Next PI and Delete: it is already there', () => {
    renderTray()
    dragToEdge('pbi-1', 'pbi')
    const tray = within(screen.getByRole('region', { name: 'Story actions' }))
    expect(tray.getByText('Next PI…')).toBeInTheDocument()
    expect(tray.getByText('Delete…')).toBeInTheDocument()
    expect(tray.queryByText('Return to feature zone')).not.toBeInTheDocument()
    expect(tray.queryByText('Backlog')).not.toBeInTheDocument()
  })

  it('never opens for a swimlane drag', () => {
    renderTray()
    dragToEdge('sw-1', 'swimline')
    expect(screen.queryByRole('region')).not.toBeInTheDocument()
  })

  it('opens at once for a keyboard drag, which has no pointer to bring to the edge', () => {
    renderTray()
    act(() => {
      useDragStore.getState().setDragging('g-1', 'group', { laneId: 'sw-1', featureId: 'f-1' })
      monitor.current!.onDragStart!({ activatorEvent: new KeyboardEvent('keydown', { key: ' ' }) } as never)
    })
    expect(region()).toBeInTheDocument()
  })

  it('says "No later PI" when there is nowhere to carry the card', () => {
    renderTray(false)
    pointerDragTo(BOTTOM - 10)
    expect(within(region()!).getByText('No later PI')).toBeInTheDocument()
  })
})

describe('ActionTray — rail kept visible', () => {
  beforeEach(() => useSettingsStore.setState({ keepActionRail: true }))

  it('shows the slim rail at rest', () => {
    renderTray()
    const rail = within(region()!)
    expect(rail.getByText('Return')).toBeInTheDocument()
    expect(rail.getByText('Next PI')).toBeInTheDocument()
    expect(rail.getByText('Delete')).toBeInTheDocument()
  })

  it('opens into the full tray when the card reaches it', () => {
    renderTray()
    pointerDragTo(BOTTOM - 10)
    expect(within(region()!).getByText('Return to feature zone')).toBeInTheDocument()
  })

  it('the pin hides the rail', async () => {
    renderTray()
    await userEvent.click(screen.getByRole('button', { name: 'Hide the action rail' }))
    expect(useSettingsStore.getState().keepActionRail).toBe(false)
    expect(region()).not.toBeInTheDocument()
  })
})
