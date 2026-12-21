import { vi } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BacklogPage } from '../BacklogPage'
import * as featuresService from '@/services/features'
import * as pbisService from '@/services/pbis'
import { useAuthStore } from '@/stores/authStore'

// Nothing here is about the project record: an unset one reads as 'pts', which
// is what these specs assert on. Mocked so rendering never reaches the network.
// The create form reads the project's State List; these specs are not about States.
// No team serves the project here: the owner field draws nothing (ADR 0027).
vi.mock('@/hooks/useProjectTeams', () => ({ useProjectTeams: () => ({ data: [] }) }))
vi.mock('@/hooks/useStates', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/useStates')>()),
  useStates: () => ({ data: [], isLoading: false }),
  useStatesForType: () => ({ states: [], isLoading: false }),
}))
vi.mock('@/hooks/useProjects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/useProjects')>()),
  useProject: () => ({ data: undefined }),
  useEffortUnit: () => 'pts',
}))

// No PIs: nothing to move a feature into.
vi.mock('@/services/pis', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/pis')>()
  return { ...actual, pisApi: { ...actual.pisApi, list: vi.fn().mockResolvedValue([]) } }
})

vi.mock('@/services/features')
vi.mock('@/services/pbis')
vi.mock('@/components/ImportCSVModal', () => ({
  ImportCSVModal: ({ open, onClose }: { open: boolean; onClose: () => void }) =>
    open ? <button data-testid="mock-import-close" onClick={onClose}>close-import</button> : null,
}))
const mockApi = vi.mocked(featuresService.featuresApi)
const mockPbiApi = vi.mocked(pbisService.pbisApi)

const makeWrapper = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  )
}

const fakeFeature = {
  system_id: 'f-1',
  id: 101,
  title: 'Auth Feature',
  description: null,
  effort: 5,
  location: 'backlog' as const,
  pi_id: null,
  swimlane_id: null,
  project_id: 'p-1',
  created_at: '2026-01-01T00:00:00Z',
  modified_at: '2026-01-01T00:00:00Z',
}

const fakePBI = {
  system_id: 'pbi-1',
  id: 201,
  title: 'Login flow',
  description: null,
  item_type: 'story' as const,
  effort: 3,
  location: 'backlog' as const,
  parent_feature_system_id: 'f-1',
  pi_id: null,
  swimlane_id: null,
  group_id: null,
  project_id: 'p-1',
  created_at: '2026-01-01T00:00:00Z',
  modified_at: '2026-01-01T00:00:00Z',
}

beforeEach(() => {
  vi.clearAllMocks()
  useAuthStore.setState({ user: null, isEditing: false })
  mockPbiApi.list = vi.fn().mockResolvedValue([])
})

