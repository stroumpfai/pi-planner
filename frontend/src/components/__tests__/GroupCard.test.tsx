import { vi } from 'vitest'
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { DndContext } from '@dnd-kit/core'
import { BoardEditScope } from '@/hooks/useCanEditBoard'
import { RowDimScope } from '@/hooks/useBoardFilterMatch'
import type { RowMatch } from '@/utils/boardFilter'
import { GroupCard } from '../GroupCard'
import { useAuthStore } from '@/stores/authStore'
import * as pbisService from '@/services/pbis'
import * as groupsService from '@/services/groups'
import * as featuresService from '@/services/features'
import * as statesService from '@/services/states'
import { useSettingsStore } from '@/stores/settingsStore'
import { NO_TEAM_STRIP, teamColor } from '@/utils/teamColors'
import type { Feature, Group, PBI, ProjectState, ProjectTeam } from '@/types'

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

vi.mock('@/services/pbis')
vi.mock('@/services/groups')
vi.mock('@/services/features')

const makeWrapper = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={qc}>
      <DndContext>{children}</DndContext>
    </QueryClientProvider>
  )
}

const makeGroup = (overrides: Partial<Group> = {}): Group => ({
  system_id: 'g-1',
  swimline_id: 'sw-1',
  feature_system_id: 'f-1',
  name: 'Auth Group',
  sprint_index: null,
  order_index: null,
  is_implicit: false,
  story_system_id: null,
  created_at: '2026-01-01T00:00:00Z',
  modified_at: '2026-01-01T00:00:00Z',
  ...overrides,
})

const makePBI = (overrides: Partial<PBI> = {}): PBI => ({
  system_id: 'pbi-1',
  project_id: 'p-1',
  id: null,
  parent_feature_system_id: 'f-1',
  title: 'Login flow',
  description: null,
  effort: 3,
  item_type: 'story',
  location: 'pi',
  pi_id: 'pi-1',
  swimlane_id: 'sw-1',
  group_id: 'g-1',
  created_at: '2026-01-01T00:00:00Z',
  modified_at: '2026-01-01T00:00:00Z',
  ...overrides,
})

beforeEach(() => {
  vi.clearAllMocks()
  teams.list = []
  useAuthStore.setState({ user: null, isEditing: false })
  vi.mocked(groupsService.groupsApi).update = vi.fn().mockResolvedValue({})
  vi.mocked(groupsService.groupsApi).delete = vi.fn().mockResolvedValue({})
  vi.mocked(featuresService.featuresApi).list = vi.fn().mockResolvedValue([])
})

