import { vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { SprintCapacityModal } from '../SprintCapacityModal'
import { useSetTeamAvailable, useUpdateSprint } from '@/hooks/useSprints'
import type { Sprint, SprintTeamAvailable } from '@/types'

vi.mock('@/hooks/useSprints')

const makeWrapper = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  )
}

const mutateAsync = vi.fn()
const setTeamAvailable = vi.fn()

const fakeSprint: Sprint = {
  system_id: 's-1',
  pi_id: 'pi-1',
  sprint_index: 1,
  available: 10,
  start_date: null,
  end_date: null,
  effort: 0,
  created_at: '2026-01-01T00:00:00Z',
  modified_at: '2026-01-01T00:00:00Z',
}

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

const defaultProps = {
  open: true,
  sprint: fakeSprint,
  piId: 'pi-1',
  onClose: vi.fn(),
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(useUpdateSprint).mockReturnValue({
    mutateAsync,
    isPending: false,
  } as unknown as ReturnType<typeof useUpdateSprint>)
  vi.mocked(useSetTeamAvailable).mockReturnValue({
    mutateAsync: setTeamAvailable,
    isPending: false,
  } as unknown as ReturnType<typeof useSetTeamAvailable>)
})

describe('SprintCapacityModal', () => {
  it('renders the sprint label in the title', () => {
    render(<SprintCapacityModal {...defaultProps} />, { wrapper: makeWrapper() })
    expect(screen.getByText(/edit sprint 2/i)).toBeInTheDocument()
  })

  it('shows the current Available value in the input', () => {
    render(<SprintCapacityModal {...defaultProps} />, { wrapper: makeWrapper() })
    expect(screen.getByRole('spinbutton')).toHaveValue(10)
  })

  it('submitting calls mutateAsync with the new Available', async () => {
    mutateAsync.mockResolvedValue({})
    render(<SprintCapacityModal {...defaultProps} />, { wrapper: makeWrapper() })
    const input = screen.getByRole('spinbutton')
    await userEvent.clear(input)
    await userEvent.type(input, '20')
    await userEvent.click(screen.getByRole('button', { name: /save/i }))
    expect(mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({ sprintId: 's-1', body: expect.objectContaining({ available: 20 }) }),
    )
  })

  it('shows validation error when Available is cleared (NaN)', async () => {
    // min="0" on the number input stops HTML5 form submission for negative values,
    // but an empty value (parseInt → NaN) passes HTML5 validation and hits our check.
    render(<SprintCapacityModal {...defaultProps} />, { wrapper: makeWrapper() })
    const input = screen.getByRole('spinbutton')
    await userEvent.clear(input)
    await userEvent.click(screen.getByRole('button', { name: /save/i }))
    await waitFor(() =>
      expect(screen.getByText(/available must be 0 or greater/i)).toBeInTheDocument(),
    )
    expect(mutateAsync).not.toHaveBeenCalled()
  })

  it('shows fallback error when mutation fails', async () => {
    mutateAsync.mockRejectedValue(new Error('Server error'))
    render(<SprintCapacityModal {...defaultProps} />, { wrapper: makeWrapper() })
    await userEvent.click(screen.getByRole('button', { name: /save/i }))
    await waitFor(() =>
      expect(screen.getByText(/failed to update sprint/i)).toBeInTheDocument(),
    )
  })
  // ── A derived Available is read-only here (teams.md §6.4) ──────────────────

  it('locks Available and names the team it came from', () => {
    render(
      <SprintCapacityModal
        {...defaultProps}
        sprint={{ ...fakeSprint, available: 21, team_available: [team()] }}
      />,
      { wrapper: makeWrapper() },
    )

    expect(screen.getByLabelText(/^Available/)).toHaveAttribute('readonly')
    expect(screen.getByText(/Derived from team Platform/)).toBeInTheDocument()
    expect(screen.getByText(/pushed 20\.04\.2026/)).toBeInTheDocument()
  })

  it('saves the dates without touching Available on a derived sprint', async () => {
    // Sending the value back unchanged would still be a write the API refuses
    // with 409 AVAILABLE_IS_DERIVED, so the field is left out of the body.
    mutateAsync.mockResolvedValue({})
    render(
      <SprintCapacityModal
        {...defaultProps}
        sprint={{ ...fakeSprint, available: 21, team_available: [team()] }}
      />,
      { wrapper: makeWrapper() },
    )

    await userEvent.type(screen.getByLabelText('Start date'), '06.04.2026')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(mutateAsync).toHaveBeenCalled())
    expect(mutateAsync.mock.calls[0][0].body).not.toHaveProperty('available')
    expect(mutateAsync.mock.calls[0][0].body.start_date).toBe('2026-04-06')
  })

  it('leaves Available editable on a manual project', () => {
    render(
      <SprintCapacityModal
        {...defaultProps}
        sprint={{ ...fakeSprint, team_available: [team({ available_source: 'manual', pushed_at: null })] }}
      />,
      { wrapper: makeWrapper() },
    )
    expect(screen.getByLabelText(/^Available/)).not.toHaveAttribute('readonly')
  })

  // ── Several teams: Available is per team (ADR 0028) ────────────────────────

  it('types one team\'s Available and leaves the derived team\'s alone', async () => {
    mutateAsync.mockResolvedValue({})
    setTeamAvailable.mockResolvedValue({})
    render(
      <SprintCapacityModal
        {...defaultProps}
        sprint={{
          ...fakeSprint,
          available: 30,
          team_available: [
            team({ team_id: 't-1', team_name: 'Alpha', available: 20, available_source: 'manual', pushed_at: null }),
            team({ team_id: 't-2', team_name: 'Beta', available: 10 }),
          ],
        }}
      />,
      { wrapper: makeWrapper() },
    )

    expect(screen.getByLabelText('Beta')).toHaveAttribute('readonly')
    const alpha = screen.getByLabelText('Alpha')
    await userEvent.clear(alpha)
    await userEvent.type(alpha, '25')
    expect(screen.getByText('35')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(setTeamAvailable).toHaveBeenCalledTimes(1))
    expect(setTeamAvailable).toHaveBeenCalledWith({ sprintId: 's-1', teamId: 't-1', available: 25 })
    // The total is a sum, never typed: the sprint write carries dates only.
    expect(mutateAsync.mock.calls[0][0].body).not.toHaveProperty('available')
  })
})