describe('BacklogPage', () => {
  it('shows empty state when no features', async () => {
    mockApi.list = vi.fn().mockResolvedValue([])
    render(<BacklogPage projectId="p-1" />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getByText(/no features in the backlog/i)).toBeInTheDocument())
  })

  it('renders feature rows from API', async () => {
    mockApi.list = vi.fn().mockResolvedValue([fakeFeature])
    render(<BacklogPage projectId="p-1" />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getByText('Auth Feature')).toBeInTheDocument())
    expect(screen.getByText('5pts')).toBeInTheDocument()
  })

  it('does not show PI features in backlog', async () => {
    const piFeature = { ...fakeFeature, system_id: 'f-2', title: 'In PI', location: 'pi' as const }
    mockApi.list = vi.fn().mockResolvedValue([fakeFeature, piFeature])
    render(<BacklogPage projectId="p-1" />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getByText('Auth Feature')).toBeInTheDocument())
    expect(screen.queryByText('In PI')).not.toBeInTheDocument()
  })

  it('+ Feature button disabled when not in edit mode', async () => {
    mockApi.list = vi.fn().mockResolvedValue([])
    render(<BacklogPage projectId="p-1" />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getByRole('button', { name: /\+ feature/i })).toBeDisabled())
  })

  it('+ Feature button enabled in edit mode', async () => {
    useAuthStore.setState({ isEditing: true })
    mockApi.list = vi.fn().mockResolvedValue([])
    render(<BacklogPage projectId="p-1" />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getByRole('button', { name: /\+ feature/i })).not.toBeDisabled())
  })

  it('sort buttons visible', async () => {
    mockApi.list = vi.fn().mockResolvedValue([])
    render(<BacklogPage projectId="p-1" />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getByRole('button', { name: /newest/i })).toBeInTheDocument())
    expect(screen.getByRole('button', { name: /name/i })).toBeInTheDocument()
  })

  it('clicking sort Name calls API with sort=name', async () => {
    mockApi.list = vi.fn().mockResolvedValue([])
    render(<BacklogPage projectId="p-1" />, { wrapper: makeWrapper() })
    await waitFor(() => screen.getByRole('button', { name: /name/i }))
    await userEvent.click(screen.getByRole('button', { name: /name/i }))
    await waitFor(() =>
      expect(mockApi.list).toHaveBeenCalledWith('p-1', 'name')
    )
  })

  it('shows summary chips with feature/PBI/bug counts and total effort', async () => {
    mockApi.list = vi.fn().mockResolvedValue([fakeFeature])
    mockPbiApi.list = vi.fn().mockResolvedValue([fakePBI, { ...fakePBI, system_id: 'pbi-2', item_type: 'bug' as const }])
    render(<BacklogPage projectId="p-1" />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getByText('1 feature')).toBeInTheDocument())
    expect(screen.getByText('1 PBI')).toBeInTheDocument()
    expect(screen.getByText('1 bug')).toBeInTheDocument()
    expect(screen.getByText('5 pts total')).toBeInTheDocument()
  })

  it('sums effort across multiple features in the summary', async () => {
    const feature2 = { ...fakeFeature, system_id: 'f-2', effort: 10 }
    mockApi.list = vi.fn().mockResolvedValue([fakeFeature, feature2])
    render(<BacklogPage projectId="p-1" />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getByText('2 features')).toBeInTheDocument())
    expect(screen.getByText('15 pts total')).toBeInTheDocument()
  })

  // PBI.location stays "backlog" for every story in the project, even one placed in
  // a sprint, so the chips have to go by the feature holding the story instead —
  // otherwise they count work this page does not list.
  it('does not count a story whose feature is on a board', async () => {
    const boardFeature = { ...fakeFeature, system_id: 'f-2', id: 102, location: 'pi' as const, pi_id: 'pi-1' }
    mockApi.list = vi.fn().mockResolvedValue([fakeFeature, boardFeature])
    mockPbiApi.list = vi.fn().mockResolvedValue([
      fakePBI,
      { ...fakePBI, system_id: 'pbi-2', parent_feature_system_id: 'f-2' },
    ])
    render(<BacklogPage projectId="p-1" />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getByText('1 PBI')).toBeInTheDocument())
  })

  it('counts a story of a backlog feature even when it has been placed', async () => {
    // Placement lives in group_id, and never touches the story's own location.
    mockApi.list = vi.fn().mockResolvedValue([fakeFeature])
    mockPbiApi.list = vi.fn().mockResolvedValue([
      fakePBI,
      { ...fakePBI, system_id: 'pbi-2', location: 'pi' as const },
    ])
    render(<BacklogPage projectId="p-1" />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getByText('2 PBIs')).toBeInTheDocument())
  })

  it('reports an empty backlog when every feature is on a board', async () => {
    const boardFeature = { ...fakeFeature, location: 'pi' as const, pi_id: 'pi-1' }
    mockApi.list = vi.fn().mockResolvedValue([boardFeature])
    mockPbiApi.list = vi.fn().mockResolvedValue([fakePBI, { ...fakePBI, system_id: 'pbi-2', item_type: 'bug' as const }])
    render(<BacklogPage projectId="p-1" />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getByText('0 features')).toBeInTheDocument())
    expect(screen.getByText('0 PBIs')).toBeInTheDocument()
    expect(screen.getByText('0 bugs')).toBeInTheDocument()
  })

  it('omits total effort from the summary when it is zero', async () => {
    mockApi.list = vi.fn().mockResolvedValue([{ ...fakeFeature, effort: 0 }])
    render(<BacklogPage projectId="p-1" />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getByText('1 feature')).toBeInTheDocument())
    expect(screen.queryByText(/total$/)).not.toBeInTheDocument()
  })

  it('renders the Clear button without an ellipsis', async () => {
    mockApi.list = vi.fn().mockResolvedValue([])
    render(<BacklogPage projectId="p-1" />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Clear' })).toBeInTheDocument())
    expect(screen.queryByRole('button', { name: /clear…/i })).not.toBeInTheDocument()
  })

  it('Import CSV button is disabled when not in edit mode', async () => {
    useAuthStore.setState({ isEditing: false })
    mockApi.list = vi.fn().mockResolvedValue([])
    render(<BacklogPage projectId="p-1" />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getByRole('button', { name: /import csv/i })).toBeDisabled())
  })

  it('Import CSV button is enabled in edit mode', async () => {
    useAuthStore.setState({ isEditing: true })
    mockApi.list = vi.fn().mockResolvedValue([])
    render(<BacklogPage projectId="p-1" />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getByRole('button', { name: /import csv/i })).not.toBeDisabled())
  })

  it('clicking Newest sort button calls API with default sort', async () => {
    mockApi.list = vi.fn().mockResolvedValue([])
    render(<BacklogPage projectId="p-1" />, { wrapper: makeWrapper() })
    await waitFor(() => screen.getByRole('button', { name: /newest/i }))
    await userEvent.click(screen.getByRole('button', { name: /newest/i }))
    await waitFor(() => expect(mockApi.list).toHaveBeenCalledWith('p-1', 'created_at'))
  })

  it('file input change triggers handleFileChange and opens import modal', async () => {
    useAuthStore.setState({ isEditing: true })
    mockApi.list = vi.fn().mockResolvedValue([])
    render(<BacklogPage projectId="p-1" />, { wrapper: makeWrapper() })
    await waitFor(() => screen.getByRole('button', { name: /import csv/i }))
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
    const file = new File(['content'], 'test.csv', { type: 'text/csv' })
    Object.defineProperty(fileInput, 'files', { value: [file], configurable: true })
    fireEvent.change(fileInput)
    expect(await screen.findByTestId('mock-import-close')).toBeInTheDocument()
  })

  it('closing import modal calls handleImportClose', async () => {
    useAuthStore.setState({ isEditing: true })
    mockApi.list = vi.fn().mockResolvedValue([])
    render(<BacklogPage projectId="p-1" />, { wrapper: makeWrapper() })
    await waitFor(() => screen.getByRole('button', { name: /import csv/i }))
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
    Object.defineProperty(fileInput, 'files', {
      value: [new File(['content'], 'test.csv', { type: 'text/csv' })],
      configurable: true,
    })
    fireEvent.change(fileInput)
    await screen.findByTestId('mock-import-close')
    await userEvent.click(screen.getByTestId('mock-import-close'))
    await waitFor(() => expect(screen.queryByTestId('mock-import-close')).not.toBeInTheDocument())
  })

  it('clicking + Feature in edit mode opens create feature modal', async () => {
    useAuthStore.setState({ isEditing: true })
    mockApi.list = vi.fn().mockResolvedValue([])
    render(<BacklogPage projectId="p-1" />, { wrapper: makeWrapper() })
    await waitFor(() => screen.getByRole('button', { name: /\+ feature/i }))
    await userEvent.click(screen.getByRole('button', { name: /\+ feature/i }))
    expect(await screen.findByText('New Feature')).toBeInTheDocument()
  })
})
