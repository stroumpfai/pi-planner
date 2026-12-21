import { vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { PIListPanel } from '../PIListPanel'
import * as pisService from '@/services/pis'
import * as projectsService from '@/services/projects'
import { useAuthStore } from '@/stores/authStore'
import { withRouter } from '@/test/router'

vi.mock('@/services/pis')
vi.mock('@/services/projects')
vi.mock('@/services/teamPush', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/teamPush')>()
  return { ...actual, teamPushApi: { ...actual.teamPushApi, status: vi.fn().mockResolvedValue([]) } }
})
const mockApi = vi.mocked(pisService.pisApi)
const mockProjectsApi = vi.mocked(projectsService.projectsApi)

const makeWrapper = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={qc}>{withRouter(children, '/projects/p-1')}</QueryClientProvider>
  )
}

const fakePI = {
  system_id: 'pi-1',
  project_id: 'p-1',
  name: 'Q1-2026',
  description: null,
  state: 'draft' as const,
  start_date: null,
  end_date: null,
  created_at: '2026-01-01T00:00:00Z',
  modified_at: '2026-01-01T00:00:00Z',
}

beforeEach(() => {
  vi.clearAllMocks()
  useAuthStore.setState({ user: null, isEditing: false })
})

describe('PIListPanel', () => {
  it('shows "Views" as the panel title', async () => {
    mockApi.list = vi.fn().mockResolvedValue([])
    render(<PIListPanel projectId="p-1" activePIId={null} />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getByText('Views')).toBeInTheDocument())
  })

  it('renders a pinned Backlog entry above the PI list and selects it on click', async () => {
    mockApi.list = vi.fn().mockResolvedValue([fakePI])
    render(<PIListPanel projectId="p-1" activePIId={null} />, { wrapper: makeWrapper() })
    await waitFor(() => screen.getByText('Q1-2026'))
    await userEvent.click(screen.getByRole('link', { name: 'Backlog' }))
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/projects\/p-1$/)
  })

  it('shows "No PIs yet" when empty', async () => {
    mockApi.list = vi.fn().mockResolvedValue([])
    render(<PIListPanel projectId="p-1" activePIId={null} />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getByText(/no pis yet/i)).toBeInTheDocument())
  })

  it('renders PI names and state badges', async () => {
    mockApi.list = vi.fn().mockResolvedValue([fakePI])
    render(<PIListPanel projectId="p-1" activePIId={null} />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getByText('Q1-2026')).toBeInTheDocument())
    expect(screen.getByText('Draft')).toBeInTheDocument()
  })

  it('+ New PI disabled when not in edit mode', async () => {
    mockApi.list = vi.fn().mockResolvedValue([])
    render(<PIListPanel projectId="p-1" activePIId={null} />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getByRole('button', { name: /\+ new pi/i })).toBeDisabled())
  })

  it('+ New PI enabled in edit mode', async () => {
    useAuthStore.setState({ isEditing: true })
    mockApi.list = vi.fn().mockResolvedValue([])
    render(<PIListPanel projectId="p-1" activePIId={null} />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getByRole('button', { name: /\+ new pi/i })).not.toBeDisabled())
  })

  it('state transition buttons only shown in edit mode', async () => {
    useAuthStore.setState({ isEditing: true })
    mockApi.list = vi.fn().mockResolvedValue([fakePI])
    render(<PIListPanel projectId="p-1" activePIId={null} />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getByRole('button', { name: /start pi/i })).toBeInTheDocument())
  })

  it('state transition buttons hidden when not in edit mode', async () => {
    useAuthStore.setState({ isEditing: false })
    mockApi.list = vi.fn().mockResolvedValue([fakePI])
    render(<PIListPanel projectId="p-1" activePIId={null} />, { wrapper: makeWrapper() })
    await waitFor(() => screen.getByText('Q1-2026'))
    expect(screen.queryByRole('button', { name: /start pi/i })).not.toBeInTheDocument()
  })

  it('clicking + New PI opens create PI modal', async () => {
    useAuthStore.setState({ isEditing: true })
    mockApi.list = vi.fn().mockResolvedValue([])
    // The New PI dialog reads the project's sprints per PI once it opens.
    mockProjectsApi.get = vi.fn().mockResolvedValue({ system_id: 'p-1', sprints_per_increment: 6 })
    render(<PIListPanel projectId="p-1" activePIId={null} />, { wrapper: makeWrapper() })
    await waitFor(() => screen.getByRole('button', { name: /\+ new pi/i }))
    await userEvent.click(screen.getByRole('button', { name: /\+ new pi/i }))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(await screen.findByLabelText(/^sprints$/i)).toHaveValue(6)
  })

  it('Delete button click shows confirm dialog', async () => {
    useAuthStore.setState({ isEditing: true })
    mockApi.list = vi.fn().mockResolvedValue([fakePI])
    render(<PIListPanel projectId="p-1" activePIId={null} />, { wrapper: makeWrapper() })
    await waitFor(() => screen.getByText('Q1-2026'))
    await userEvent.click(screen.getByRole('button', { name: /delete/i }))
    expect(await screen.findByText('Delete PI')).toBeInTheDocument()
  })

  it('confirming Delete PI calls pisApi.delete with PI id', async () => {
    useAuthStore.setState({ isEditing: true })
    mockApi.list = vi.fn().mockResolvedValue([fakePI])
    mockApi.delete = vi.fn().mockResolvedValue(undefined)
    render(<PIListPanel projectId="p-1" activePIId={null} />, { wrapper: makeWrapper() })
    await waitFor(() => screen.getByText('Q1-2026'))
    await userEvent.click(screen.getByRole('button', { name: /delete/i }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: /delete/i }))
    expect(mockApi.delete).toHaveBeenCalledWith(fakePI.system_id)
  })

  it('clicking a PI item opens its board URL', async () => {
    mockApi.list = vi.fn().mockResolvedValue([fakePI])
    render(<PIListPanel projectId="p-1" activePIId={null} />, { wrapper: makeWrapper() })
    await waitFor(() => screen.getByText('Q1-2026'))
    await userEvent.click(screen.getByRole('link', { name: /Q1-2026/i }))
    expect(screen.getByTestId('location')).toHaveTextContent('/projects/p-1/pis/pi-1')
  })

  it('clicking the open PI again returns to the Backlog URL', async () => {
    mockApi.list = vi.fn().mockResolvedValue([fakePI])
    render(<PIListPanel projectId="p-1" activePIId="pi-1" />, { wrapper: makeWrapper() })
    await waitFor(() => screen.getByText('Q1-2026'))
    await userEvent.click(screen.getByRole('link', { name: /Q1-2026/i }))
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/projects\/p-1$/)
  })

  it('clicking Start PI and confirming calls pisApi.update with in_progress state', async () => {
    useAuthStore.setState({ isEditing: true })
    mockApi.list = vi.fn().mockResolvedValue([fakePI])
    mockApi.update = vi.fn().mockResolvedValue({ ...fakePI, state: 'in_progress' })
    render(<PIListPanel projectId="p-1" activePIId={null} />, { wrapper: makeWrapper() })
    await waitFor(() => screen.getByRole('button', { name: /start pi/i }))
    await userEvent.click(screen.getByRole('button', { name: /start pi/i }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: /start pi/i }))
    expect(mockApi.update).toHaveBeenCalledWith(fakePI.system_id, { state: 'in_progress' })
  })
})

