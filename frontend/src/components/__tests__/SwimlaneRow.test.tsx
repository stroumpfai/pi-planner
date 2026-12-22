import { vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { withRouter } from '@/test/router'
import { SwimlaneRow } from '../SwimlaneRow'
import { BoardEditScope } from '@/hooks/useCanEditBoard'
import { useAuthStore } from '@/stores/authStore'
import { useSwimlaneCollapseStore } from '@/stores/swimlaneCollapseStore'
import { useBoardFindStore } from '@/stores/boardFindStore'
import { BoardFilterProvider } from '@/hooks/useBoardFilterMatch'
import { EMPTY_FILTER, type RowMatch } from '@/utils/boardFilter'
import * as swimlineService from '@/services/swimlines'
import * as featureService from '@/services/features'
import type { Feature, Sprint, Swimline } from '@/types'

// Nothing here is about the project record: an unset one reads as 'pts', which
// is what these specs assert on. Mocked so rendering never reaches the network.
// No team serves the project: every card carries the no-team strip.
vi.mock('@/hooks/useProjectTeams', () => ({ useProjectTeams: () => ({ data: [] }) }))
vi.mock('@/hooks/useProjects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/useProjects')>()),
  useProject: () => ({ data: undefined }),
  useEffortUnit: () => 'pts',
}))

// A swimlane with no groups yet.
vi.mock('@/services/groups', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/groups')>()
  return { ...actual, groupsApi: { ...actual.groupsApi, list: vi.fn().mockResolvedValue([]) } }
})

// No PIs: nothing to move a feature into.
vi.mock('@/services/pis', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/pis')>()
  return { ...actual, pisApi: { ...actual.pisApi, list: vi.fn().mockResolvedValue([]) } }
})

vi.mock('@/services/swimlines')
vi.mock('@/services/features')
vi.mock('@/services/pbis', () => ({ pbisApi: { list: vi.fn().mockResolvedValue([]) } }))

const makeWrapper = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={qc}>{withRouter(children, '/projects/p-1/pis/pi-1')}</QueryClientProvider>
  )
}

const makeSwimlane = (): Swimline => ({
  system_id: 'sw-1',
  pi_id: 'pi-1',
  name: 'Team Alpha',
  order_index: 1,
  effort: 0,
  available: 0,
  created_at: '2026-01-01T00:00:00Z',
  modified_at: '2026-01-01T00:00:00Z',
})

const makeSprint = (index: number): Sprint => ({
  system_id: `s-${index}`,
  pi_id: 'pi-1',
  sprint_index: index,
  available: 10,
  effort: 0,
  start_date: null,
  end_date: null,
  created_at: '2026-01-01T00:00:00Z',
  modified_at: '2026-01-01T00:00:00Z',
})

const makeFeature = (overrides: Partial<Feature> = {}): Feature => ({
  system_id: 'f-1',
  project_id: 'p-1',
  id: null,
  title: 'Auth Feature',
  description: null,
  effort: undefined,
  continued_from_feature_id: null,
  location: 'pi',
  pi_id: 'pi-1',
  swimlane_id: 'sw-1',
  created_at: '2026-01-01T00:00:00Z',
  modified_at: '2026-01-01T00:00:00Z',
  ...overrides,
})

beforeEach(() => {
  vi.clearAllMocks()
  useAuthStore.setState({ user: null, isEditing: false })
  useSwimlaneCollapseStore.setState({ collapsed: {} })
  useBoardFindStore.setState({ query: '', activeId: null })
  localStorage.clear()
  vi.mocked(swimlineService.swimlinesApi).delete = vi.fn().mockResolvedValue({})
  vi.mocked(swimlineService.swimlinesApi).update = vi.fn().mockResolvedValue(makeSwimlane())
  vi.mocked(featureService.featuresApi).list = vi.fn().mockResolvedValue([])
})