describe('GroupCard', () => {
  it('renders group name', async () => {
    vi.mocked(pbisService.pbisApi).list = vi.fn().mockResolvedValue([])
    render(<GroupCard group={makeGroup()} projectId="p-1" />, { wrapper: makeWrapper() })
    expect(screen.getByText('Auth Group')).toBeInTheDocument()
  })

  it('shows effort total from grouped PBIs', async () => {
    vi.mocked(pbisService.pbisApi).list = vi.fn().mockResolvedValue([
      makePBI({ system_id: 'pbi-1', effort: 5 }),
      makePBI({ system_id: 'pbi-2', effort: 3 }),
    ])
    render(<GroupCard group={makeGroup()} projectId="p-1" />, { wrapper: makeWrapper() })
    const badge = await screen.findByText('8pts')
    expect(badge.className).toContain('bg-amber-100')
    expect(badge.className).toContain('text-amber-700')
  })

  it('keeps the gray effort pill and Bug badge on each PBI/Bug once placed in a sprint', async () => {
    vi.mocked(pbisService.pbisApi).list = vi.fn().mockResolvedValue([
      makePBI({ system_id: 'pbi-1', item_type: 'bug', effort: 2, title: 'Crash on save' }),
      makePBI({ system_id: 'pbi-2', item_type: 'story', effort: 5, title: 'Login flow' }),
    ])
    render(<GroupCard group={makeGroup()} projectId="p-1" />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getByText('Crash on save')).toBeInTheDocument())

    expect(screen.getByText('Bug')).toBeInTheDocument()

    const bugEffort = screen.getByText('2pts')
    expect(bugEffort.className).toContain('bg-band')
    expect(bugEffort.className).toContain('text-gray-500')

    const storyEffort = screen.getByText('5pts')
    expect(storyEffort.className).toContain('bg-band')
    expect(storyEffort.className).toContain('text-gray-500')
  })

  it('lists PBI titles', async () => {
    vi.mocked(pbisService.pbisApi).list = vi.fn().mockResolvedValue([makePBI()])
    render(<GroupCard group={makeGroup()} projectId="p-1" />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getByText('Login flow')).toBeInTheDocument())
  })

  it('clamps long PBI titles to two lines with a full-text tooltip', async () => {
    const longTitle = 'A very long product backlog item title that should wrap onto two lines and then be truncated'
    vi.mocked(pbisService.pbisApi).list = vi.fn().mockResolvedValue([makePBI({ title: longTitle })])
    render(<GroupCard group={makeGroup()} projectId="p-1" />, { wrapper: makeWrapper() })
    const title = await screen.findByText(longTitle)
    expect(title.className).toContain('line-clamp-2')
    expect(title).toHaveAttribute('title', longTitle)
  })

  it('has no sprint selector and no footer actions, even in edit mode', async () => {
    vi.mocked(pbisService.pbisApi).list = vi.fn().mockResolvedValue([makePBI()])
    useAuthStore.setState({ isEditing: true })
    render(<GroupCard group={makeGroup({ sprint_index: 1 })} projectId="p-1" />, { wrapper: makeWrapper() })
    await screen.findByText('Login flow')
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /ungroup|unplace/i })).not.toBeInTheDocument()
  })

  it('double-clicking the group name in edit mode renames it on Enter', async () => {
    vi.mocked(pbisService.pbisApi).list = vi.fn().mockResolvedValue([])
    useAuthStore.setState({ isEditing: true })
    render(<GroupCard group={makeGroup()} projectId="p-1" />, { wrapper: makeWrapper() })
    fireEvent.doubleClick(screen.getByText('Auth Group'))
    const input = await screen.findByRole('textbox', { name: 'Group name' })
    await userEvent.clear(input)
    await userEvent.type(input, 'Renamed{Enter}')
    expect(groupsService.groupsApi.update).toHaveBeenCalledWith('g-1', { name: 'Renamed' })
  })

  it('F2 on the focused group header starts renaming', async () => {
    vi.mocked(pbisService.pbisApi).list = vi.fn().mockResolvedValue([])
    useAuthStore.setState({ isEditing: true })
    render(<GroupCard group={makeGroup()} projectId="p-1" />, { wrapper: makeWrapper() })
    fireEvent.keyDown(screen.getByRole('button', { name: 'Group Auth Group' }), { key: 'F2' })
    expect(await screen.findByRole('textbox', { name: 'Group name' })).toHaveValue('Auth Group')
  })

  it('Escape cancels a rename without saving', async () => {
    vi.mocked(pbisService.pbisApi).list = vi.fn().mockResolvedValue([])
    useAuthStore.setState({ isEditing: true })
    render(<GroupCard group={makeGroup()} projectId="p-1" />, { wrapper: makeWrapper() })
    fireEvent.doubleClick(screen.getByText('Auth Group'))
    const input = await screen.findByRole('textbox', { name: 'Group name' })
    await userEvent.type(input, 'x{Escape}')
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(groupsService.groupsApi.update).not.toHaveBeenCalled()
  })

  it('a reader cannot rename by double-click', async () => {
    vi.mocked(pbisService.pbisApi).list = vi.fn().mockResolvedValue([])
    useAuthStore.setState({ isEditing: false })
    render(<GroupCard group={makeGroup()} projectId="p-1" />, { wrapper: makeWrapper() })
    fireEvent.doubleClick(screen.getByText('Auth Group'))
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  })

  it('clicking a story row opens the edit modal prefilled with that PBI', async () => {
    vi.mocked(pbisService.pbisApi).list = vi.fn().mockResolvedValue([
      makePBI({ system_id: 'pbi-1', title: 'First', effort: 1 }),
      makePBI({ system_id: 'pbi-2', title: 'Second', effort: 8 }),
    ])
    useAuthStore.setState({ isEditing: true })
    render(<GroupCard group={makeGroup()} projectId="p-1" />, { wrapper: makeWrapper() })
    await userEvent.click(await screen.findByRole('button', { name: 'Second — open' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByLabelText(/title/i)).toHaveValue('Second')
  })

  it('a reader clicking a row gets the read-only modal', async () => {
    vi.mocked(pbisService.pbisApi).list = vi.fn().mockResolvedValue([makePBI({ title: 'Login flow' })])
    useAuthStore.setState({ isEditing: false })
    render(<GroupCard group={makeGroup()} projectId="p-1" />, { wrapper: makeWrapper() })
    await userEvent.click(await screen.findByRole('button', { name: 'Login flow — open' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByLabelText(/title/i)).toBeDisabled()
    expect(within(dialog).queryByRole('button', { name: /save/i })).not.toBeInTheDocument()
  })

  it('no hover-only Edit / View details icon remains', async () => {
    vi.mocked(pbisService.pbisApi).list = vi.fn().mockResolvedValue([makePBI()])
    render(<GroupCard group={makeGroup()} projectId="p-1" />, { wrapper: makeWrapper() })
    await screen.findByText('Login flow')
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'View details' })).not.toBeInTheDocument()
  })
})

