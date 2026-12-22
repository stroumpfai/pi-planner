import { vi } from 'vitest'
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { DndContext } from '@dnd-kit/core'
import { BacklogPanel } from '../BacklogPanel'
import { BoardEditScope } from '@/hooks/useCanEditBoard'
import { BoardFilterProvider } from '@/hooks/useBoardFilterMatch'
import { EMPTY_FILTER, type RowMatch } from '@/utils/boardFilter'
import { useAuthStore } from '@/stores/authStore'
import { useSettingsStore } from '@/stores/settingsStore'
import * as featuresService from '@/services/features'
import { OPEN_PRESS_MAX_MS } from '@/hooks/usePressToOpen'
import { NO_TEAM_STRIP, teamColor } from '@/utils/teamColors'
import type { Feature, PBI, ProjectTeam } from '@/types'

// Nothing here is about the project record: an unset one reads as 'pts', which
// is what these specs assert on. Mocked so rendering never reaches the network.
vi.mock('@/hooks/useProjects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/useProjects')>()),
  useProject: () => ({ data: undefined }),
  useEffortUnit: () => 'pts',
}))

vi.mock('@/services/features')

// The teams serving the project. None by default: the owner field draws nothing
// (ADR 0027) and every card carries the dashed no-team strip.
const teams = vi.hoisted(() => ({ list: [] as ProjectTeam[] }))
vi.mock('@/hooks/useProjectTeams', () => ({ useProjectTeams: () => ({ data: teams.list }) }))

// The project's stories, split by feature for each card's PBI list.
const pbisList = vi.fn()
vi.mock('@/services/pbis', () => ({ pbisApi: { list: (...args: unknown[]) => pbisList(...args) } }))

// An empty State List: the feature and story forms render their "(none)" State.
vi.mock('@/services/states', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/states')>()
  return { ...actual, statesApi: { ...actual.statesApi, list: vi.fn().mockResolvedValue([]) } }
})

const makeWrapper = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={qc}>
      <DndContext>{children}</DndContext>
    </QueryClientProvider>
  )
}

const makeFeature = (overrides: Partial<Feature> = {}): Feature => ({
  system_id: 'f-1',
  project_id: 'p-1',
  id: 101,
  title: 'Auth',
  description: null,
  effort: 5,
  location: 'backlog',
  pi_id: null,
  swimlane_id: null,
  continued_from_feature_id: null,
  created_at: '2026-01-01T00:00:00Z',
  modified_at: '2026-01-01T00:00:00Z',
  ...overrides,
})

const makeStory = (overrides: Partial<PBI> = {}): PBI => ({
  system_id: 's-1', id: null, title: 'Login', item_type: 'story', effort: 3, group_id: null,
  parent_feature_system_id: 'f-1', project_id: 'p-1',
  ...overrides,
} as PBI)

beforeEach(() => {
  vi.clearAllMocks()
  teams.list = []
  pbisList.mockResolvedValue([])
  useAuthStore.setState({ user: null, isEditing: false })
})

