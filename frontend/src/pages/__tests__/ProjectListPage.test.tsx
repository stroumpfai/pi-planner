import { vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ProjectListPage } from '../ProjectListPage'
import * as projectsService from '@/services/projects'
import * as teamsService from '@/services/teams'
import { useAuthStore } from '@/stores/authStore'
import { withRouter } from '@/test/router'
import type { Project, Team, User } from '@/types'
import { fmtDate } from '@/utils/dates'
import { toast } from '@/stores/toastStore'


// No team serves these projects, so there is no push status to show.
vi.mock('@/services/teamPush', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/teamPush')>()
  return { ...actual, teamPushApi: { ...actual.teamPushApi, status: vi.fn().mockResolvedValue([]) } }
})

// No snapshots taken.
vi.mock('@/services/snapshots', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/snapshots')>()
  return { ...actual, snapshotsApi: { ...actual.snapshotsApi, list: vi.fn().mockResolvedValue([]) } }
})

vi.mock('@/services/projects')
// Only the client is faked: the error readers (`teamErrorCode`, `blockingProjects`)
// are the code under test wherever a 409 or 412 is asserted.
vi.mock('@/services/teams', async (importOriginal) => {
  const actual = await importOriginal<typeof teamsService>()
  return {
    ...actual,
    teamsApi: { list: vi.fn(), get: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
  }
})
const mockApi = vi.mocked(projectsService.projectsApi)
const mockTeams = vi.mocked(teamsService.teamsApi)

function makeWrapper(path = '/') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={qc}>{withRouter(children, path)}</QueryClientProvider>
  )
}

/** The project's card, found by its name. */
const card = (name: string) => screen.findByRole('article', { name })

/** Open a card's ⋯ menu and return its items' labels. */
async function openActions(projectName: string): Promise<string[]> {
  await userEvent.click(await screen.findByRole('button', { name: `Actions for project ${projectName}` }))
  return (await screen.findAllByRole('menuitem')).map((item) => item.textContent ?? '')
}

const chooseAction = async (projectName: string, label: string) => {
  await openActions(projectName)
  await userEvent.click(screen.getByRole('menuitem', { name: label }))
}

// ── Fixtures ─────────────────────────────────────────────────────────────────

const project = (over: Partial<Project> = {}): Project => ({
  system_id: 'p-1',
  name: 'ISK Portal',
  description: null,
  azure_devops_url: null,
  work_item_path_template: null,
  effort_unit: 'pts',
  created_at: '2026-01-01T00:00:00Z',
  modified_at: '2026-01-01T00:00:00Z',
  ...over,
})

const team = (over: Partial<Team> = {}): Team => ({
  system_id: 't-1',
  name: 'Platform',
  description: null,
  normal_day_hours: 8,
  color: 'indigo',
  forecast_sprints: 5,
  member_count: 6,
  project_ids: ['p-1'],
  project_shares: { 'p-1': 70 },
  created_at: '2026-01-01T00:00:00Z',
  modified_at: '2026-01-01T00:00:00Z',
  ...over,
})

const editor: User = {
  username: 'ed',
  display_name: null,
  role: 'editor',
  created_at: '2026-01-01T00:00:00Z',
  last_login_at: null,
  password_changed_at: null,
}

/** A rejection shaped the way FastAPI wraps our business errors. */
const httpError = (status: number, detail: unknown) => ({ response: { status, data: { detail } } })

// The section only exists once the projects query has resolved, so this awaits.
const teamsSection = () => screen.findByRole('region', { name: 'Teams' })