describe('SwimlaneRow', () => {
  it('renders swimlane name', () => {
    render(
      <SwimlaneRow
        swimline={makeSwimlane()}
        sprints={[makeSprint(0), makeSprint(1)]}
        features={[]}
        projectId="p-1"
        piId="pi-1"
      />,
      { wrapper: makeWrapper() }
    )
    expect(screen.getByText('Team Alpha')).toBeInTheDocument()
  })

  it('collapses on toggle click', async () => {
    render(
      <SwimlaneRow
        swimline={makeSwimlane()}
        sprints={[makeSprint(0)]}
        features={[]}
        projectId="p-1"
        piId="pi-1"
      />,
      { wrapper: makeWrapper() }
    )
    expect(screen.getByText('Drop features here')).toBeInTheDocument()
    await userEvent.click(screen.getByLabelText('Collapse swimlane'))
    expect(screen.queryByText('Drop features here')).not.toBeInTheDocument()
  })

  it('turns one grey triangle a quarter for open and closed, never the "▶" emoji', async () => {
    render(
      <SwimlaneRow swimline={makeSwimlane()} sprints={[makeSprint(0)]} features={[]} projectId="p-1" piId="pi-1" />,
      { wrapper: makeWrapper() }
    )
    const open = screen.getByLabelText('Collapse swimlane')
    expect(open).toHaveAttribute('aria-expanded', 'true')
    expect(open.querySelector('svg')).toHaveClass('rotate-90')
    expect(open).toHaveTextContent('')

    await userEvent.click(open)
    const closed = screen.getByLabelText('Expand swimlane')
    expect(closed).toHaveAttribute('aria-expanded', 'false')
    expect(closed.querySelector('svg')).not.toHaveClass('rotate-90')
    expect(closed).toHaveClass('text-gray-500')
  })

  it('shows feature count chip', () => {
    const feature = makeFeature()
    render(
      <SwimlaneRow
        swimline={makeSwimlane()}
        sprints={[]}
        features={[feature]}
        projectId="p-1"
        piId="pi-1"
      />,
      { wrapper: makeWrapper() }
    )
    expect(screen.getByText('1')).toBeInTheDocument()
  })

  it('hides delete button when not in edit mode', () => {
    useAuthStore.setState({ isEditing: false })
    render(
      <SwimlaneRow
        swimline={makeSwimlane()}
        sprints={[]}
        features={[]}
        projectId="p-1"
        piId="pi-1"
      />,
      { wrapper: makeWrapper() }
    )
    expect(screen.queryByTitle('Delete swimlane')).not.toBeInTheDocument()
  })

  it('shows delete confirmation when delete clicked in edit mode', async () => {
    useAuthStore.setState({ isEditing: true })
    render(
      <SwimlaneRow
        swimline={makeSwimlane()}
        sprints={[]}
        features={[]}
        projectId="p-1"
        piId="pi-1"
      />,
      { wrapper: makeWrapper() }
    )
    await userEvent.click(screen.getByTitle('Delete swimlane'))
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())
  })

  it('hides rename button when not in edit mode', () => {
    useAuthStore.setState({ isEditing: false })
    render(
      <SwimlaneRow swimline={makeSwimlane()} sprints={[]} features={[]} projectId="p-1" piId="pi-1" />,
      { wrapper: makeWrapper() }
    )
    expect(screen.queryByTitle('Rename swimlane')).not.toBeInTheDocument()
  })

  it('shows rename button in edit mode', () => {
    useAuthStore.setState({ isEditing: true })
    render(
      <SwimlaneRow swimline={makeSwimlane()} sprints={[]} features={[]} projectId="p-1" piId="pi-1" />,
      { wrapper: makeWrapper() }
    )
    expect(screen.getByTitle('Rename swimlane')).toBeInTheDocument()
  })

  it('clicking rename button shows input pre-filled with current name', async () => {
    useAuthStore.setState({ isEditing: true })
    render(
      <SwimlaneRow swimline={makeSwimlane()} sprints={[]} features={[]} projectId="p-1" piId="pi-1" />,
      { wrapper: makeWrapper() }
    )
    await userEvent.click(screen.getByTitle('Rename swimlane'))
    const input = screen.getByRole('textbox')
    expect(input).toBeInTheDocument()
    expect(input).toHaveValue('Team Alpha')
  })

  it('typing a new name and pressing Enter calls swimlinesApi.update', async () => {
    useAuthStore.setState({ isEditing: true })
    render(
      <SwimlaneRow swimline={makeSwimlane()} sprints={[]} features={[]} projectId="p-1" piId="pi-1" />,
      { wrapper: makeWrapper() }
    )
    await userEvent.click(screen.getByTitle('Rename swimlane'))
    const input = screen.getByRole('textbox')
    await userEvent.clear(input)
    await userEvent.type(input, 'Team Beta{Enter}')
    expect(swimlineService.swimlinesApi.update).toHaveBeenCalledWith('sw-1', { name: 'Team Beta' })
  })

  it('pressing Escape cancels rename and restores the name display', async () => {
    useAuthStore.setState({ isEditing: true })
    render(
      <SwimlaneRow swimline={makeSwimlane()} sprints={[]} features={[]} projectId="p-1" piId="pi-1" />,
      { wrapper: makeWrapper() }
    )
    await userEvent.click(screen.getByTitle('Rename swimlane'))
    expect(screen.getByRole('textbox')).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(screen.getByText('Team Alpha')).toBeInTheDocument()
  })

  it('shows inline error when API returns a duplicate name conflict', async () => {
    vi.mocked(swimlineService.swimlinesApi).update = vi.fn().mockRejectedValue({
      response: { data: { detail: { message: 'A swimline with this name already exists in this PI' } } },
    })
    useAuthStore.setState({ isEditing: true })
    render(
      <SwimlaneRow swimline={makeSwimlane()} sprints={[]} features={[]} projectId="p-1" piId="pi-1" />,
      { wrapper: makeWrapper() }
    )
    await userEvent.click(screen.getByTitle('Rename swimlane'))
    const input = screen.getByRole('textbox')
    await userEvent.clear(input)
    await userEvent.type(input, 'Team Beta{Enter}')
    await waitFor(() =>
      expect(screen.getByText('A swimline with this name already exists in this PI')).toBeInTheDocument()
    )
    expect(screen.getByRole('textbox')).toBeInTheDocument()
  })
})