describe('GroupCard — a lone story', () => {
  const implicit = () =>
    makeGroup({ is_implicit: true, story_system_id: 'pbi-1', name: 'Operative Stats - Stunden anzeigen' })

  it('shows the title once, with no group header', async () => {
    vi.mocked(pbisService.pbisApi).list = vi.fn().mockResolvedValue([
      makePBI({ title: 'Operative Stats - Stunden anzeigen', id: 150746, effort: 5 }),
    ])
    render(<GroupCard group={implicit()} projectId="p-1" />, { wrapper: makeWrapper() })
    await screen.findByText('[150746]', { exact: false })
    expect(screen.getAllByText(/Operative Stats - Stunden anzeigen/)).toHaveLength(1)
    expect(screen.queryByRole('button', { name: /^Group / })).not.toBeInTheDocument()
    expect(screen.getByText('5pts')).toBeInTheDocument()
  })

  it('a named group whose only PBI has the same title also reads as a story', async () => {
    vi.mocked(pbisService.pbisApi).list = vi.fn().mockResolvedValue([makePBI({ title: 'Same name' })])
    render(<GroupCard group={makeGroup({ name: 'Same name' })} projectId="p-1" />, { wrapper: makeWrapper() })
    await screen.findByRole('button', { name: 'Same name — open' })
    expect(screen.getAllByText('Same name')).toHaveLength(1)
    expect(screen.queryByRole('button', { name: 'Group Same name' })).not.toBeInTheDocument()
  })

  it('a named group with one differently named PBI keeps its header', async () => {
    vi.mocked(pbisService.pbisApi).list = vi.fn().mockResolvedValue([makePBI({ title: 'Card capture' })])
    render(<GroupCard group={makeGroup({ name: 'Payment Group' })} projectId="p-1" />, { wrapper: makeWrapper() })
    await screen.findByText('Card capture')
    expect(screen.getByRole('button', { name: 'Group Payment Group' })).toBeInTheDocument()
  })

  it('a click on the card opens the PBI modal', async () => {
    vi.mocked(pbisService.pbisApi).list = vi.fn().mockResolvedValue([makePBI({ title: 'Operative Stats - Stunden anzeigen' })])
    useAuthStore.setState({ isEditing: true })
    render(<GroupCard group={implicit()} projectId="p-1" />, { wrapper: makeWrapper() })
    const card = await screen.findByRole('button', { name: 'Operative Stats - Stunden anzeigen — open' })
    fireEvent.pointerDown(card)
    fireEvent.click(card)
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByLabelText(/title/i)).toHaveValue('Operative Stats - Stunden anzeigen')
  })

  it('Enter on the focused card opens the modal', async () => {
    vi.mocked(pbisService.pbisApi).list = vi.fn().mockResolvedValue([makePBI({ title: 'Operative Stats - Stunden anzeigen' })])
    render(<GroupCard group={implicit()} projectId="p-1" />, { wrapper: makeWrapper() })
    const card = await screen.findByRole('button', { name: 'Operative Stats - Stunden anzeigen — open' })
    fireEvent.keyDown(card, { key: 'Enter' })
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
  })

  it('a press held past the open window, then released, does not open', async () => {
    vi.mocked(pbisService.pbisApi).list = vi.fn().mockResolvedValue([makePBI({ title: 'Operative Stats - Stunden anzeigen' })])
    render(<GroupCard group={implicit()} projectId="p-1" />, { wrapper: makeWrapper() })
    const card = await screen.findByRole('button', { name: 'Operative Stats - Stunden anzeigen — open' })
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000)
    fireEvent.pointerDown(card)
    now.mockReturnValue(1_000 + 501)
    fireEvent.click(card)
    now.mockRestore()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})