describe('ProjectListPage — Projects perspective', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useAuthStore.setState({ user: editor, isEditing: false })
    mockTeams.list = vi.fn().mockResolvedValue([])
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('opens on Projects, with the perspective switch and a Projects heading', async () => {
    mockApi.list = vi.fn().mockResolvedValue([project()])
    render(<ProjectListPage />, { wrapper: makeWrapper() })
    expect(await screen.findByRole('heading', { level: 1, name: 'Home' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Projects · 1' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tab', { name: 'Teams · 0' })).toHaveAttribute('aria-selected', 'false')
    expect(screen.getByRole('region', { name: 'Projects' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Teams' })).not.toBeInTheDocument()
  })

  it('switches to Teams in the URL', async () => {
    mockApi.list = vi.fn().mockResolvedValue([project()])
    render(<ProjectListPage />, { wrapper: makeWrapper() })
    await userEvent.click(await screen.findByRole('tab', { name: /^Teams/ }))
    expect(screen.getByTestId('location-search')).toHaveTextContent('?view=teams')
    expect(await screen.findByRole('region', { name: 'Teams' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Projects' })).not.toBeInTheDocument()
  })

  it('lists the projects A–Z, whatever order the API sends', async () => {
    mockApi.list = vi.fn().mockResolvedValue([
      project({ system_id: 'p-3', name: 'Testing Bis' }),
      project({ system_id: 'p-1', name: 'isk' }),
      project({ system_id: 'p-2', name: 'Project 10' }),
      project({ system_id: 'p-4', name: 'Project 2' }),
    ])
    render(<ProjectListPage />, { wrapper: makeWrapper() })
    await card('isk')
    expect(screen.getAllByRole('article').map((a) => within(a).getByRole('heading').textContent))
      .toEqual(['isk', 'Project 2', 'Project 10', 'Testing Bis'])
  })

  it('shows name, description and the project link', async () => {
    mockApi.list = vi.fn().mockResolvedValue([project({ description: 'Heavy traffic controls' })])
    render(<ProjectListPage />, { wrapper: makeWrapper() })
    const c = within(await card('ISK Portal'))
    expect(c.getByText('Heavy traffic controls')).toBeInTheDocument()
    await userEvent.click(c.getByRole('link', { name: 'ISK Portal' }))
    expect(screen.getByTestId('location')).toHaveTextContent('/projects/p-1')
  })

  it('names the current PI with its dates, or says there is none', async () => {
    mockApi.list = vi.fn().mockResolvedValue([
      project({
        current_pi: { system_id: 'pi-9', name: 'PI 9', state: 'draft', start_date: '2026-11-27', end_date: '2027-03-18' },
      }),
      project({ system_id: 'p-2', name: 'Idle', current_pi: null }),
    ])
    render(<ProjectListPage />, { wrapper: makeWrapper() })
    const running = within(await card('ISK Portal'))
    expect(running.getByText('PI 9')).toBeInTheDocument()
    expect(running.getByText(`${fmtDate('2026-11-27')} – ${fmtDate('2027-03-18')}`)).toBeInTheDocument()
    // The PI's state is not shown: the card always shows the current one (review).
    expect(running.queryByText(/draft/i)).not.toBeInTheDocument()
    expect(within(await card('Idle')).getByText('No current PI')).toBeInTheDocument()
  })

  it('pills the serving team with its share, linking to the team, and "No team" otherwise', async () => {
    mockApi.list = vi.fn().mockResolvedValue([project(), project({ system_id: 'p-2', name: 'Data Exchange' })])
    mockTeams.list = vi.fn().mockResolvedValue([team({ color: 'teal' })])
    render(<ProjectListPage />, { wrapper: makeWrapper() })

    // The share belongs beside the name: a team name alone reads as though the
    // whole team were on this project (§6.3).
    const pill = await within(await card('ISK Portal')).findByRole('link', { name: 'Team Platform, 70%' })
    expect(pill).toHaveClass('bg-team-teal-soft')
    expect(within(await card('Data Exchange')).getByText('No team')).toBeInTheDocument()
    await userEvent.click(pill)
    expect(screen.getByTestId('location')).toHaveTextContent('/teams/t-1/members')
  })

  it('pills every team serving a project, A–Z, each with its own share and staleness', async () => {
    const { teamPushApi } = await import('@/services/teamPush')
    vi.mocked(teamPushApi.status).mockResolvedValueOnce([
      { project_id: 'p-1', team_id: 't-1', team_name: 'Platform', available_source: 'factor', stale_sprints: 0, last_pushed_at: null },
      { project_id: 'p-1', team_id: 't-2', team_name: 'Apps', available_source: 'factor', stale_sprints: 2, last_pushed_at: null },
    ] as Awaited<ReturnType<typeof teamPushApi.status>>)
    mockApi.list = vi.fn().mockResolvedValue([project()])
    mockTeams.list = vi.fn().mockResolvedValue([
      team(),
      team({ system_id: 't-2', name: 'Apps', color: 'teal', project_shares: { 'p-1': 40 } }),
    ])
    render(<ProjectListPage />, { wrapper: makeWrapper() })

    const isk = within(await card('ISK Portal'))
    const pills = await isk.findAllByRole('link', { name: /^Team / })
    expect(pills.map((pill) => pill.getAttribute('aria-label'))).toEqual(['Team Apps, 40%', 'Team Platform, 70%'])
    // Only the team that is behind is flagged, and by name.
    const marks = isk.getAllByRole('link', { name: /differs? from team/ })
    expect(marks.map((mark) => mark.getAttribute('aria-label'))).toEqual([
      "2 sprints differ from team Apps, review in the team's Projects tab",
    ])
    expect(marks[0]).toHaveAttribute('href', '/teams/t-2/projects')
    expect(isk.queryByText('No team')).not.toBeInTheDocument()
  })

  it('says "remaining" for the project taking the rest of the team', async () => {
    mockApi.list = vi.fn().mockResolvedValue([project()])
    mockTeams.list = vi.fn().mockResolvedValue([team({ remaining_project_id: 'p-1' })])
    render(<ProjectListPage />, { wrapper: makeWrapper() })
    expect(await within(await card('ISK Portal')).findByRole('link', { name: 'Team Platform, remaining' }))
      .toBeInTheDocument()
  })

  it('flags a project out of sync with its team, and nothing when in sync', async () => {
    const { teamPushApi } = await import('@/services/teamPush')
    vi.mocked(teamPushApi.status).mockResolvedValueOnce([
      { project_id: 'p-1', team_id: 't-1', team_name: 'Platform', available_source: 'factor', stale_sprints: 3, last_pushed_at: '2026-11-01T00:00:00Z' },
      { project_id: 'p-2', team_id: 't-1', available_source: 'factor', stale_sprints: 0, last_pushed_at: '2026-11-01T00:00:00Z' },
    ] as Awaited<ReturnType<typeof teamPushApi.status>>)
    mockApi.list = vi.fn().mockResolvedValue([project(), project({ system_id: 'p-2', name: 'Data Exchange' })])
    mockTeams.list = vi.fn().mockResolvedValue([team({ project_ids: ['p-1', 'p-2'] })])
    render(<ProjectListPage />, { wrapper: makeWrapper() })

    // Compact on the card, so it fits beside the PI and the team pill: the count on
    // screen, the sentence as its name and tooltip. It leads to where it is fixed.
    const badge = await within(await card('ISK Portal')).findByRole('link', { name: /^3 sprints differ from team Platform/ })
    expect(badge).toHaveTextContent('3')
    expect(badge).toHaveAttribute('href', '/teams/t-1/projects')
    const inSync = within(await card('Data Exchange'))
    expect(inSync.queryByRole('link', { name: /differ/ })).not.toBeInTheDocument()
    expect(inSync.queryByText('in sync')).not.toBeInTheDocument()
  })

  it('links to Azure DevOps when the project has a URL', async () => {
    mockApi.list = vi.fn().mockResolvedValue([
      project({ azure_devops_url: 'https://dev.azure.com/org/proj' }),
      project({ system_id: 'p-2', name: 'Data Exchange' }),
    ])
    render(<ProjectListPage />, { wrapper: makeWrapper() })
    const link = within(await card('ISK Portal')).getByRole('link', { name: /azure devops/i })
    expect(link).toHaveAttribute('href', 'https://dev.azure.com/org/proj')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    expect(within(await card('Data Exchange')).queryByRole('link', { name: /azure devops/i })).not.toBeInTheDocument()
  })

  it('shows the empty state when there are no projects', async () => {
    mockApi.list = vi.fn().mockResolvedValue([])
    render(<ProjectListPage />, { wrapper: makeWrapper() })
    expect(await screen.findByText('No projects yet')).toBeInTheDocument()
  })

  it('offers an editor Edit, Snapshots and Export behind each card\'s ⋯, but not Delete…', async () => {
    mockApi.list = vi.fn().mockResolvedValue([project()])
    render(<ProjectListPage />, { wrapper: makeWrapper() })
    expect(await openActions('ISK Portal')).toEqual(['Edit', 'Snapshots', 'Export'])
  })

  it('offers an admin Delete… as well', async () => {
    useAuthStore.setState({ user: { ...editor, role: 'admin' } })
    mockApi.list = vi.fn().mockResolvedValue([project()])
    render(<ProjectListPage />, { wrapper: makeWrapper() })
    expect(await openActions('ISK Portal')).toEqual(['Edit', 'Snapshots', 'Export', 'Delete…'])
  })

  it('opens the edit modal with the effort unit field', async () => {
    mockApi.list = vi.fn().mockResolvedValue([project()])
    render(<ProjectListPage />, { wrapper: makeWrapper() })
    await chooseAction('ISK Portal', 'Edit')
    expect(screen.getByRole('heading', { name: 'Edit Project' })).toBeInTheDocument()
    expect(screen.getByLabelText('Effort unit')).toBeInTheDocument()
  })

  it('opens the snapshots modal', async () => {
    mockApi.list = vi.fn().mockResolvedValue([project()])
    render(<ProjectListPage />, { wrapper: makeWrapper() })
    await chooseAction('ISK Portal', 'Snapshots')
    expect(screen.getByRole('heading', { name: 'Snapshots' })).toBeInTheDocument()
  })

  it('exports the project file, and says so when the export fails', async () => {
    mockApi.list = vi.fn().mockResolvedValue([project()])
    URL.createObjectURL = vi.fn(() => 'blob:fake')
    URL.revokeObjectURL = vi.fn()
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('{}', { headers: { 'Content-Disposition': 'attachment; filename="ISK.json"' } }))
      .mockResolvedValueOnce(new Response('nope', { status: 500 }))
    vi.stubGlobal('fetch', fetchMock)
    const errors = vi.spyOn(toast, 'error')
    render(<ProjectListPage />, { wrapper: makeWrapper() })

    await chooseAction('ISK Portal', 'Export')
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/v1/projects/p-1/export', { credentials: 'include' }))
    expect(errors).not.toHaveBeenCalled()

    await chooseAction('ISK Portal', 'Export')
    await waitFor(() => expect(errors).toHaveBeenCalledWith('Export failed'))
  })

  it('deletes a project after confirmation', async () => {
    useAuthStore.setState({ user: { ...editor, role: 'admin' } })
    mockApi.list = vi.fn().mockResolvedValue([project()])
    mockApi.delete = vi.fn().mockResolvedValue(undefined)
    render(<ProjectListPage />, { wrapper: makeWrapper() })
    await chooseAction('ISK Portal', 'Delete…')
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveTextContent('"ISK Portal" and all its data will be permanently deleted.')
    await userEvent.click(within(dialog).getByRole('button', { name: /^delete$/i }))
    await waitFor(() => expect(mockApi.delete).toHaveBeenCalledWith('p-1'))
  })

  it('gives editors the page actions: Import, + New Team, + New Project', async () => {
    mockApi.list = vi.fn().mockResolvedValue([])
    render(<ProjectListPage />, { wrapper: makeWrapper() })
    expect(await screen.findByRole('button', { name: /^import$/i })).toBeInTheDocument()
    expect(screen.getByLabelText('Import project file')).toBeInTheDocument()
    expect(screen.getByLabelText('Import team file')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /new project/i }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('opens the create-team modal from the page header', async () => {
    mockApi.list = vi.fn().mockResolvedValue([])
    render(<ProjectListPage />, { wrapper: makeWrapper() })
    await userEvent.click(await screen.findByRole('button', { name: /new team/i }))
    expect(await screen.findByRole('heading', { name: 'New Team' })).toBeInTheDocument()
  })

  it.each(['editor', 'admin'] as const)('gives an %s the ⋯ menu', async (role) => {
    useAuthStore.setState({ user: { ...editor, role } })
    mockApi.list = vi.fn().mockResolvedValue([project()])
    render(<ProjectListPage />, { wrapper: makeWrapper() })
    expect(await screen.findByRole('button', { name: 'Actions for project ISK Portal' })).toBeInTheDocument()
  })

  it('gives a reader the cards, the switch and the calendars link, but nothing to write with', async () => {
    useAuthStore.setState({ user: { ...editor, username: 'bob', role: 'reader' } })
    mockApi.list = vi.fn().mockResolvedValue([project()])
    mockTeams.list = vi.fn().mockResolvedValue([team()])
    render(<ProjectListPage />, { wrapper: makeWrapper() })
    const c = within(await card('ISK Portal'))
    expect(await c.findByRole('link', { name: 'Team Platform, 70%' })).toBeInTheDocument()
    expect(screen.getByRole('tablist', { name: 'Perspective' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Holiday calendars' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /actions for project/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^import$/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /new project/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /new team/i })).not.toBeInTheDocument()
  })
})

describe('ProjectListPage — Teams perspective', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })
  beforeEach(() => {
    vi.clearAllMocks()
    useAuthStore.setState({ user: editor, isEditing: false })
    mockApi.list = vi.fn().mockResolvedValue([project()])
    mockTeams.list = vi.fn().mockResolvedValue([team()])
  })

  const renderTeams = () => render(<ProjectListPage />, { wrapper: makeWrapper('/?view=teams') })
  /** A team's lane: the list item named by the team's heading. */
  const lane = async (name: string) =>
    within(await within(await teamsSection()).findByRole('listitem', { name }))
  const openTeamActions = async (name: string) => {
    await userEvent.click(await screen.findByRole('button', { name: `Actions for team ${name}` }))
    return (await screen.findAllByRole('menuitem')).map((item) => item.textContent ?? '')
  }

  it('selects the Teams tab and shows no Projects region', async () => {
    renderTeams()
    await teamsSection()
    expect(screen.getByRole('tab', { name: 'Teams · 1' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByRole('region', { name: 'Projects' })).not.toBeInTheDocument()
  })

  it('gives each team a lane, A–Z, holding its own projects A–Z', async () => {
    mockApi.list = vi.fn().mockResolvedValue([
      project({ system_id: 'p-1', name: 'Testing Third' }),
      project({ system_id: 'p-2', name: 'Testing' }),
      project({ system_id: 'p-3', name: 'ISK' }),
    ])
    mockTeams.list = vi.fn().mockResolvedValue([
      team({ system_id: 't-2', name: 'DevOps', color: 'teal', project_ids: ['p-3'], project_shares: { 'p-3': 100 } }),
      team({ system_id: 't-1', name: 'ASTRANA', project_ids: ['p-1', 'p-2'], project_shares: { 'p-1': 50, 'p-2': 100 } }),
    ])
    renderTeams()

    const lanes = await within(await teamsSection()).findAllByRole('listitem')
    expect(lanes.map((l) => within(l).getAllByRole('heading')[0].textContent)).toEqual(['ASTRANA', 'DevOps'])
    const astrana = await lane('ASTRANA')
    expect(astrana.getAllByRole('article').map((a) => within(a).getByRole('heading').textContent))
      .toEqual(['Testing', 'Testing Third'])
    expect((await lane('DevOps')).getByRole('article', { name: 'ISK' })).toBeInTheDocument()
  })

  it('puts a project two teams serve in both lanes, each with that team’s share', async () => {
    mockApi.list = vi.fn().mockResolvedValue([project()])
    mockTeams.list = vi.fn().mockResolvedValue([
      team(),
      team({ system_id: 't-2', name: 'Apps', color: 'teal', project_shares: { 'p-1': 40 } }),
    ])
    renderTeams()

    expect(within((await lane('Platform')).getByRole('article', { name: 'ISK Portal' })).getByText('70%')).toBeInTheDocument()
    expect(within((await lane('Apps')).getByRole('article', { name: 'ISK Portal' })).getByText('40%')).toBeInTheDocument()
  })

  it('shows the share on a lane card, without a team pill or description', async () => {
    mockApi.list = vi.fn().mockResolvedValue([project({ description: 'Heavy traffic controls' })])
    renderTeams()
    const c = within((await lane('Platform')).getByRole('article', { name: 'ISK Portal' }))
    expect(c.getByTitle('Share of Platform')).toHaveTextContent('70%')
    expect(c.queryByRole('link', { name: /^Team / })).not.toBeInTheDocument()
    expect(c.queryByText('Heavy traffic controls')).not.toBeInTheDocument()
  })

  it('heads the lane with a tinted team card: initials, name link and counts', async () => {
    mockTeams.list = vi.fn().mockResolvedValue([team({ name: 'Data Platform', color: 'violet' })])
    renderTeams()
    const l = await lane('Data Platform')
    expect(l.getByText('DP')).toHaveClass('bg-team-violet', 'text-team-violet-on')
    expect(l.getByText('6 members · 1 project')).toBeInTheDocument()
    await userEvent.click(l.getByRole('link', { name: 'Data Platform' }))
    expect(screen.getByTestId('location')).toHaveTextContent('/teams/t-1/members')
  })

  it('draws a bar per counting member, amber only for those over 100%', async () => {
    mockTeams.list = vi.fn().mockResolvedValue([
      team({
        member_loads: [
          { member_id: 'm-1', name: 'Anna', share_pct: 130, days_per_week: 6.5, contracted_days: 5 },
          { member_id: 'm-2', name: 'Bruno', share_pct: 60, days_per_week: 3, contracted_days: 5 },
        ],
      }),
    ])
    renderTeams()
    const strip = (await lane('Platform')).getByRole('img', { name: 'Member loads: 1 within contract, 1 over' })
    const bars = [...strip.children]
    expect(bars).toHaveLength(2)
    expect(bars[0]).toHaveClass('bg-amber-400')
    expect(bars[1]).not.toHaveClass('bg-amber-400')
    // Names stay on the team page; the home page only has to make overload stand out.
    expect(screen.queryByText(/Anna/)).not.toBeInTheDocument()
  })

  it('offers a team with no project a way to assign one', async () => {
    mockTeams.list = vi.fn().mockResolvedValue([team({ project_ids: [], project_shares: {} })])
    renderTeams()
    await userEvent.click(
      (await lane('Platform')).getByRole('link', { name: 'No project yet — assign one from the team page' }),
    )
    expect(screen.getByTestId('location')).toHaveTextContent('/teams/t-1/projects')
  })

  it('gathers projects no team serves in a No team lane, and only when there are some', async () => {
    mockApi.list = vi.fn().mockResolvedValue([project(), project({ system_id: 'p-2', name: 'ISK (imported)' })])
    renderTeams()
    const noTeam = within(await screen.findByRole('region', { name: 'No team' }))
    expect(noTeam.getByText("Capacity can't be computed for these projects")).toBeInTheDocument()
    expect(noTeam.getByRole('article', { name: 'ISK (imported)' })).toBeInTheDocument()
    expect(noTeam.queryByRole('article', { name: 'ISK Portal' })).not.toBeInTheDocument()
  })

  it('has no No team lane when every project is served', async () => {
    renderTeams()
    await lane('Platform')
    expect(screen.queryByRole('region', { name: 'No team' })).not.toBeInTheDocument()
  })

  it('shows the teams empty state, and still the projects without a team', async () => {
    mockTeams.list = vi.fn().mockResolvedValue([])
    renderTeams()
    expect(
      await screen.findByText('No teams yet — a team lets you compute sprint capacity from who is available.'),
    ).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'No team' })).getByRole('article', { name: 'ISK Portal' }))
      .toBeInTheDocument()
  })

  it("offers Edit, Export and Delete… behind a team card's ⋯", async () => {
    renderTeams()
    expect(await openTeamActions('Platform')).toEqual(['Edit', 'Export', 'Delete…'])
  })

  it('exports the team file', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:fake')
    URL.revokeObjectURL = vi.fn()
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const fetchMock = vi.fn().mockResolvedValue(
      new Response('{}', { headers: { 'Content-Disposition': 'attachment; filename="Platform.json"' } }),
    )
    vi.stubGlobal('fetch', fetchMock)
    renderTeams()
    await openTeamActions('Platform')
    await userEvent.click(screen.getByRole('menuitem', { name: 'Export' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/v1/teams/t-1/export', { credentials: 'include' }))
  })

  it('names the projects that block a team deletion', async () => {
    mockTeams.get = vi.fn().mockResolvedValue({ team: team(), etag: '"tag-1"' })
    mockTeams.delete = vi.fn().mockRejectedValue(
      httpError(409, {
        error: 'TEAM_HAS_PROJECTS',
        message: "Unassign this team's projects before deleting it.",
        projects: [
          { system_id: 'p-1', name: 'ISK Portal' },
          { system_id: 'p-2', name: 'Data Exchange' },
        ],
      }),
    )
    renderTeams()
    await openTeamActions('Platform')
    await userEvent.click(screen.getByRole('menuitem', { name: 'Delete…' }))
    const dialog = screen.getByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: /^delete$/i }))

    const alert = await within(dialog).findByRole('alert')
    expect(alert).toHaveTextContent('Unassign these projects before deleting this team:')
    expect(within(alert).getByText('ISK Portal')).toBeInTheDocument()
    expect(within(alert).getByText('Data Exchange')).toBeInTheDocument()
  })

  it('deletes a team with the If-Match it read', async () => {
    mockTeams.get = vi.fn().mockResolvedValue({ team: team(), etag: '"tag-9"' })
    mockTeams.delete = vi.fn().mockResolvedValue(undefined)
    renderTeams()
    await openTeamActions('Platform')
    await userEvent.click(screen.getByRole('menuitem', { name: 'Delete…' }))
    const dialog = screen.getByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: /^delete$/i }))
    await waitFor(() => expect(mockTeams.delete).toHaveBeenCalledWith('t-1', '"tag-9"'))
  })

  it('opens the team edit modal', async () => {
    mockTeams.get = vi.fn().mockResolvedValue({ team: team(), etag: '"tag-1"' })
    renderTeams()
    await openTeamActions('Platform')
    await userEvent.click(screen.getByRole('menuitem', { name: 'Edit' }))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
  })

  it('gives a reader the lanes and counts but no ⋯ anywhere', async () => {
    useAuthStore.setState({ user: { ...editor, username: 'reader', role: 'reader' } })
    renderTeams()
    const l = await lane('Platform')
    expect(l.getByText('6 members · 1 project')).toBeInTheDocument()
    expect(l.getByRole('article', { name: 'ISK Portal' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Actions for/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /new team/i })).not.toBeInTheDocument()
  })
})
