import { render, screen } from '@testing-library/react'
import { StalenessBadge } from '../StalenessBadge'
import type { ProjectPushStatus } from '@/types'

const status = (over: Partial<ProjectPushStatus> = {}): ProjectPushStatus => ({
  project_id: 'p-1',
  project_name: 'ISK Portal',
  team_id: 't-1',
  team_name: 'Platform',
  share_pct: 70,
  available_source: 'factor',
  stale_sprints: 0,
  last_pushed_at: '2026-04-20T09:30:00Z',
  ...over,
})

describe('StalenessBadge', () => {
  it('counts the sprints that would change', () => {
    render(<StalenessBadge status={status({ stale_sprints: 3 })} />)
    expect(screen.getByText('3 sprints differ from the team')).toBeInTheDocument()
  })

  it('reads as one sprint rather than "1 sprints"', () => {
    render(<StalenessBadge status={status({ stale_sprints: 1 })} />)
    expect(screen.getByText('1 sprint differs from the team')).toBeInTheDocument()
  })

  it('shows only the count when compact, keeping the sentence as name and tooltip', () => {
    render(<StalenessBadge status={status({ stale_sprints: 15 })} compact />)
    const badge = screen.getByRole('status', { name: '15 sprints differ from the team' })
    expect(badge).toHaveTextContent(/^15$/)
    expect(badge).toHaveAttribute('title', '15 sprints differ from the team')
  })

  it('is quiet when the numbers already agree', () => {
    render(<StalenessBadge status={status()} />)
    expect(screen.getByText('in sync')).toBeInTheDocument()
  })

  it('distinguishes never pushed from in sync', () => {
    // Different states: one means the numbers match, the other that nothing has
    // ever flowed and the board still holds hand-typed values.
    render(<StalenessBadge status={status({ last_pushed_at: null })} />)
    expect(screen.getByText('never pushed')).toBeInTheDocument()
  })

  it('adds the push timestamp where there is room for it', () => {
    render(<StalenessBadge status={status()} showPushedAt />)
    expect(screen.getByText(/in sync · pushed 20\.04\.2026 \d{2}:30/)).toBeInTheDocument()
  })

  it('renders nothing for a manual project, which can never be behind', () => {
    const { container } = render(
      <StalenessBadge status={status({ available_source: 'manual', stale_sprints: 0 })} />,
    )
    expect(container).toBeEmptyDOMElement()
  })

  it('renders nothing when no team serves the project', () => {
    const { container } = render(<StalenessBadge status={null} />)
    expect(container).toBeEmptyDOMElement()
  })
})

describe('StalenessBadge, one of several teams', () => {
  it('names its team, in the sentence and in the quiet states', () => {
    const { rerender } = render(<StalenessBadge status={status({ stale_sprints: 2 })} teamName="Platform" />)
    expect(screen.getByRole('status')).toHaveTextContent('2 sprints differ from team Platform')
    rerender(<StalenessBadge status={status()} teamName="Platform" />)
    expect(screen.getByText('Platform: in sync')).toBeInTheDocument()
  })
})
