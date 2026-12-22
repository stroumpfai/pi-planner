import { vi } from 'vitest'
import { render, screen, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { FeatureRow } from '../FeatureRow'
import { useAuthStore } from '@/stores/authStore'
import * as featuresService from '@/services/features'
import { NO_TEAM_STRIP, teamColor } from '@/utils/teamColors'
import type { Feature, ProjectTeam } from '@/types'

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

vi.mock('@/services/features', () => ({
  featuresApi: { update: vi.fn(), delete: vi.fn().mockResolvedValue(undefined), list: vi.fn().mockResolvedValue([]) },
}))
vi.mock('@/services/pbis', () => ({
  pbisApi: { list: vi.fn().mockResolvedValue([]) },
}))

const makeWrapper = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  )
}

const baseFeature: Feature = {
  system_id: 'f-1',
  id: null,
  title: 'Auth Feature',
  description: null,
  effort: undefined,
  continued_from_feature_id: null,
  location: 'backlog',
  pi_id: null,
  swimlane_id: null,
  project_id: 'p-1',
  created_at: '2026-01-01T00:00:00Z',
  modified_at: '2026-01-01T00:00:00Z',
}

beforeEach(() => {
  teams.list = []
  useAuthStore.setState({ user: null, isEditing: false })
})

describe('FeatureRow', () => {
  it('shows title when id is null', () => {
    render(<FeatureRow feature={baseFeature} projectId="p-1" />, { wrapper: makeWrapper() })
    expect(screen.getByText('Auth Feature')).toBeInTheDocument()
    expect(screen.queryByText(/\[/)).not.toBeInTheDocument()
  })

  it('shows [101] prefix when user id is set', () => {
    render(
      <FeatureRow feature={{ ...baseFeature, id: 101 }} projectId="p-1" />,
      { wrapper: makeWrapper() },
    )
    // ID and title are in separate spans; use regex to find the ID prefix
    expect(screen.getByText(/\[101\]/)).toBeInTheDocument()
    expect(screen.getByText('Auth Feature')).toBeInTheDocument()
  })

  it('shows effort badge', () => {
    render(
      <FeatureRow feature={{ ...baseFeature, effort: 13 }} projectId="p-1" />,
      { wrapper: makeWrapper() },
    )
    expect(screen.getByText('13pts')).toBeInTheDocument()
  })

  it('offers no Delete and no Edit / View-details icon when not in edit mode', () => {
    useAuthStore.setState({ isEditing: false })
    render(<FeatureRow feature={baseFeature} projectId="p-1" />, { wrapper: makeWrapper() })
    expect(screen.queryByRole('button', { name: 'View details' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /delete/i })).not.toBeInTheDocument()
  })

  it('offers Delete in edit mode', () => {
    useAuthStore.setState({ isEditing: true })
    render(<FeatureRow feature={baseFeature} projectId="p-1" />, { wrapper: makeWrapper() })
    expect(screen.getByRole('button', { name: /delete/i })).toBeInTheDocument()
  })

  it('clicking the title opens a read-only modal when not in edit mode', async () => {
    useAuthStore.setState({ isEditing: false })
    render(<FeatureRow feature={baseFeature} projectId="p-1" />, { wrapper: makeWrapper() })
    await userEvent.click(screen.getByRole('button', { name: 'Auth Feature — open' }))
    expect(await screen.findByText('Feature details')).toBeInTheDocument()
  })

  it('expands to show PBIList on toggle', async () => {
    render(<FeatureRow feature={baseFeature} projectId="p-1" />, { wrapper: makeWrapper() })
    await userEvent.click(screen.getByRole('button', { name: /expand/i }))
    // PBIList renders — "No stories yet" confirms PBIList is mounted
    expect(await screen.findByText(/no stories yet/i)).toBeInTheDocument()
  })

  it('clicking the title opens the Edit Feature modal in edit mode', async () => {
    useAuthStore.setState({ isEditing: true })
    render(<FeatureRow feature={baseFeature} projectId="p-1" />, { wrapper: makeWrapper() })
    await userEvent.click(screen.getByRole('button', { name: 'Auth Feature — open' }))
    expect(await screen.findByText('Edit Feature')).toBeInTheDocument()
  })

  it('Cancel button in edit modal calls handleClose and closes the dialog', async () => {
    useAuthStore.setState({ isEditing: true })
    render(<FeatureRow feature={baseFeature} projectId="p-1" />, { wrapper: makeWrapper() })
    await userEvent.click(screen.getByRole('button', { name: 'Auth Feature — open' }))
    await screen.findByText('Edit Feature')
    await userEvent.click(screen.getByRole('button', { name: /cancel/i }))
    await waitFor(() => expect(screen.queryByText('Edit Feature')).not.toBeInTheDocument())
  })

  it('submitting edit form calls featuresApi.update', async () => {
    vi.mocked(featuresService.featuresApi.update).mockResolvedValue(baseFeature)
    useAuthStore.setState({ isEditing: true })
    render(<FeatureRow feature={baseFeature} projectId="p-1" />, { wrapper: makeWrapper() })
    await userEvent.click(screen.getByRole('button', { name: 'Auth Feature — open' }))
    await screen.findByText('Edit Feature')
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }))
    await waitFor(() =>
      expect(featuresService.featuresApi.update).toHaveBeenCalledWith(
        baseFeature.system_id,
        expect.any(Object),
      ),
    )
  })

  it('delete button click shows Delete feature confirm dialog', async () => {
    useAuthStore.setState({ isEditing: true })
    render(<FeatureRow feature={baseFeature} projectId="p-1" />, { wrapper: makeWrapper() })
    await userEvent.click(screen.getByRole('button', { name: /delete/i }))
    expect(await screen.findByText('Delete feature')).toBeInTheDocument()
  })

  it('confirming delete calls featuresApi.delete with feature id', async () => {
    useAuthStore.setState({ isEditing: true })
    render(<FeatureRow feature={baseFeature} projectId="p-1" />, { wrapper: makeWrapper() })
    await userEvent.click(screen.getByRole('button', { name: /delete/i }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: /delete/i }))
    expect(featuresService.featuresApi.delete).toHaveBeenCalledWith(baseFeature.system_id)
  })
})