describe('GroupCard — progress icon', () => {
  const state = (system_id: string, value: string, category: ProjectState['category']): ProjectState =>
    ({ system_id, project_id: 'p-1', item_type: 'story', value, position: 0, category, created_at: '' })

  beforeEach(() => {
    useSettingsStore.setState({ showProgressIcon: true })
    vi.mocked(statesService.statesApi.list).mockResolvedValue([
      state('s-new', 'New', 'not_started'),
      state('s-active', 'Active', 'in_progress'),
      state('s-closed', 'Closed', 'done'),
      state('s-review', 'Review', null),
    ])
  })

  it('shows each row its category, with the State name on hover', async () => {
    vi.mocked(pbisService.pbisApi).list = vi.fn().mockResolvedValue([
      makePBI({ system_id: 'a', title: 'A', state_id: 's-new' }),
      makePBI({ system_id: 'b', title: 'B', state_id: 's-active' }),
      makePBI({ system_id: 'c', title: 'C', state_id: 's-closed' }),
    ])
    render(<GroupCard group={makeGroup()} projectId="p-1" />, { wrapper: makeWrapper() })
    expect(await screen.findByRole('img', { name: 'Not started: New' })).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'In progress: Active' })).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Done: Closed' }).parentElement).toHaveAttribute('title', 'Closed')
  })

  it('shows nothing for a State without a category, or no State', async () => {
    vi.mocked(pbisService.pbisApi).list = vi.fn().mockResolvedValue([
      makePBI({ system_id: 'a', title: 'A', state_id: 's-review' }),
      makePBI({ system_id: 'b', title: 'B', state_id: null }),
    ])
    render(<GroupCard group={makeGroup()} projectId="p-1" />, { wrapper: makeWrapper() })
    await screen.findByText('B')
    await waitFor(() => expect(statesService.statesApi.list).toHaveBeenCalled())
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
  })

  it('greys a done lone story and flattens its card', async () => {
    vi.mocked(pbisService.pbisApi).list = vi.fn().mockResolvedValue([makePBI({ title: 'Shipped', state_id: 's-closed' })])
    const { container } = render(
      <GroupCard group={makeGroup({ is_implicit: true, story_system_id: 'pbi-1', name: 'Shipped' })} projectId="p-1" />,
      { wrapper: makeWrapper() },
    )
    await screen.findByRole('img', { name: 'Done: Closed' })
    expect(screen.getByText('Shipped').className).toContain('text-gray-500')
    expect((container.firstChild as HTMLElement).className).toContain('bg-band')
  })

  it('"Show progress icon" off hides the icons and skips the State List', async () => {
    useSettingsStore.setState({ showProgressIcon: false })
    vi.mocked(pbisService.pbisApi).list = vi.fn().mockResolvedValue([makePBI({ title: 'A', state_id: 's-closed' })])
    render(<GroupCard group={makeGroup()} projectId="p-1" />, { wrapper: makeWrapper() })
    await screen.findByText('A')
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    expect(statesService.statesApi.list).not.toHaveBeenCalled()
  })
})

describe('GroupCard dragging', () => {
  const header = () => screen.getByRole('button', { name: 'Group Auth Group' })

  beforeEach(() => {
    vi.mocked(pbisService.pbisApi).list = vi.fn().mockResolvedValue([])
  })

  it('drags in edit mode', () => {
    useAuthStore.setState({ isEditing: true })
    render(<GroupCard group={makeGroup()} projectId="p-1" />, { wrapper: makeWrapper() })
    expect(header()).toHaveAttribute('aria-disabled', 'false')
  })

  it('does not drag for a reader', () => {
    render(<GroupCard group={makeGroup()} projectId="p-1" />, { wrapper: makeWrapper() })
    expect(header()).toHaveAttribute('aria-disabled', 'true')
  })

  it('does not drag on a closed PI, even in edit mode', () => {
    useAuthStore.setState({ isEditing: true })
    render(<BoardEditScope piClosed><GroupCard group={makeGroup()} projectId="p-1" /></BoardEditScope>, { wrapper: makeWrapper() })
    expect(header()).toHaveAttribute('aria-disabled', 'true')
  })
})