describe('BacklogPanel', () => {
  it('shows count of backlog features', async () => {
    vi.mocked(featuresService.featuresApi).list = vi.fn().mockResolvedValue([makeFeature()])
    render(<BacklogPanel projectId="p-1" />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getByText('1')).toBeInTheDocument())
  })

  it('renders feature title', async () => {
    vi.mocked(featuresService.featuresApi).list = vi.fn().mockResolvedValue([makeFeature()])
    render(<BacklogPanel projectId="p-1" />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getByText('Auth')).toBeInTheDocument())
  })

  it("renders effort as the board card's purple pill", async () => {
    vi.mocked(featuresService.featuresApi).list = vi.fn().mockResolvedValue([makeFeature()])
    render(<BacklogPanel projectId="p-1" />, { wrapper: makeWrapper() })
    const pill = await screen.findByText('5pts')
    expect(pill).toHaveClass('bg-purple-100', 'rounded-full')
  })

  it('shows [id] prefix when feature has user id', async () => {
    vi.mocked(featuresService.featuresApi).list = vi.fn().mockResolvedValue([makeFeature({ id: 42 })])
    render(<BacklogPanel projectId="p-1" />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getByText(/\[42\]/)).toBeInTheDocument())
  })

  it('shows Empty when no backlog features', async () => {
    vi.mocked(featuresService.featuresApi).list = vi.fn().mockResolvedValue([])
    render(<BacklogPanel projectId="p-1" />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getByText('Empty')).toBeInTheDocument())
  })

  it('filters out non-backlog features', async () => {
    vi.mocked(featuresService.featuresApi).list = vi.fn().mockResolvedValue([
      makeFeature({ location: 'pi', swimlane_id: 'sw-1' }),
    ])
    render(<BacklogPanel projectId="p-1" />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getByText('0')).toBeInTheDocument())
    expect(screen.queryByText('Auth')).not.toBeInTheDocument()
  })

  it('shows total effort in header', async () => {
    vi.mocked(featuresService.featuresApi).list = vi.fn().mockResolvedValue([makeFeature()])
    render(<BacklogPanel projectId="p-1" />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getByText('5 pts')).toBeInTheDocument())
  })

  it('sums effort across multiple features', async () => {
    vi.mocked(featuresService.featuresApi).list = vi.fn().mockResolvedValue([
      makeFeature({ effort: 5 }),
      makeFeature({ system_id: 'f-2', effort: 10 }),
    ])
    render(<BacklogPanel projectId="p-1" />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getByText('15 pts')).toBeInTheDocument())
  })

  it('omits effort badge when total effort is zero', async () => {
    vi.mocked(featuresService.featuresApi).list = vi.fn().mockResolvedValue([makeFeature({ effort: 0 })])
    render(<BacklogPanel projectId="p-1" />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getByText('1')).toBeInTheDocument())
    // Header should not show the total-effort span (which uses a space before the unit)
    expect(screen.queryByText(/^0 pts$/)).not.toBeInTheDocument()
  })
})

describe('BacklogPanel width', () => {
  beforeEach(() => useSettingsStore.setState({ backlogColumnWidth: 288 }))

  it('is as wide as the stored backlog width', () => {
    render(<BacklogPanel projectId="p-1" />, { wrapper: makeWrapper() })
    expect(screen.getByTestId('backlog-panel')).toHaveStyle({ width: '288px' })
  })

  it('resizes from its right edge and resets on a double-click', () => {
    render(<BacklogPanel projectId="p-1" />, { wrapper: makeWrapper() })
    const handle = screen.getByRole('button', { name: 'Resize backlog column' })

    fireEvent.mouseDown(handle, { clientX: 300 })
    fireEvent.mouseMove(document, { clientX: 400 })
    fireEvent.mouseUp(document)
    expect(useSettingsStore.getState().backlogColumnWidth).toBe(388)
    expect(screen.getByTestId('backlog-panel')).toHaveStyle({ width: '388px' })

    fireEvent.doubleClick(handle)
    expect(useSettingsStore.getState().backlogColumnWidth).toBe(288)
  })
})

