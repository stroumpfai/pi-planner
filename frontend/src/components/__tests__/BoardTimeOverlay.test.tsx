import { vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { BoardTimeOverlay } from '../BoardTimeOverlay'
import { useSettingsStore } from '@/stores/settingsStore'
import type { Sprint } from '@/types'

const events = vi.hoisted(() => ({ list: [] as unknown[] }))
vi.mock('@/hooks/usePIEvents', () => ({ usePIEvents: () => ({ data: events.list }) }))

const sprint = (index: number, start: string, end: string): Sprint => ({
  system_id: `s-${index}`,
  pi_id: 'pi-1',
  sprint_index: index,
  available: 10,
  effort: 0,
  start_date: start,
  end_date: end,
  created_at: '2026-01-01T00:00:00Z',
  modified_at: '2026-01-01T00:00:00Z',
})

const sprints = [sprint(0, '2026-01-01', '2026-01-10'), sprint(1, '2026-01-11', '2026-01-20')]

const event = {
  system_id: 'ev-1',
  pi_id: 'pi-1',
  name: 'Release',
  event_date: '2026-01-11',
  color: 'red',
  description: null,
  created_at: '2026-01-01T00:00:00Z',
  modified_at: '2026-01-01T00:00:00Z',
}

beforeEach(() => {
  events.list = [event]
  useSettingsStore.setState({ showPIEvents: true, showEventLines: true })
})

describe('BoardTimeOverlay', () => {
  it('drops a dashed line in the event type\'s colour at the event\'s date', () => {
    render(<BoardTimeOverlay piId="pi-1" sprints={sprints} />)
    const line = screen.getByTestId('event-line')
    expect(line.className).toContain('border-red-500')
    expect(parseFloat(line.style.left)).toBeCloseTo((1 + 0.5 / 10) / 2 * 100)
  })

  it.each([
    ['event lines are off', { showEventLines: false }],
    ['PI events are hidden', { showPIEvents: false }],
  ])('draws no lines when %s', (_case, settings) => {
    useSettingsStore.setState(settings)
    render(<BoardTimeOverlay piId="pi-1" sprints={sprints} />)
    expect(screen.queryByTestId('event-line')).not.toBeInTheDocument()
  })

  it('draws nothing for a PI without sprints', () => {
    const { container } = render(<BoardTimeOverlay piId="pi-1" sprints={[]} />)
    expect(container.firstChild).toBeNull()
  })
})
