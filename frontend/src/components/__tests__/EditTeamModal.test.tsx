import { vi, type Mock } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { EditTeamModal } from '../EditTeamModal'
import * as apiModule from '@/services/api'
import * as teamsHooks from '@/hooks/useTeams'
import type { Team } from '@/types'

// Only the teams list is faked — it feeds the colour note. The read and the write
// stay real, so every `api.get` below is the team's own read.
vi.mock('@/hooks/useTeams', async (importOriginal) => ({
  ...(await importOriginal<typeof teamsHooks>()),
  useTeams: vi.fn(),
}))

const mockTeams = (teams: Team[]) =>
  vi.mocked(teamsHooks.useTeams).mockReturnValue({ data: teams } as unknown as ReturnType<typeof teamsHooks.useTeams>)

// The axios instance is the only thing faked here: `services/teams` and `useTeams`
// run for real, because the ETag round trip they perform is what is under test.
vi.mock('@/services/api', async (importOriginal) => {
  const actual = await importOriginal<typeof apiModule>()
  return {
    ...actual,
    api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
  }
})

// `vi.mocked` cannot see through axios's overloaded method signatures, so the
// instance is narrowed to the four calls this suite drives.
const mockApi = apiModule.api as unknown as {
  get: Mock
  post: Mock
  patch: Mock
  delete: Mock
}

function makeWrapper() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  )
}

const team: Team = {
  system_id: 't-1',
  name: 'Platform',
  description: null,
  normal_day_hours: 8,
  color: 'indigo',
  forecast_sprints: 5,
  member_count: 6,
  project_ids: [],
  created_at: '2026-01-01T00:00:00Z',
  modified_at: '2026-01-01T00:00:00Z',
}

const readResponse = (etag: string, over: Partial<Team> = {}) => ({
  data: { ...team, ...over },
  headers: { etag },
})

const httpError = (status: number, detail: unknown) => ({ response: { status, data: { detail } } })