describe('BacklogPanel search', () => {
  const mockList = (features: Feature[]) => {
    vi.mocked(featuresService.featuresApi).list = vi.fn().mockResolvedValue(features)
  }

  const twoFeatures = () => [
    makeFeature({ system_id: 'f-1', id: 101, title: 'Auth' }),
    makeFeature({ system_id: 'f-2', id: 202, title: 'Billing' }),
  ]

  /** Renders and waits for the features query to settle, so typing never races the fetch. */
  const renderPanel = async (firstTitle = 'Auth') => {
    render(<BacklogPanel projectId="p-1" />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getByText(firstTitle)).toBeInTheDocument())
  }

  const openSearch = async () => {
    await userEvent.click(screen.getByRole('button', { name: 'Search backlog' }))
    return screen.getByRole('searchbox', { name: /search backlog by id or title/i })
  }

  it('renders the search toggle without an input', async () => {
    mockList(twoFeatures())
    await renderPanel()
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument()
  })

  it('reveals and focuses the input when the magnifier is clicked', async () => {
    mockList(twoFeatures())
    await renderPanel()
    const input = await openSearch()
    expect(input).toHaveFocus()
  })

  it('filters the list by a title substring', async () => {
    mockList(twoFeatures())
    await renderPanel()
    await userEvent.type(await openSearch(), 'bill')
    expect(screen.getByText('Billing')).toBeInTheDocument()
    expect(screen.queryByText('Auth')).not.toBeInTheDocument()
  })

  it('filters the list by user id', async () => {
    mockList(twoFeatures())
    await renderPanel()
    await userEvent.type(await openSearch(), '202')
    expect(screen.getByText('Billing')).toBeInTheDocument()
    expect(screen.queryByText('Auth')).not.toBeInTheDocument()
  })

  it('matches case-insensitively', async () => {
    mockList(twoFeatures())
    await renderPanel()
    await userEvent.type(await openSearch(), 'AUTH')
    expect(screen.getByText('Auth')).toBeInTheDocument()
    expect(screen.queryByText('Billing')).not.toBeInTheDocument()
  })

  it('shows matched/total in the count badge while filtering', async () => {
    mockList(twoFeatures())
    await renderPanel()
    await userEvent.type(await openSearch(), 'auth')
    expect(screen.getByText('1/2')).toBeInTheDocument()
  })

  it('shows No matches when nothing matches', async () => {
    mockList(twoFeatures())
    await renderPanel()
    await userEvent.type(await openSearch(), 'zzz')
    expect(screen.getByText('No matches')).toBeInTheDocument()
    expect(screen.queryByText('Empty')).not.toBeInTheDocument()
    expect(screen.getByText('0/2')).toBeInTheDocument()
  })

  it('closes and clears the filter on Escape', async () => {
    mockList(twoFeatures())
    await renderPanel()
    const input = await openSearch()
    await userEvent.type(input, 'auth')
    await userEvent.type(input, '{Escape}')
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument()
    expect(screen.getByText('Auth')).toBeInTheDocument()
    expect(screen.getByText('Billing')).toBeInTheDocument()
  })

  it('closes and clears the filter when the magnifier is clicked again', async () => {
    mockList(twoFeatures())
    await renderPanel()
    await userEvent.type(await openSearch(), 'auth')
    await userEvent.click(screen.getByRole('button', { name: 'Close backlog search' }))
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument()
    expect(screen.getByText('Auth')).toBeInTheDocument()
    expect(screen.getByText('Billing')).toBeInTheDocument()
    expect(screen.getByText('2')).toBeInTheDocument()
  })

  it('never surfaces features that are already in a PI', async () => {
    mockList([
      makeFeature({ system_id: 'f-1', id: 101, title: 'Auth' }),
      makeFeature({ system_id: 'f-3', id: 303, title: 'Auth reporting', location: 'pi', swimlane_id: 'sw-1' }),
    ])
    await renderPanel()
    await userEvent.type(await openSearch(), 'auth')
    expect(screen.getByText('Auth')).toBeInTheDocument()
    expect(screen.queryByText('Auth reporting')).not.toBeInTheDocument()
    expect(screen.getByText('1/1')).toBeInTheDocument()
  })
})

describe('BacklogPanel dragging', () => {
  const item = () => screen.getByText('Auth').closest('[aria-roledescription="draggable"]')

  beforeEach(() => {
    vi.mocked(featuresService.featuresApi).list = vi.fn().mockResolvedValue([makeFeature({ title: 'Auth' })])
  })

  it('drags a backlog feature in edit mode', async () => {
    useAuthStore.setState({ isEditing: true })
    render(<BacklogPanel projectId="p-1" />, { wrapper: makeWrapper() })
    await screen.findByText('Auth')
    expect(item()).toHaveAttribute('aria-disabled', 'false')
  })

  it('does not drag for a reader', async () => {
    useAuthStore.setState({ isEditing: false })
    render(<BacklogPanel projectId="p-1" />, { wrapper: makeWrapper() })
    await screen.findByText('Auth')
    expect(item()).toHaveAttribute('aria-disabled', 'true')
  })

  it('does not drag onto a closed PI', async () => {
    useAuthStore.setState({ isEditing: true })
    render(<BoardEditScope piClosed><BacklogPanel projectId="p-1" /></BoardEditScope>, { wrapper: makeWrapper() })
    await screen.findByText('Auth')
    expect(item()).toHaveAttribute('aria-disabled', 'true')
  })
})

