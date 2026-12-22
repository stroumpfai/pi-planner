import { vi } from 'vitest'
import { render, screen, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { PBIRow } from '../PBIRow'
import { useAuthStore } from '@/stores/authStore'
import { useSettingsStore } from '@/stores/settingsStore'
import * as pbisService from '@/services/pbis'
import { NO_TEAM_STRIP, teamColor } from '@/utils/teamColors'
import type { PBI, ProjectTeam } from '@/types'

// Nothing here is about the project record: an unset one reads as 'pts', which
// is what these specs assert on. Mocked so rendering never reaches the network.
// The teams serving the project. None by default: the owner field draws nothing
// (ADR 0027) and every card carries the dashed no-team strip.
const teams = vi.hoisted(() => ({ list: [] as ProjectTeam[] }))
vi.mock('@/hooks/useProjectTeams', () => ({ useProjectTeams: () => ({ data: teams.list }) }))
vi.mock('@/hooks/useProjects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/useProjects')>()),
  useProject: () => ({ data: undefined }),
  useEffortUnit: () => 'pts',
}))

// An empty State List — the rows render their "(none)" State.
vi.mock('@/services/states', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/states')>()
  return { ...actual, statesApi: { ...actual.statesApi, list: vi.fn().mockResolvedValue([]) } }
})

// The modal reads the story's feature for its Epic, and the card the project's
// features for its owner; none here.
vi.mock('@/hooks/useFeatures', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/useFeatures')>()),
  useFeature: () => ({ data: undefined }),
  useFeatures: () => ({ data: [] }),
}))

vi.mock('@/services/pbis', () => ({
  pbisApi: { update: vi.fn(), delete: vi.fn().mockResolvedValue(undefined), list: vi.fn().mockResolvedValue([]) },
}))

const makeWrapper = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  )
}

const basePBI: PBI = {
  system_id: 'p-1',
  id: null,
  title: 'Login UI',
  description: null,
  effort: null,
  item_type: 'story',
  location: 'backlog',
  pi_id: null,
  swimlane_id: null,
  group_id: null,
  project_id: 'proj-1',
  parent_feature_system_id: 'feat-1',
  created_at: '2026-01-01T00:00:00Z',
  modified_at: '2026-01-01T00:00:00Z',
}

beforeEach(() => {
  teams.list = []
  useAuthStore.setState({ user: null, isEditing: false })
  useSettingsStore.setState({ showEffortUnit: true })
})

const card = () => screen.getByRole('button', { name: 'Login UI — open' })

describe('PBIRow', () => {
  it('shows title without prefix when id is null', () => {
    render(<PBIRow pbi={basePBI} projectId="proj-1" />, { wrapper: makeWrapper() })
    expect(screen.getByText('Login UI')).toBeInTheDocument()
    expect(screen.queryByText(/\[/)).not.toBeInTheDocument()
  })

  it('shows [102] prefix when id is set', () => {
    render(<PBIRow pbi={{ ...basePBI, id: 102 }} projectId="proj-1" />, { wrapper: makeWrapper() })
    expect(screen.getByText(/\[102\]/)).toBeInTheDocument()
  })

  it('shows effort badge', () => {
    render(<PBIRow pbi={{ ...basePBI, effort: 5 }} projectId="proj-1" />, { wrapper: makeWrapper() })
    expect(screen.getByText('5pts')).toBeInTheDocument()
  })

  it('shows a Bug badge on a bug', () => {
    render(<PBIRow pbi={{ ...basePBI, item_type: 'bug' }} projectId="proj-1" />, { wrapper: makeWrapper() })
    expect(within(card()).getByText('Bug')).toBeInTheDocument()
  })

  it('opens like a card on the board: no Edit or View button, the card itself', () => {
    useAuthStore.setState({ isEditing: true })
    render(<PBIRow pbi={basePBI} projectId="proj-1" />, { wrapper: makeWrapper() })
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'View details' })).not.toBeInTheDocument()
    expect(card()).toBeInTheDocument()
  })

  it('a click opens a read-only form for a reader, who gets no Delete', async () => {
    render(<PBIRow pbi={basePBI} projectId="proj-1" />, { wrapper: makeWrapper() })
    expect(screen.queryByRole('button', { name: /delete/i })).not.toBeInTheDocument()
    await userEvent.click(card())
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByLabelText(/title/i)).toBeDisabled()
    expect(within(dialog).queryByRole('button', { name: /save/i })).not.toBeInTheDocument()
  })

  it('a click opens an editable form in edit mode', async () => {
    useAuthStore.setState({ isEditing: true })
    render(<PBIRow pbi={basePBI} projectId="proj-1" />, { wrapper: makeWrapper() })
    await userEvent.click(screen.getByText('Login UI'))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByLabelText(/title/i)).not.toBeDisabled()
  })

  it('Enter on the focused card opens it', async () => {
    render(<PBIRow pbi={basePBI} projectId="proj-1" />, { wrapper: makeWrapper() })
    card().focus()
    await userEvent.keyboard('{Enter}')
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
  })

  it('Delete beside the card asks first, without opening the story', async () => {
    useAuthStore.setState({ isEditing: true })
    render(<PBIRow pbi={basePBI} projectId="proj-1" />, { wrapper: makeWrapper() })
    await userEvent.click(screen.getByRole('button', { name: /^delete$/i }))
    expect(await screen.findByText('Delete PBI')).toBeInTheDocument()
    expect(screen.queryByLabelText(/title/i)).not.toBeInTheDocument()
  })

  it('confirming Delete calls pbisApi.delete', async () => {
    useAuthStore.setState({ isEditing: true })
    render(<PBIRow pbi={basePBI} projectId="proj-1" />, { wrapper: makeWrapper() })
    await userEvent.click(screen.getByRole('button', { name: /^delete$/i }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: /delete/i }))
    await waitFor(() =>
      expect(pbisService.pbisApi.delete).toHaveBeenCalledWith('p-1'),
    )
  })
})

describe('PBIRow owner strip', () => {
  it("shows the story's effective owner", () => {
    teams.list = [{ team_id: 't-b', name: 'Borealis', color: 'teal', available_source: 'manual' }]
    render(<PBIRow pbi={{ ...basePBI, team_id: 't-b' }} projectId="proj-1" />, { wrapper: makeWrapper() })
    expect(card().parentElement).toHaveClass(...teamColor('teal').strip.split(' '))
    expect(card().parentElement).toHaveAttribute('title', 'Team: Borealis')
    expect(card()).toHaveAccessibleDescription('Team: Borealis')
  })

  it('carries the dashed strip when no team owns it', () => {
    render(<PBIRow pbi={basePBI} projectId="proj-1" />, { wrapper: makeWrapper() })
    expect(card().parentElement).toHaveClass(...NO_TEAM_STRIP.split(' '))
    expect(card()).toHaveAccessibleDescription('No team')
  })
})
