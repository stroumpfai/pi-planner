import { vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { PITimelineRow } from '../PITimelineRow'
import { useSettingsStore } from '@/stores/settingsStore'
import type { PIEvent, Sprint, SprintHoliday } from '@/types'

const events = vi.hoisted(() => ({ list: [] as unknown[] }))
vi.mock('@/hooks/usePIEvents', () => ({ usePIEvents: () => ({ data: events.list }) }))

const makeSprint = (index: number, start: string | null, end: string | null): Sprint => ({
  system_id: `s-${index}`,
  pi_id: 'pi-1',
  sprint_index: index,
  available: 10,
  effort: 0,
  start_date: start,
  end_date: end,
  created_at: '01.01.2026T00:00:00Z',
  modified_at: '01.01.2026T00:00:00Z',
})

const makeEvent = (overrides: Partial<PIEvent> = {}): PIEvent => ({
  system_id: 'ev-1',
  pi_id: 'pi-1',
  name: 'Release X',
  event_date: '2026-10-20',
  color: 'green',
  description: null,
  created_at: '01.01.2026T00:00:00Z',
  modified_at: '01.01.2026T00:00:00Z',
  ...overrides,
})

const holiday = (label: string, start: string, end = start): SprintHoliday => ({
  label,
  calendar_name: 'Zürich',
  start_date: start,
  start_half: 'am',
  end_date: end,
  end_half: 'pm',
}) as SprintHoliday

// PI 8: five three-week sprints.
const sprints = [
  makeSprint(0, '2026-08-14', '2026-09-03'),
  makeSprint(1, '2026-09-04', '2026-09-24'),
  makeSprint(2, '2026-09-25', '2026-10-15'),
  makeSprint(3, '2026-10-16', '2026-11-05'),
  makeSprint(4, '2026-11-06', '2026-11-26'),
]

function renderRow(props: Partial<React.ComponentProps<typeof PITimelineRow>> = {}) {
  const onEdit = vi.fn()
  const utils = render(
    <PITimelineRow
      piId="pi-1"
      sprints={sprints}
      canEdit={false}
      onEdit={onEdit}
      holidays={[]}
      currentColumn={null}
      {...props}
    />,
  )
  return { ...utils, onEdit }
}

beforeEach(() => {
  events.list = []
  useSettingsStore.setState({ showPIEvents: true })
})

describe('PITimelineRow', () => {
  it('is labelled Timeline, and offers no add button of its own', () => {
    renderRow({ canEdit: true })
    expect(screen.getByText('Timeline')).toBeInTheDocument()
    expect(screen.queryByTitle('Add event')).not.toBeInTheDocument()
  })

  it('renders nothing when PI events are hidden', () => {
    useSettingsStore.setState({ showPIEvents: false })
    const { container } = renderRow()
    expect(container.firstChild).toBeNull()
  })

  it('places a marker at its date, not at the start of its sprint', () => {
    events.list = [makeEvent()]
    renderRow()
    const marker = screen.getByRole('button', { name: /^Release X,/ })
    // 20.10 is the middle of day 5 of 21 in the fourth of five sprints. jsdom has no
    // layout, so the marker keeps its percentage position.
    expect(parseFloat(marker.style.left)).toBeCloseTo(((3 + 4.5 / 21) / 5) * 100)
  })

  it('draws each marker in its colour', () => {
    events.list = [
      makeEvent({ system_id: 'e1', color: 'blue', name: 'Demo' }),
      makeEvent({ system_id: 'e2', color: 'orange', name: 'Gate' }),
    ]
    renderRow()
    const chip = (name: RegExp) => screen.getByRole('button', { name }).querySelector('.rounded')!
    expect(chip(/^Demo,/).className).toContain('bg-blue-100')
    expect(chip(/^Gate,/).className).toContain('bg-orange-100')
  })

  it('marks an event that has notes, and only that one', () => {
    events.list = [
      makeEvent({ system_id: 'e1', name: 'Demo', description: 'Bring the build' }),
      makeEvent({ system_id: 'e2', name: 'Gate' }),
    ]
    renderRow()
    expect(screen.getByRole('button', { name: 'Demo, 20.10.2026, has notes' }).querySelector('svg')).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Gate, 20.10.2026' }).querySelector('svg')).toBeNull()
  })

  it('shows the name, the weekday and date, and the notes in a tooltip on focus', async () => {
    events.list = [makeEvent({ name: 'Demo', description: 'Steering board.\nBring the build.' })]
    renderRow()
    screen.getByRole('button', { name: /^Demo,/ }).focus()
    const tip = await screen.findByRole('tooltip')
    expect(tip).toHaveTextContent('Demo')
    expect(tip).toHaveTextContent('Tue 20.10.2026')
    expect(tip).toHaveTextContent('Steering board. Bring the build.')
  })

  it('opens the event for editing only with the edit lock', async () => {
    events.list = [makeEvent()]
    const reader = renderRow()
    await userEvent.click(screen.getByRole('button', { name: /^Release X,/ }))
    expect(reader.onEdit).not.toHaveBeenCalled()
    reader.unmount()

    const editor = renderRow({ canEdit: true })
    await userEvent.click(screen.getByRole('button', { name: /^Release X,/ }))
    expect(editor.onEdit).toHaveBeenCalledWith(expect.objectContaining({ system_id: 'ev-1' }))
  })

  it('draws each holiday once as a band over its days, even when two sprints list it', () => {
    const h = holiday('Knabenschiessen', '2026-11-19', '2026-11-20')
    renderRow({ holidays: [h, h] })
    const bands = screen.getAllByTitle(/^Knabenschiessen/)
    expect(bands).toHaveLength(1)
    expect(bands[0]).toHaveAttribute('title', expect.stringContaining('Zürich'))
    expect(parseFloat(bands[0].style.left)).toBeCloseTo(((4 + 13 / 21) / 5) * 100)
  })

  it('tints the current sprint column', () => {
    const { container } = renderRow({ currentColumn: 2 })
    const cells = container.querySelectorAll('[class*="min-w-[var(--sprint-col-min)]"]')
    expect(cells).toHaveLength(5)
    expect(cells[2].className).toContain('bg-blue-500')
    expect(cells[1].className).not.toContain('bg-blue-500')
  })
})