const BOREALIS: ProjectTeam = { team_id: 't-b', name: 'Borealis', color: 'teal', available_source: 'manual' }
const CASSINI: ProjectTeam = { team_id: 't-c', name: 'Cassini', color: 'orange', available_source: 'manual', is_default: true }

describe('GroupCard owner', () => {
  // The feature is Borealis's; the project's default team is Cassini.
  beforeEach(() => {
    teams.list = [BOREALIS, CASSINI]
    vi.mocked(featuresService.featuresApi).list = vi.fn().mockResolvedValue([
      { system_id: 'f-1', title: 'Auth', team_id: 't-b' } as Feature,
    ])
  })

  it("a named group's strip is its feature's team, whoever owns its stories", async () => {
    vi.mocked(pbisService.pbisApi).list = vi.fn().mockResolvedValue([
      makePBI({ system_id: 'a', title: 'Theirs', team_id: 't-c' }),
    ])
    const { container } = render(<GroupCard group={makeGroup()} projectId="p-1" />, { wrapper: makeWrapper() })
    const card = container.firstChild as HTMLElement
    await waitFor(() => expect(card).toHaveClass(...teamColor('teal').strip.split(' ')))
    expect(card).toHaveAttribute('title', 'Team: Borealis')
    expect(screen.getByLabelText('Group Auth Group')).toHaveAccessibleDescription(/Team: Borealis$/)
  })

  it("marks with a dot each story another team owns, and only those", async () => {
    vi.mocked(pbisService.pbisApi).list = vi.fn().mockResolvedValue([
      makePBI({ system_id: 'a', title: 'Ours', team_id: null }),
      makePBI({ system_id: 'b', title: 'Also ours', team_id: 't-b' }),
      makePBI({ system_id: 'c', title: 'Theirs', team_id: 't-c' }),
    ])
    render(<GroupCard group={makeGroup()} projectId="p-1" />, { wrapper: makeWrapper() })
    const dot = await screen.findByRole('img', { name: 'Team: Cassini' })
    expect(screen.getAllByRole('img')).toHaveLength(1)
    expect(dot).toHaveClass(...teamColor('orange').solid.split(' '))
    expect(dot).toHaveAttribute('title', 'Team: Cassini')
    const row = screen.getByRole('button', { name: 'Theirs — open' })
    expect(row).toContainElement(dot)
    expect(row).toHaveAccessibleDescription('Team: Cassini')
    expect(screen.getByRole('button', { name: 'Ours — open' })).toHaveAccessibleDescription('')
  })

  it("a lone story is a story card: its strip is the story's own owner, not its feature's", async () => {
    vi.mocked(pbisService.pbisApi).list = vi.fn().mockResolvedValue([makePBI({ title: 'Theirs', team_id: 't-c' })])
    const { container } = render(
      <GroupCard group={makeGroup({ is_implicit: true, story_system_id: 'pbi-1', name: 'Theirs' })} projectId="p-1" />,
      { wrapper: makeWrapper() },
    )
    const card = container.firstChild as HTMLElement
    expect(await screen.findByRole('button', { name: 'Theirs — open' })).toHaveAccessibleDescription(/Team: Cassini$/)
    await waitFor(() => expect(featuresService.featuresApi.list).toHaveBeenCalled())
    expect(card).toHaveClass(...teamColor('orange').strip.split(' '))
    expect(card).toHaveAttribute('title', 'Team: Cassini')
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
  })

  it("a lone story with no team of its own follows its feature's", async () => {
    vi.mocked(pbisService.pbisApi).list = vi.fn().mockResolvedValue([makePBI({ title: 'Ours' })])
    const { container } = render(
      <GroupCard group={makeGroup({ is_implicit: true, story_system_id: 'pbi-1', name: 'Ours' })} projectId="p-1" />,
      { wrapper: makeWrapper() },
    )
    await screen.findByRole('button', { name: 'Ours — open' })
    await waitFor(() => expect(container.firstChild).toHaveClass(...teamColor('teal').strip.split(' ')))
  })

  it('carries the dashed strip and no dot on a project no team serves', async () => {
    teams.list = []
    vi.mocked(pbisService.pbisApi).list = vi.fn().mockResolvedValue([makePBI({ title: 'A', team_id: 't-c' })])
    const { container } = render(<GroupCard group={makeGroup()} projectId="p-1" />, { wrapper: makeWrapper() })
    await screen.findByText('A')
    expect(container.firstChild).toHaveClass(...NO_TEAM_STRIP.split(' '))
    expect(container.firstChild).toHaveAttribute('title', 'No team')
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
  })

  it('draws the feature-name chip neutral: colour on a card is the team, on the strip', async () => {
    useSettingsStore.setState({ showFeatureNameInCard: true })
    vi.mocked(pbisService.pbisApi).list = vi.fn().mockResolvedValue([])
    render(<GroupCard group={makeGroup()} projectId="p-1" featureTitle="Auth" />, { wrapper: makeWrapper() })
    const chip = screen.getByText('Auth')
    expect(chip).toHaveClass('bg-band', 'text-gray-600')
    expect(chip.className).not.toMatch(/team-|sky|emerald|violet|rose|teal|orange|indigo|pink/)
  })
})