describe('PIListPanel — a project that says Quarter (D6)', () => {
  const quarterWrapper = () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    qc.setQueryData(['projects', 'p-1'], { system_id: 'p-1', increment_term: 'Quarter', increment_term_plural: 'Quarters' })
    return ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={qc}>{withRouter(children, '/projects/p-1')}</QueryClientProvider>
    )
  }

  it('offers New Quarter, and says when there are none', async () => {
    useAuthStore.setState({ isEditing: true })
    mockApi.list = vi.fn().mockResolvedValue([])
    render(<PIListPanel projectId="p-1" activePIId={null} />, { wrapper: quarterWrapper() })
    expect(await screen.findByText('No quarters yet')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '+ New Quarter' })).toBeInTheDocument()
  })

  it('names the state change and the delete by the term', async () => {
    useAuthStore.setState({ isEditing: true })
    mockApi.list = vi.fn().mockResolvedValue([fakePI])
    render(<PIListPanel projectId="p-1" activePIId={null} />, { wrapper: quarterWrapper() })
    expect(await screen.findByRole('button', { name: 'Start Quarter' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /^Delete$/ }))
    expect(await screen.findByRole('heading', { name: 'Delete Quarter' })).toBeInTheDocument()
  })

  it('marks a PI whose sprints differ from the team, with the count and a tooltip', async () => {
    const { teamPushApi } = await import('@/services/teamPush')
    vi.mocked(teamPushApi.status).mockResolvedValue([{
      project_id: 'p-1', project_name: 'ISK', team_id: 't-1', team_name: 'Platform', share_pct: 100,
      available_source: 'factor', stale_sprints: 2, last_pushed_at: null,
      stale_pis: [{ pi_id: 'pi-1', pi_name: 'Q1-2026', stale_sprints: 2 }],
    }])
    mockApi.list = vi.fn().mockResolvedValue([fakePI, { ...fakePI, system_id: 'pi-2', name: 'Q2-2026' }])
    render(<PIListPanel projectId="p-1" activePIId={null} />, { wrapper: makeWrapper() })

    // Part of the row's link name, so a screen reader hears it on the row.
    const stale = await screen.findByRole('link', { name: /Q1-2026.*2 sprints of this PI differ from team Platform/ })
    expect(screen.getByRole('link', { name: /Q2-2026/ })).not.toHaveTextContent(/differ/)

    await userEvent.hover(within(stale).getByText('2'))
    expect(await screen.findByRole('tooltip')).toHaveTextContent('2 sprints of this PI differ from team Platform')
  })
})