describe('SwimlaneRow reorder handle', () => {
  it('is offered in edit mode', () => {
    useAuthStore.setState({ isEditing: true })
    render(<SwimlaneRow swimline={makeSwimlane()} sprints={[]} features={[]} projectId="p-1" piId="pi-1" />, { wrapper: makeWrapper() })
    expect(screen.getByRole('button', { name: 'Drag to reorder swimlane' })).toBeInTheDocument()
  })

  it('is not offered on a closed PI', () => {
    useAuthStore.setState({ isEditing: true })
    render(
      <BoardEditScope piClosed><SwimlaneRow swimline={makeSwimlane()} sprints={[]} features={[]} projectId="p-1" piId="pi-1" /></BoardEditScope>,
      { wrapper: makeWrapper() },
    )
    expect(screen.queryByRole('button', { name: 'Drag to reorder swimlane' })).not.toBeInTheDocument()
  })
})

describe('SwimlaneRow lit count', () => {
  const LIT: RowMatch = { lit: true, featureMatches: true, storyIds: new Set() }
  const UNLIT: RowMatch = { lit: false, featureMatches: false, storyIds: new Set() }
  const features = [
    makeFeature({ system_id: 'f-1', title: 'Login' }),
    makeFeature({ system_id: 'f-2', title: 'Logout' }),
    makeFeature({ system_id: 'f-3', title: 'Payments' }),
    // Another lane's: never counted here.
    makeFeature({ system_id: 'f-9', title: 'Login audit', swimlane_id: 'sw-2' }),
  ]

  /** The lane on a board whose filter gives these answers; null: nothing is filtered. */
  function renderLane(matches: ReadonlyMap<string, RowMatch> | null, collapsed = true) {
    if (collapsed) useSwimlaneCollapseStore.getState().setAll('pi-1', ['sw-1'], true)
    const Wrapper = makeWrapper()
    return render(
      <Wrapper>
        <BoardFilterProvider value={{ projectId: 'p-1', piId: 'pi-1', filter: EMPTY_FILTER, teams: [], matches, count: null }}>
          <SwimlaneRow swimline={makeSwimlane()} sprints={[]} features={features} projectId="p-1" piId="pi-1" />
        </BoardFilterProvider>
      </Wrapper>,
    )
  }
  const find = (query: string) => useBoardFindStore.setState({ query, activeId: null })

  it('says nothing while nothing is found or filtered', () => {
    renderLane(null)
    expect(screen.queryByText(/found|match/)).not.toBeInTheDocument()
  })

  it('says what the find has found in a collapsed lane', () => {
    find('log')
    renderLane(null)
    expect(screen.getByText('2 found')).toHaveAttribute('title', '2 of 3 features match the find')
  })

  it('says how many of a collapsed lane\'s features the filter lights', () => {
    renderLane(new Map([['f-1', LIT], ['f-2', UNLIT], ['f-3', LIT], ['f-9', LIT]]))
    expect(screen.getByText('2 match')).toHaveAttribute('title', '2 of 3 features match the filter')
    expect(screen.queryByText(/found/)).not.toBeInTheDocument()
  })

  it('counts a feature the board has not counted yet as lit, as its row is', () => {
    renderLane(new Map([['f-1', UNLIT], ['f-2', UNLIT]]))
    expect(screen.getByText('1 match')).toBeInTheDocument()
  })

  it('gives one count for find and filter together: the features passing both', () => {
    find('log')
    renderLane(new Map([['f-1', LIT], ['f-2', UNLIT], ['f-3', LIT]]))
    expect(screen.getByText('1 match')).toHaveAttribute('title', '1 of 3 features match the find and the filter')
    expect(screen.queryByText(/found/)).not.toBeInTheDocument()
  })

  it('says nothing when the filter lights none of the lane', () => {
    renderLane(new Map([['f-1', UNLIT], ['f-2', UNLIT], ['f-3', UNLIT]]))
    expect(screen.queryByText(/\d+ (found|match)/)).not.toBeInTheDocument()
  })

  it('says nothing on an open lane: its rows show it themselves', () => {
    find('log')
    renderLane(new Map([['f-1', LIT], ['f-2', UNLIT], ['f-3', LIT]]), false)
    expect(screen.queryByText(/\d+ (found|match)/)).not.toBeInTheDocument()
  })
})