describe('BacklogPanel feature card opens on a press', () => {
  const face = () => screen.getByRole('button', { name: 'Auth — open' })

  beforeEach(() => {
    vi.mocked(featuresService.featuresApi).list = vi.fn().mockResolvedValue([makeFeature({ title: 'Auth' })])
  })

  it('opens an editable feature form in edit mode', async () => {
    useAuthStore.setState({ isEditing: true })
    render(<BacklogPanel projectId="p-1" />, { wrapper: makeWrapper() })
    await screen.findByText('Auth')
    fireEvent.pointerDown(face())
    fireEvent.click(face())
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByLabelText(/title/i)).toHaveValue('Auth')
    expect(within(dialog).getByLabelText(/title/i)).toBeEnabled()
  })

  it('opens a read-only feature form for a reader', async () => {
    render(<BacklogPanel projectId="p-1" />, { wrapper: makeWrapper() })
    await screen.findByText('Auth')
    fireEvent.click(face())
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByLabelText(/title/i)).toBeDisabled()
  })

  it('opens on Enter', async () => {
    render(<BacklogPanel projectId="p-1" />, { wrapper: makeWrapper() })
    await screen.findByText('Auth')
    fireEvent.keyDown(face(), { key: 'Enter' })
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
  })

  it('does not open after a long hold (a drag the user abandoned)', async () => {
    useAuthStore.setState({ isEditing: true })
    render(<BacklogPanel projectId="p-1" />, { wrapper: makeWrapper() })
    await screen.findByText('Auth')
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000)
    fireEvent.pointerDown(face())
    now.mockReturnValue(1_000 + OPEN_PRESS_MAX_MS + 1)
    fireEvent.click(face())
    now.mockRestore()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})