describe('EditTeamModal', () => {
  const onClose = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    mockTeams([])
    mockApi.get.mockResolvedValue(readResponse('"tag-1"'))
  })

  it('prefills from the read it will write against, not from the row it was handed', async () => {
    // The list row can be minutes old. Populating from it while writing against a
    // fresh tag is what would let this save silently revert someone else (§4.2).
    mockApi.get.mockResolvedValue(readResponse('"tag-1"', { name: 'Platform Renamed' }))

    render(<EditTeamModal open team={team} onClose={onClose} />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getByLabelText(/^name/i)).toHaveValue('Platform Renamed'))
    expect(screen.getByLabelText(/hours per day/i)).toHaveValue(8)
  })

  it('renames the team, sending the If-Match from the read that filled the form', async () => {
    mockApi.patch.mockResolvedValue(readResponse('"tag-2"', { name: 'Platform Core' }))

    render(<EditTeamModal open team={team} onClose={onClose} />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getByLabelText(/^name/i)).toHaveValue('Platform'))
    await userEvent.clear(screen.getByLabelText(/^name/i))
    await userEvent.type(screen.getByLabelText(/^name/i), 'Platform Core')
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }))

    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(mockApi.get).toHaveBeenCalledWith('/teams/t-1')
    // Exactly one read: a second one taken just before the write would narrow the
    // guarded window to nothing and make the precondition vacuous.
    expect(mockApi.get).toHaveBeenCalledTimes(1)
    expect(mockApi.patch).toHaveBeenCalledWith(
      '/teams/t-1',
      { name: 'Platform Core', description: null, normal_day_hours: 8, forecast_sprints: 5, color: 'indigo' },
      { headers: { 'If-Match': '"tag-1"' } },
    )
  })

  it('shows the current colour and saves a new one', async () => {
    mockApi.get.mockResolvedValue(readResponse('"tag-1"', { color: 'teal' }))
    mockApi.patch.mockResolvedValue(readResponse('"tag-2"', { color: 'rose' }))

    render(<EditTeamModal open team={team} onClose={onClose} />, { wrapper: makeWrapper() })
    const group = within(await screen.findByRole('group', { name: 'Colour' }))
    expect(group.getByRole('radio', { name: 'Teal' })).toBeChecked()
    // Editing has no "Automatic": the team already has a colour.
    expect(group.queryByRole('radio', { name: 'Automatic' })).not.toBeInTheDocument()

    await userEvent.click(group.getByRole('radio', { name: 'Rose' }))
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(mockApi.patch).toHaveBeenCalledWith(
      '/teams/t-1',
      expect.objectContaining({ color: 'rose' }),
      { headers: { 'If-Match': '"tag-1"' } },
    )
  })

  it('shows the forecast window and saves a new one', async () => {
    mockApi.get.mockResolvedValue(readResponse('"tag-1"', { forecast_sprints: 6 }))
    mockApi.patch.mockResolvedValue(readResponse('"tag-2"', { forecast_sprints: 3 }))

    render(<EditTeamModal open team={team} onClose={onClose} />, { wrapper: makeWrapper() })
    const field = await screen.findByLabelText(/forecast window/i)
    expect(field).toHaveValue(6)
    expect(field).toHaveAccessibleDescription(/how many sprints the achievement forecast averages/i)

    await userEvent.clear(field)
    await userEvent.type(field, '3')
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(mockApi.patch).toHaveBeenCalledWith(
      '/teams/t-1',
      expect.objectContaining({ forecast_sprints: 3 }),
      { headers: { 'If-Match': '"tag-1"' } },
    )
  })

  it.each(['0', '13', '2.5', ''])('refuses a forecast window of %j without saving', async (value) => {
    render(<EditTeamModal open team={team} onClose={onClose} />, { wrapper: makeWrapper() })
    const field = await screen.findByLabelText(/forecast window/i)
    await userEvent.clear(field)
    if (value) await userEvent.type(field, value)
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }))

    expect(await screen.findByText('Between 1 and 12 sprints')).toBeInTheDocument()
    expect(mockApi.patch).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('reports a taken name on the name field', async () => {
    mockApi.get.mockResolvedValue(readResponse('"tag-1"'))
    mockApi.patch.mockRejectedValue(
      httpError(409, { error: 'TEAM_NAME_TAKEN', message: "A team named 'Frontline' already exists" }),
    )

    render(<EditTeamModal open team={team} onClose={onClose} />, { wrapper: makeWrapper() })
    await screen.findByLabelText(/^name/i)
    await userEvent.clear(screen.getByLabelText(/^name/i))
    await userEvent.type(screen.getByLabelText(/^name/i), 'Frontline')
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }))

    expect(await screen.findByText('A team with this name already exists')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('says the team changed when the write is stale, and keeps the dialog open', async () => {
    mockApi.get.mockResolvedValue(readResponse('"tag-1"'))
    mockApi.patch.mockRejectedValue(
      httpError(412, {
        error: 'STALE',
        message: 'This row changed since you read it.',
        current: { ...team, name: 'Platform (renamed elsewhere)' },
      }),
    )

    render(<EditTeamModal open team={team} onClose={onClose} />, { wrapper: makeWrapper() })
    await screen.findByLabelText(/^name/i)
    await userEvent.clear(screen.getByLabelText(/^name/i))
    await userEvent.type(screen.getByLabelText(/^name/i), 'Platform Core')
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(/this team changed while you had it open/i)
    expect(alert).toHaveTextContent(/refreshed/i)
    expect(onClose).not.toHaveBeenCalled()
    // The edit survives, so resubmitting reapplies it against a fresh tag.
    expect(screen.getByLabelText(/^name/i)).toHaveValue('Platform Core')
  })

  it('retries a stale write against the tag the refresh brought back', async () => {
    mockApi.get
      .mockResolvedValueOnce(readResponse('"tag-1"'))
      .mockResolvedValue(readResponse('"tag-2"', { name: 'Renamed elsewhere' }))
    mockApi.patch
      .mockRejectedValueOnce(
        httpError(412, { error: 'STALE', message: 'changed', current: team }),
      )
      .mockResolvedValue(readResponse('"tag-3"', { name: 'Platform Core' }))

    render(<EditTeamModal open team={team} onClose={onClose} />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getByLabelText(/^name/i)).toHaveValue('Platform'))
    await userEvent.clear(screen.getByLabelText(/^name/i))
    await userEvent.type(screen.getByLabelText(/^name/i), 'Platform Core')
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }))
    await screen.findByRole('alert')

    await userEvent.click(screen.getByRole('button', { name: /^save$/i }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())

    // The retry carries the tag from the refresh, not the one that was rejected,
    // and the user's typing is still what gets sent.
    expect(mockApi.patch).toHaveBeenLastCalledWith(
      '/teams/t-1',
      { name: 'Platform Core', description: null, normal_day_hours: 8, forecast_sprints: 5, color: 'indigo' },
      { headers: { 'If-Match': '"tag-2"' } },
    )
  })

  describe('a colour shared with a team on the same project', () => {
    const platform: Team = { ...team, project_ids: ['p-1', 'p-2'] }
    const billing: Team = { ...team, system_id: 't-2', name: 'Billing', color: 'rose', project_ids: ['p-2'] }
    const data: Team = { ...team, system_id: 't-3', name: 'Data', color: 'rose', project_ids: ['p-1'] }
    const search: Team = { ...team, system_id: 't-4', name: 'Search', color: 'teal', project_ids: ['p-9'] }

    it('says so under the picker when the chosen colour collides, and still saves', async () => {
      mockTeams([platform, billing, search])
      mockApi.patch.mockResolvedValue(readResponse('"tag-2"', { color: 'rose' }))

      render(<EditTeamModal open team={platform} onClose={onClose} />, { wrapper: makeWrapper() })
      const group = within(await screen.findByRole('group', { name: 'Colour' }))
      expect(screen.queryByRole('status')).not.toBeInTheDocument()

      await userEvent.click(group.getByRole('radio', { name: 'Rose' }))
      expect(screen.getByRole('status')).toHaveTextContent(
        'Billing has this colour too and shares a project with this team',
      )

      await userEvent.click(screen.getByRole('button', { name: /^save$/i }))
      await waitFor(() => expect(onClose).toHaveBeenCalled())
      expect(mockApi.patch).toHaveBeenCalledWith(
        '/teams/t-1',
        expect.objectContaining({ color: 'rose' }),
        { headers: { 'If-Match': '"tag-1"' } },
      )
    })

    it('names every such team', async () => {
      mockTeams([platform, billing, data])

      render(<EditTeamModal open team={platform} onClose={onClose} />, { wrapper: makeWrapper() })
      const group = within(await screen.findByRole('group', { name: 'Colour' }))
      await userEvent.click(group.getByRole('radio', { name: 'Rose' }))

      expect(screen.getByRole('status')).toHaveTextContent('Billing and Data have this colour too and share a project')
    })

    it('says it for the colour the team already has', async () => {
      mockTeams([platform, { ...billing, color: 'indigo' }])

      render(<EditTeamModal open team={platform} onClose={onClose} />, { wrapper: makeWrapper() })

      expect(await screen.findByRole('status')).toHaveTextContent('Billing has this colour too')
    })

    it('says nothing when the other team shares no project', async () => {
      mockTeams([platform, search])

      render(<EditTeamModal open team={platform} onClose={onClose} />, { wrapper: makeWrapper() })
      const group = within(await screen.findByRole('group', { name: 'Colour' }))
      await userEvent.click(group.getByRole('radio', { name: 'Teal' }))

      expect(screen.queryByRole('status')).not.toBeInTheDocument()
    })
  })
})
