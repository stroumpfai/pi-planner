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
    expect(pill).toHaveClass('bg-teal-100')
    expect(within(await card('Data Exchange')).getByText('No team')).toBeInTheDocument()
    await userEvent.click(pill)
    expect(screen.getByTestId('location')).toHaveTextContent('/teams/t-1/members')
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
      { project_id: 'p-1', team_id: 't-1', available_source: 'factor', stale_sprints: 3, last_pushed_at: '2026-11-01T00:00:00Z' },
      { project_id: 'p-2', team_id: 't-1', available_source: 'factor', stale_sprints: 0, last_pushed_at: '2026-11-01T00:00:00Z' },
    ] as Awaited<ReturnType<typeof teamPushApi.status>>)
    mockApi.list = vi.fn().mockResolvedValue([project(), project({ system_id: 'p-2', name: 'Data Exchange' })])
    mockTeams.list = vi.fn().mockResolvedValue([team({ project_ids: ['p-1', 'p-2'] })])
    render(<ProjectListPage />, { wrapper: makeWrapper() })

    expect(await within(await card('ISK Portal')).findByText('3 sprints differ from the team')).toBeInTheDocument()
    const inSync = within(await card('Data Exchange'))
    expect(inSync.queryByText(/differ/)).not.toBeInTheDocument()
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

  it('offers Edit, Snapshots, Export and Delete… behind each card\'s ⋯', async () => {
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

// The teams table is the Teams perspective until the team lanes replace it
// (plan-home-page.md, phase 4).
describe('ProjectListPage — Teams perspective (table)', () => {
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

  it('counts members in their own column and names what the team serves', async () => {
    mockApi.list = vi.fn().mockResolvedValue([project()])
    render(<ProjectListPage />, { wrapper: makeWrapper('/?view=teams') })

    const row = within(await within(await teamsSection()).findByRole('listitem'))
    // The count is a number under a Members header; its accessible label keeps
    // the words a screen reader needs.
    expect(row.getByLabelText('6 members')).toHaveTextContent('6')
    // Serves names each project with its share — the pairing the landing page exists for.
    expect(row.getByText(/ISK Portal/)).toBeInTheDocument()
    expect(row.getByText('70%')).toBeInTheDocument()
  })

  it('warns on the team row, naming whoever carries more than 100%', async () => {
    // The shares are only all visible here, so this is where over-allocation
    // surfaces (§6.3) — per member, since a project may count only some (ADR 0009).
    mockApi.list = vi.fn().mockResolvedValue([project(), project({ system_id: 'p-2', name: 'Data Exchange' })])
    mockTeams.list = vi.fn().mockResolvedValue([
      team({
        project_ids: ['p-1', 'p-2'],
        project_shares: { 'p-1': 70, 'p-2': 60 },
        member_loads: [
          { member_id: 'm-1', name: 'Anna', share_pct: 130, days_per_week: 6.5, contracted_days: 5 },
          { member_id: 'm-2', name: 'Bruno', share_pct: 60, days_per_week: 3, contracted_days: 5 },
        ],
      }),
    ])
    render(<ProjectListPage />, { wrapper: makeWrapper('/?view=teams') })

    expect(await screen.findByText('over-allocated: Anna 130%')).toBeInTheDocument()
  })

  it('does not warn when the shares only add up past 100% across different members', async () => {
    mockApi.list = vi.fn().mockResolvedValue([project(), project({ system_id: 'p-2', name: 'Data Exchange' })])
    mockTeams.list = vi.fn().mockResolvedValue([
      team({
        project_ids: ['p-1', 'p-2'],
        project_shares: { 'p-1': 100, 'p-2': 100 },
        member_loads: [
          { member_id: 'm-1', name: 'Anna', share_pct: 100, days_per_week: 5, contracted_days: 5 },
          { member_id: 'm-2', name: 'Bruno', share_pct: 100, days_per_week: 5, contracted_days: 5 },
        ],
      }),
    ])
    render(<ProjectListPage />, { wrapper: makeWrapper('/?view=teams') })

    await within(await teamsSection()).findAllByText(/Data Exchange/)
    expect(screen.queryByText(/over-allocated/)).not.toBeInTheDocument()
  })

  it('says a team serves nothing rather than showing an empty column', async () => {
    mockTeams.list = vi.fn().mockResolvedValue([team({ project_ids: [], project_shares: {} })])
    render(<ProjectListPage />, { wrapper: makeWrapper('/?view=teams') })

    expect(await screen.findByText('no project yet')).toBeInTheDocument()
  })

  it('shows the teams empty state when there are none', async () => {
    mockTeams.list = vi.fn().mockResolvedValue([])
    render(<ProjectListPage />, { wrapper: makeWrapper('/?view=teams') })
    expect(
      await screen.findByText(
        'No teams yet — a team lets you compute sprint capacity from who is available.',
      ),
    ).toBeInTheDocument()
  })

  it('opens the team when its row is clicked', async () => {
    render(<ProjectListPage />, { wrapper: makeWrapper('/?view=teams') })
    await userEvent.click(await within(await teamsSection()).findByRole('link', { name: 'Platform' }))
    expect(screen.getByTestId('location')).toHaveTextContent('/teams/t-1/members')
  })

  it('gives a reader the team rows and counts but no write affordances', async () => {
    useAuthStore.setState({ user: { ...editor, username: 'reader', role: 'reader' } })
    render(<ProjectListPage />, { wrapper: makeWrapper('/?view=teams') })

    const teams = await teamsSection()
    expect(await within(teams).findByText('Platform')).toBeInTheDocument()
    // A reader loses the Actions column and both + buttons; the counts and the
    // shares stay, because they are information rather than actions (design §1).
    expect(within(teams).getByLabelText('6 members')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /new team/i })).not.toBeInTheDocument()
    expect(within(teams).queryByRole('button', { name: /^edit$/i })).not.toBeInTheDocument()
    expect(within(teams).queryByRole('button', { name: /^delete$/i })).not.toBeInTheDocument()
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
    render(<ProjectListPage />, { wrapper: makeWrapper('/?view=teams') })

    await userEvent.click(await within(await teamsSection()).findByRole('button', { name: /^delete$/i }))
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
    render(<ProjectListPage />, { wrapper: makeWrapper('/?view=teams') })

    await userEvent.click(await within(await teamsSection()).findByRole('button', { name: /^delete$/i }))
    const dialog = screen.getByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: /^delete$/i }))

    await waitFor(() => expect(mockTeams.delete).toHaveBeenCalledWith('t-1', '"tag-9"'))
  })

  it('Export button on a team row fetches the team export endpoint', async () => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn().mockReturnValue('blob:fake'), revokeObjectURL: vi.fn() })
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(new Blob(['{}'], { type: 'application/json' }), {
        headers: { 'Content-Disposition': 'attachment; filename="Platform.json"' },
      }),
    )
    vi.stubGlobal('fetch', fetchMock)
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    render(<ProjectListPage />, { wrapper: makeWrapper('/?view=teams') })
    const teams = await teamsSection()
    await userEvent.click(within(teams).getByRole('button', { name: 'Export' }))

    expect(fetchMock).toHaveBeenCalledWith('/api/v1/teams/t-1/export', { credentials: 'include' })
  })
})
