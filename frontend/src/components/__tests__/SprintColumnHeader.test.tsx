import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SprintColumnHeader } from '../SprintColumnHeader'
import type { Sprint, SprintTeamAvailable } from '@/types'

const makeSprint = (overrides: Partial<Sprint> = {}): Sprint => ({
  system_id: 's-1',
  pi_id: 'pi-1',
  sprint_index: 0,
  available: 0,
  effort: 0,
  start_date: null,
  end_date: null,
  created_at: '2026-01-01T00:00:00Z',
  modified_at: '2026-01-01T00:00:00Z',
  ...overrides,
})

const team = (over: Partial<SprintTeamAvailable> = {}): SprintTeamAvailable => ({
  team_id: 't-1',
  team_name: 'Platform',
  color: 'indigo',
  available: 21,
  available_source: 'factor',
  pushed_at: '2026-04-20T09:30:00Z',
  load: 0,
  ...over,
})

describe('SprintColumnHeader', () => {
  it('renders sprint label from sprint_index', () => {
    render(<SprintColumnHeader sprint={makeSprint({ sprint_index: 2 })} usedEffort={0} />)
    expect(screen.getByText('Sprint 3')).toBeInTheDocument()
  })

  it('shows 0/0 pts 0% when Available is zero', () => {
    render(<SprintColumnHeader sprint={makeSprint()} usedEffort={0} />)
    expect(screen.getByText('0/0 pts - 0%')).toBeInTheDocument()
  })

  it('shows date range when both dates present', () => {
    render(
      <SprintColumnHeader
        sprint={makeSprint({ start_date: '2026-01-01', end_date: '2026-01-14' })}
        usedEffort={0}
      />
    )
    expect(screen.getByText('01.01.2026 – 14.01.2026')).toBeInTheDocument()
  })

  it('does not show dates when absent', () => {
    render(<SprintColumnHeader sprint={makeSprint()} usedEffort={0} />)
    expect(screen.queryByText(/–/)).not.toBeInTheDocument()
  })

  it('calls onEditCapacity when edit button clicked', async () => {
    const onEdit = vi.fn()
    render(<SprintColumnHeader sprint={makeSprint()} usedEffort={0} onEditCapacity={onEdit} />)
    await userEvent.click(screen.getByTitle('Edit Available'))
    expect(onEdit).toHaveBeenCalled()
  })

  it('hides edit button when onEditCapacity not provided', () => {
    render(<SprintColumnHeader sprint={makeSprint()} usedEffort={0} />)
    expect(screen.queryByTitle('Edit Available')).not.toBeInTheDocument()
  })

  // ── Derived Available (teams.md §6.4, §6.6) ────────────────────────────────

  it('names the team a derived Available came from', () => {
    render(
      <SprintColumnHeader
        sprint={makeSprint({ available: 21, team_available: [team()] })}
        usedEffort={0}
      />,
    )
    expect(screen.getByText(/Platform/)).toBeInTheDocument()
    expect(screen.getByText(/pushed 20\.04\.2026/)).toBeInTheDocument()
  })

  it('keeps the pencil on a derived sprint, because the dates are still editable', () => {
    // Only Available is derived; no team write touches a sprint's dates, and the
    // dialog behind the pencil is their only editor.
    render(
      <SprintColumnHeader
        sprint={makeSprint({ available: 21, team_available: [team()] })}
        usedEffort={0}
        onEditCapacity={vi.fn()}
      />,
    )
    expect(screen.queryByTitle('Edit Available')).not.toBeInTheDocument()
    expect(screen.getByTitle('Edit sprint dates')).toBeInTheDocument()
  })

  it('says so when a derived sprint has never been pushed', () => {
    render(
      <SprintColumnHeader
        sprint={makeSprint({ available: 0, team_available: [team({ available: 0, pushed_at: null })] })}
        usedEffort={0}
      />,
    )
    expect(screen.getByText('never pushed')).toBeInTheDocument()
  })

  it('keeps the pencil on a manual project, which is every project until someone opts in', () => {
    render(
      <SprintColumnHeader
        sprint={makeSprint({ team_available: [team({ available_source: 'manual', pushed_at: null })] })}
        usedEffort={0}
        onEditCapacity={vi.fn()}
      />,
    )
    expect(screen.getByTitle('Edit Available')).toBeInTheDocument()
  })

  it('names the public holidays that cost the team time, and draws nothing without any', () => {
    const { rerender } = render(<SprintColumnHeader sprint={makeSprint()} usedEffort={0} />)
    expect(screen.queryByText(/public holiday/)).not.toBeInTheDocument()

    rerender(
      <SprintColumnHeader
        sprint={makeSprint({ start_date: '2026-04-06', end_date: '2026-04-17' })}
        usedEffort={0}
        holidays={[
          { label: 'Easter Monday', calendar_name: 'National', start_date: '2026-04-06', start_half: 'am', end_date: '2026-04-06', end_half: 'pm' },
          { label: 'Office closed', calendar_name: 'Company', start_date: '2026-04-07', start_half: 'pm', end_date: '2026-04-07', end_half: 'pm' },
        ]}
      />,
    )
    const chip = screen.getByText('2 public holidays')
    // On the dates' row, not a row of its own — or this column's bar would sit
    // lower than its neighbours'.
    expect(chip.parentElement).toContainElement(screen.getByText(/–/))
    expect(chip.title).toContain('Easter Monday · 06.04.2026 · National')
    expect(chip.title).toContain('Office closed · 07.04.2026 afternoon · Company')
  })

  // ── Several teams (ADR 0028) ───────────────────────────────────────────────

  it('sets each team\'s own load against its own Available, and names load no team owns', () => {
    render(
      <SprintColumnHeader
        sprint={makeSprint({
          available: 30,
          unowned_load: 3,
          team_available: [
            team({ team_id: 't-1', team_name: 'Alpha', available: 20, load: 12, available_source: 'manual', pushed_at: null }),
            team({ team_id: 't-2', team_name: 'Beta', color: 'teal', available: 10, load: 14 }),
          ],
        })}
        usedEffort={29}
        onEditCapacity={vi.fn()}
      />,
    )
    const lines = within(screen.getByRole('list', { name: 'Sprint 1 by team' })).getAllByRole('listitem')
    expect(lines.map((line) => line.textContent)).toEqual(['Alpha12/20', 'Beta🔒14/10 over', 'No team3'])
    // One team types its number, so the pencil still edits Available.
    expect(screen.getByTitle('Edit Available')).toBeInTheDocument()
  })

  it('draws no team lines for a project one team serves', () => {
    render(<SprintColumnHeader sprint={makeSprint({ team_available: [team()] })} usedEffort={0} />)
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
  })
})
