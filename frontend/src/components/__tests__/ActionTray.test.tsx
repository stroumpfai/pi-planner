import { vi } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type * as dndCore from '@dnd-kit/core'
import { ActionTray, TRAY_BAND_PX } from '../ActionTray'
import { useDragStore } from '@/stores/dragStore'
import { useSettingsStore } from '@/stores/settingsStore'

// The tray reacts to dnd-kit's monitor events; capturing the handlers lets the
// spec play a drag without a pointer.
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
const viewport = { current: { getBoundingClientRect: () => ({ bottom: BOTTOM }) } as unknown as HTMLElement }

function renderTray(nextPiAvailable = true) {
  render(<ActionTray viewportRef={viewport} nextPiAvailable={nextPiAvailable} />)
}

/** Start a pointer drag of a card and move the pointer to `y`. */
function pointerDragTo(y: number) {
  const activatorEvent = { clientX: 100, clientY: 100 } as unknown as Event
  act(() => {
    useDragStore.getState().setDragging('g-1', 'group', { laneId: 'sw-1', featureId: 'f-1' })
    monitor.current!.onDragStart!({ activatorEvent } as never)
    monitor.current!.onDragMove!({ activatorEvent, delta: { x: 0, y: y - 100 } } as never)
  })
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

  it('goes away when the drag ends', () => {
    renderTray()
    pointerDragTo(BOTTOM - 10)
    act(() => {
      monitor.current!.onDragEnd!({} as never)
      useDragStore.getState().clearDragging()
    })
    expect(region()).not.toBeInTheDocument()
  })

  /** Drag *type* to the bottom band. */
  function dragToEdge(id: string, type: 'feature' | 'pbi' | 'swimline') {
    act(() => {
      useDragStore.getState().setDragging(id, type)
      const activatorEvent = { clientX: 1, clientY: 100 } as unknown as Event
      monitor.current!.onDragStart!({ activatorEvent } as never)
      monitor.current!.onDragMove!({ activatorEvent, delta: { x: 0, y: BOTTOM } } as never)
    })
  }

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