describe('BacklogPanel feature card stories', () => {
  beforeEach(() => {
    vi.mocked(featuresService.featuresApi).list = vi.fn().mockResolvedValue([
      makeFeature({ title: 'Auth' }),
      makeFeature({ system_id: 'f-2', id: 102, title: 'Billing' }),
    ])
  })

  it("counts each feature's PBIs and bugs, from one request for the project", async () => {
    pbisList.mockResolvedValue([
      makeStory({ system_id: 's-1', title: 'Login' }),
      makeStory({ system_id: 's-2', title: 'Logout' }),
      makeStory({ system_id: 's-3', title: 'Crash', item_type: 'bug' }),
    ])
    render(<BacklogPanel projectId="p-1" />, { wrapper: makeWrapper() })
    expect(await screen.findByRole('button', { name: /2 PBIs · 1 bug/ })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByText('No PBIs')).toBeInTheDocument()
    expect(pbisList).toHaveBeenCalledTimes(1)
    expect(pbisList).toHaveBeenCalledWith('p-1', undefined)
  })

  it('lists the stories once expanded, and hides them again', async () => {
    pbisList.mockResolvedValue([makeStory({ title: 'Login' }), makeStory({ system_id: 's-3', title: 'Crash', item_type: 'bug' })])
    render(<BacklogPanel projectId="p-1" />, { wrapper: makeWrapper() })
    const toggle = await screen.findByRole('button', { name: /1 PBI · 1 bug/ })
    expect(screen.queryByText('Login')).not.toBeInTheDocument()
    await userEvent.click(toggle)
    expect(screen.getByRole('button', { name: 'Login — open' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Crash — open' })).toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    await userEvent.click(toggle)
    expect(screen.queryByText('Login')).not.toBeInTheDocument()
  })

  it('opens a story read-only for a reader, without opening the feature', async () => {
    pbisList.mockResolvedValue([makeStory({ title: 'Login' })])
    render(<BacklogPanel projectId="p-1" />, { wrapper: makeWrapper() })
    await userEvent.click(await screen.findByRole('button', { name: /1 PBI/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Login — open' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByLabelText(/title/i)).toHaveValue('Login')
    expect(within(dialog).getByLabelText(/title/i)).toBeDisabled()
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
  })

  it('does not drag the stories: the feature is in no PI', async () => {
    useAuthStore.setState({ isEditing: true })
    pbisList.mockResolvedValue([makeStory({ title: 'Login' })])
    render(<BacklogPanel projectId="p-1" />, { wrapper: makeWrapper() })
    await userEvent.click(await screen.findByRole('button', { name: /1 PBI/ }))
    expect(screen.getByRole('button', { name: 'Login — open' })).not.toHaveAttribute('aria-roledescription')
  })
})

const BOREALIS: ProjectTeam = { team_id: 't-b', name: 'Borealis', color: 'teal', available_source: 'manual' }
const CASSINI: ProjectTeam = { team_id: 't-c', name: 'Cassini', color: 'orange', available_source: 'manual', is_default: true }

describe('BacklogPanel feature card owner strip', () => {
  const face = () => screen.findByRole('button', { name: 'Auth — open' })

  it("shows the feature's team, and its stories their own", async () => {
    teams.list = [BOREALIS, CASSINI]
    vi.mocked(featuresService.featuresApi).list = vi.fn().mockResolvedValue([makeFeature({ team_id: 't-b' })])
    pbisList.mockResolvedValue([
      makeStory({ system_id: 's-1', title: 'Login' }),
      makeStory({ system_id: 's-2', title: 'Logout', team_id: 't-c' }),
    ])
    render(<BacklogPanel projectId="p-1" />, { wrapper: makeWrapper() })
    const card = (await face()).parentElement!
    expect(card).toHaveClass(...teamColor('teal').strip.split(' '))
    expect(card).toHaveAttribute('title', 'Team: Borealis')
    expect(await face()).toHaveAccessibleDescription(/Team: Borealis$/)

    await userEvent.click(await screen.findByRole('button', { name: /2 PBIs/ }))
    expect(screen.getByRole('button', { name: 'Login — open' }).parentElement).toHaveClass(...teamColor('teal').strip.split(' '))
    expect(screen.getByRole('button', { name: 'Logout — open' }).parentElement).toHaveClass(...teamColor('orange').strip.split(' '))
  })

  it('carries the dashed strip on a project no team serves', async () => {
    vi.mocked(featuresService.featuresApi).list = vi.fn().mockResolvedValue([makeFeature()])
    render(<BacklogPanel projectId="p-1" />, { wrapper: makeWrapper() })
    const card = (await face()).parentElement!
    expect(card).toHaveClass(...NO_TEAM_STRIP.split(' '))
    expect(card).toHaveAttribute('title', 'No team')
  })
})

describe('BacklogPanel under the board filter', () => {
  const HALF = '[&>:not([data-stories])]:opacity-60'
  const card = async (title: string) => (await screen.findByRole('button', { name: `${title} — open` })).parentElement!

  function renderFiltered(matches: Record<string, RowMatch> | null) {
    const value = {
      projectId: 'p-1', piId: 'pi-1', filter: EMPTY_FILTER, teams: [], count: null,
      matches: matches && new Map(Object.entries(matches)),
    }
    return render(
      <BoardFilterProvider value={value}><BacklogPanel projectId="p-1" /></BoardFilterProvider>,
      { wrapper: makeWrapper() },
    )
  }

  beforeEach(() => {
    vi.mocked(featuresService.featuresApi).list = vi.fn().mockResolvedValue([
      makeFeature({ title: 'Auth' }),
      makeFeature({ system_id: 'f-2', id: 102, title: 'Billing' }),
      makeFeature({ system_id: 'f-3', id: 103, title: 'Search' }),
    ])
    pbisList.mockResolvedValue([
      makeStory({ system_id: 's-1', title: 'Login', parent_feature_system_id: 'f-3' }),
      makeStory({ system_id: 's-2', title: 'Logout', parent_feature_system_id: 'f-3' }),
    ])
  })

  it('dims nothing while nothing is filtered', async () => {
    renderFiltered(null)
    expect((await card('Auth')).parentElement).not.toHaveClass('opacity-30')
    expect(await card('Billing')).not.toHaveClass(HALF)
  })

  it('dims the features the filter does not light, hides none, and half-dims one lit through its stories', async () => {
    renderFiltered({
      'f-1': { lit: true, featureMatches: true, storyIds: new Set() },
      'f-2': { lit: false, featureMatches: false, storyIds: new Set() },
      'f-3': { lit: true, featureMatches: false, storyIds: new Set(['s-1']) },
    })
    const [auth, billing, search] = [await card('Auth'), await card('Billing'), await card('Search')]
    expect(auth.parentElement).not.toHaveClass('opacity-30')
    expect(auth).not.toHaveClass(HALF)
    // Dimmed whole, at the wrapper; the card adds nothing.
    expect(billing.parentElement).toHaveClass('opacity-30')
    expect(billing).not.toHaveClass(HALF)
    expect(search.parentElement).not.toHaveClass('opacity-30')
    expect(search).toHaveClass(HALF)
    // The header still counts every feature: the filter changes what is lit, not the figures.
    expect(within(screen.getByTestId('backlog-panel')).getByText('3')).toBeInTheDocument()

    await userEvent.click(await screen.findByRole('button', { name: /2 PBIs/ }))
    expect(screen.getByRole('button', { name: 'Login — open' }).parentElement).not.toHaveClass('opacity-30')
    expect(screen.getByRole('button', { name: 'Logout — open' }).parentElement).toHaveClass('opacity-30')
  })

  it('still opens a dimmed feature', async () => {
    renderFiltered({ 'f-2': { lit: false, featureMatches: false, storyIds: new Set() } })
    expect((await card('Billing')).parentElement).toHaveClass('opacity-30')
    await userEvent.click(screen.getByRole('button', { name: 'Billing — open' }))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
  })
})