const BOREALIS: ProjectTeam = { team_id: 't-b', name: 'Borealis', color: 'teal', available_source: 'manual' }
const CASSINI: ProjectTeam = { team_id: 't-c', name: 'Cassini', color: 'orange', available_source: 'manual', is_default: true }

describe('FeatureRow owner strip', () => {
  const title = () => screen.getByRole('button', { name: 'Auth Feature — open' })

  it("shows the feature's owner: its own team, else the default team", () => {
    teams.list = [BOREALIS, CASSINI]
    const { unmount } = render(<FeatureRow feature={{ ...baseFeature, team_id: 't-b' }} projectId="p-1" />, { wrapper: makeWrapper() })
    expect(title().parentElement).toHaveClass(...teamColor('teal').strip.split(' '))
    expect(title().parentElement).toHaveAttribute('title', 'Team: Borealis')
    expect(title()).toHaveAccessibleDescription('Team: Borealis')
    unmount()

    render(<FeatureRow feature={baseFeature} projectId="p-1" />, { wrapper: makeWrapper() })
    expect(title().parentElement).toHaveClass(...teamColor('orange').strip.split(' '))
    expect(title()).toHaveAccessibleDescription('Team: Cassini')
  })

  it('carries the dashed strip on a project no team serves', () => {
    render(<FeatureRow feature={baseFeature} projectId="p-1" />, { wrapper: makeWrapper() })
    expect(title().parentElement).toHaveClass(...NO_TEAM_STRIP.split(' '))
    expect(title()).toHaveAccessibleDescription('No team')
  })
})