describe('GroupCard under the board filter', () => {
  const lit = (ids: string[]): RowMatch => ({ lit: true, featureMatches: true, storyIds: new Set(ids) })
  const renderIn = (match: RowMatch, group: Group, rowLit = true) =>
    render(<RowDimScope match={match} lit={rowLit}><GroupCard group={group} projectId="p-1" /></RowDimScope>, { wrapper: makeWrapper() })
  const lone = makeGroup({ is_implicit: true, story_system_id: 'pbi-1', name: 'Login flow' })
  const row = (title: string) => screen.getByRole('button', { name: `${title} — open` })

  beforeEach(() => {
    vi.mocked(pbisService.pbisApi).list = vi.fn().mockResolvedValue([
      makePBI({ system_id: 'a', title: 'Alpha' }),
      makePBI({ system_id: 'b', title: 'Beta' }),
    ])
  })

  it('dims a lone story the filter does not light, and it still opens', async () => {
    vi.mocked(pbisService.pbisApi).list = vi.fn().mockResolvedValue([makePBI()])
    const { container } = renderIn(lit(['other']), lone)
    await screen.findByRole('button', { name: 'Login flow — open' })
    expect(container.firstChild).toHaveClass('opacity-30')

    await userEvent.click(row('Login flow'))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
  })

  it('leaves a lone story lit when the filter lights it', async () => {
    vi.mocked(pbisService.pbisApi).list = vi.fn().mockResolvedValue([makePBI()])
    const { container } = renderIn(lit(['pbi-1']), lone)
    await screen.findByRole('button', { name: 'Login flow — open' })
    expect(container.firstChild).not.toHaveClass('opacity-30')
  })

  it('dims each unlit story of a named group on its own, and not the card', async () => {
    const { container } = renderIn(lit(['a']), makeGroup())
    await screen.findByText('Alpha')
    expect(container.firstChild).not.toHaveClass('opacity-30')
    expect(row('Alpha')).not.toHaveClass('opacity-30')
    expect(row('Beta')).toHaveClass('opacity-30')
  })

  it('dims the whole named group when none of its stories is lit — the card, not its rows again', async () => {
    const { container } = renderIn(lit(['elsewhere']), makeGroup())
    await screen.findByText('Alpha')
    expect(container.firstChild).toHaveClass('opacity-30')
    expect(row('Alpha')).not.toHaveClass('opacity-30')
    expect(row('Beta')).not.toHaveClass('opacity-30')
  })

  it('adds nothing inside a row that is dimmed whole', async () => {
    const { container } = renderIn(lit([]), makeGroup(), false)
    await screen.findByText('Alpha')
    expect(container.firstChild).not.toHaveClass('opacity-30')
    expect(row('Beta')).not.toHaveClass('opacity-30')
  })

  it('dims nothing with no filter', async () => {
    const { container } = render(<GroupCard group={makeGroup()} projectId="p-1" />, { wrapper: makeWrapper() })
    await screen.findByText('Alpha')
    expect(container.firstChild).not.toHaveClass('opacity-30')
    expect(row('Alpha')).not.toHaveClass('opacity-30')
  })
})
