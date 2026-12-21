import { vi, type Mock } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { TeamProjectsView } from '../TeamProjectsView'
import * as apiModule from '@/services/api'
import { useAuthStore } from '@/stores/authStore'
import type {
  AllocationVersion,
  MemberLoad,
  Project,
  ProjectPushStatus,
  TeamAssignment,
  UpcomingOverload,
  User,
} from '@/types'
import { todayIso } from '@/utils/workingDays'

vi.mock('@/services/api', async (importOriginal) => {
  const actual = await importOriginal<typeof apiModule>()
  return { ...actual, api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() } }
})

const mockApi = apiModule.api as unknown as { get: Mock; post: Mock; patch: Mock; put: Mock; delete: Mock }

function wrapper() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  )
}

const TODAY = todayIso()

const assignment = (over: Partial<TeamAssignment> = {}): TeamAssignment => ({
  system_id: 'a-1',
  team_id: 't-1',
  project_id: 'p-1',
  project_name: 'ISK Portal',
  effort_unit: 'pts',
  as_of: TODAY,
  allocation_id: 'v-1',
  allocation_from: '2000-01-01',
  allocation_count: 1,
  share_pct: 70,
  available_source: 'manual',
  units_per_pd: 1,
  created_at: '2026-01-01T00:00:00Z',
  modified_at: '2026-01-01T00:00:00Z',
  etag: '"assignment-tag"',
  ...over,
})

const allocation = (over: Partial<AllocationVersion> = {}): AllocationVersion => ({
  system_id: 'v-1',
  team_project_id: 'a-1',
  effective_from: '2000-01-01',
  share_pct: 70,
  remaining: false,
  all_members: true,
  member_ids: [],
  member_shares: [],
  note: null,
  same_as_previous: false,
  created_at: '2026-01-01T00:00:00Z',
  modified_at: '2026-01-01T00:00:00Z',
  etag: '"v-tag"',
  ...over,
})

const project = (id: string, name: string): Project =>
  ({ system_id: id, name, description: null, effort_unit: 'pts' } as Project)

const pushStatus = (over: Partial<ProjectPushStatus> = {}): ProjectPushStatus => ({
  project_id: 'p-1',
  project_name: 'ISK Portal',
  team_id: 't-1',
  team_name: 'Platform',
  share_pct: 70,
  available_source: 'factor',
  stale_sprints: 0,
  last_pushed_at: '2026-04-20T09:30:00Z',
  ...over,
})

const MEMBERS = [
  { system_id: 'm-1', name: 'Anna', counts_towards_capacity: true },
  { system_id: 'm-2', name: 'Bruno', counts_towards_capacity: true },
]

interface Setup {
  readonly assignments: TeamAssignment[]
  readonly projects?: Project[]
  readonly statuses?: ProjectPushStatus[]
  /** What the team reads on the date asked; defaults to every share summed per member. */
  readonly loads?: MemberLoad[]
  readonly upcoming?: UpcomingOverload[]
  readonly versions?: AllocationVersion[]
}

/**
 * Assignments, the project list, the team on a date, members, versions and the
 * staleness read share one mocked axios.
 */
function respondWith({ assignments, projects = [], statuses = [], loads, upcoming = [], versions = [allocation()] }: Setup) {
  const total = assignments.reduce((sum, a) => sum + a.share_pct, 0)
  const memberLoads =
    loads ??
    MEMBERS.map((m) => ({
      member_id: m.system_id,
      name: m.name,
      share_pct: total,
      days_per_week: (total / 100) * 5,
      contracted_days: 5,
    }))
  mockApi.get.mockImplementation((url: string) => {
    if (url.startsWith('/team-capacity/status')) return Promise.resolve({ data: statuses, headers: {} })
    if (url === '/teams/t-1') {
      return Promise.resolve({
        data: { system_id: 't-1', member_loads: memberLoads, upcoming_overloads: upcoming },
        headers: {},
      })
    }
    if (url.startsWith('/teams/t-1/members')) return Promise.resolve({ data: MEMBERS, headers: {} })
    if (url.endsWith('/allocations')) return Promise.resolve({ data: versions, headers: {} })
    if (url === '/teams/t-1/projects') return Promise.resolve({ data: assignments, headers: {} })
    return Promise.resolve({ data: projects, headers: {} })
  })
}

const view = () => render(<TeamProjectsView teamId="t-1" teamName="Platform" />, { wrapper: wrapper() })

const rowOf = async (name: string) =>
  within((await screen.findByText(name, { selector: 'p' })).closest('li') as HTMLElement)

describe('TeamProjectsView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useAuthStore.setState({ user: { username: 'u', role: 'editor' } as User, isEditing: false })
    respondWith({ assignments: [assignment()] })
  })

  it('reads every assignment on today’s date, with its period and the allocation in force', async () => {
    view()

    const row = await rowOf('ISK Portal')
    expect(row.getByText(/since ever – open/)).toBeInTheDocument()
    expect(row.getByText('Whole team · 70%')).toBeInTheDocument()
    expect(row.getByText(/conversion — Available typed by hand/)).toBeInTheDocument()
    expect(row.getByRole('button', { name: 'Versions of ISK Portal' })).toHaveTextContent('Versions (1)')
    expect(mockApi.get).toHaveBeenCalledWith('/teams/t-1/projects', { params: { as_of: TODAY } })
  })

  it('moves the whole tab to another date', async () => {
    view()
    await rowOf('ISK Portal')

    const picker = screen.getByLabelText('Allocation as of')
    await userEvent.clear(picker)
    await userEvent.type(picker, '01.03.2027{enter}')
    await userEvent.tab()

    await waitFor(() =>
      expect(mockApi.get).toHaveBeenCalledWith('/teams/t-1/projects', { params: { as_of: '2027-03-01' } }),
    )
    expect(mockApi.get).toHaveBeenCalledWith('/teams/t-1', { params: { as_of: '2027-03-01' } })
  })

  it('says a project outside its period is not served on the date, with the allocation it starts or ended with', async () => {
    respondWith({
      assignments: [
        assignment({ active_to: '2020-12-31' }),
        assignment({
          system_id: 'a-2', project_id: 'p-2', project_name: 'Search',
          active_from: '2099-01-01', remaining: true,
        }),
      ],
    })
    view()

    expect((await rowOf('ISK Portal')).getByText(/Ended on 31.12.2020 · last: Whole team · 70%/)).toBeInTheDocument()
    expect((await rowOf('Search')).getByText(/Not assigned yet on this date · from 01.01.2099: Remaining capacity/)).toBeInTheDocument()
    expect(screen.getByText(/No project assigned on/)).toBeInTheDocument()
  })

  it('shows the load on the date, because one share only means something against the others', async () => {
    view()

    const total = within((await screen.findByText(/^Load on/)).closest('li') as HTMLElement)
    expect(total.getByText('70%')).toBeInTheDocument()
    expect(total.queryByText(/Anna/)).not.toBeInTheDocument()
  })

  it('says who each project counts, and groups the load by member once it differs', async () => {
    respondWith({
      assignments: [
        assignment({ share_pct: 100, all_members: false, member_ids: ['m-1'] }),
        assignment({
          system_id: 'a-2', project_id: 'p-2', project_name: 'Data Exchange',
          share_pct: 60, all_members: false, member_ids: ['m-2'],
        }),
      ],
      loads: [
        { member_id: 'm-1', name: 'Anna', share_pct: 100, days_per_week: 5, contracted_days: 5 },
        { member_id: 'm-2', name: 'Bruno', share_pct: 60, days_per_week: 3, contracted_days: 5 },
      ],
    })
    view()

    expect(await screen.findByText('Anna · 100%')).toBeInTheDocument()
    expect(screen.getByText('Bruno · 60%')).toBeInTheDocument()
    const load = within(screen.getByText(/^Load on/).closest('li') as HTMLElement)
    expect(load.getByText(/— Anna/)).toBeInTheDocument()
    expect(load.getByText(/— Bruno/)).toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('warns above 100% and never blocks', async () => {
    respondWith({
      assignments: [
        assignment({ share_pct: 70 }),
        assignment({ system_id: 'a-2', project_id: 'p-2', project_name: 'Data Exchange', share_pct: 60 }),
      ],
    })
    view()

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Anna 130% · 6.5 of 5 d/wk, Bruno 130% · 6.5 of 5 d/wk. You can still save; the numbers will be optimistic.',
    )
  })

  it('warns about an overload a later version brings, and shows that date', async () => {
    respondWith({
      assignments: [assignment()],
      upcoming: [{ member_id: 'm-2', name: 'Bruno', from_date: '2027-03-01', share_pct: 120 }],
    })
    view()

    expect(await screen.findByText('⚠ From 01.03.2027 Bruno is at 120%.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Show 01.03.2027' }))
    await waitFor(() =>
      expect(mockApi.get).toHaveBeenCalledWith('/teams/t-1/projects', { params: { as_of: '2027-03-01' } }),
    )
  })

  it('shows a share in days and the members with one of their own', async () => {
    respondWith({
      assignments: [
        assignment({ share_days: 1, member_shares: [{ member_id: 'm-1', share_days: 2, share_pct: null }] }),
      ],
    })
    view()

    expect(await screen.findByText('Whole team 1 d/wk · Anna 2 d/wk')).toBeInTheDocument()
  })

  it('shows the remaining project with what the others leave on the date', async () => {
    respondWith({
      assignments: [
        assignment({ all_members: false, member_ids: ['m-1'], share_pct: 100 }),
        assignment({ system_id: 'a-2', project_id: 'p-2', project_name: 'Search', remaining: true }),
      ],
      loads: [
        { member_id: 'm-1', name: 'Anna', share_pct: 100, days_per_week: 5, contracted_days: 5, remaining_days: 0 },
        { member_id: 'm-2', name: 'Bruno', share_pct: 100, days_per_week: 5, contracted_days: 5, remaining_days: 5 },
      ],
    })
    view()

    const line = await screen.findByText('Remaining capacity · ≈ 5 d/wk on this date')
    expect(line).toHaveAttribute('title', 'Bruno 5 of 5 d/wk')
  })

  it('assigns a project with a period', async () => {
    respondWith({ assignments: [], projects: [project('p-1', 'ISK Portal'), project('p-2', 'Data Exchange')] })
    mockApi.post.mockResolvedValue({ data: assignment(), headers: {} })
    view()

    await userEvent.click(await screen.findByRole('button', { name: '+ Assign project' }))
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.queryByText(/first project/)).not.toBeInTheDocument()

    await userEvent.selectOptions(dialog.getByLabelText(/^Project/), 'p-2')
    await userEvent.type(dialog.getByLabelText('From'), '01.01.2027')
    await userEvent.click(dialog.getByRole('button', { name: 'Assign project' }))

    await waitFor(() => expect(mockApi.post).toHaveBeenCalled())
    expect(mockApi.post).toHaveBeenCalledWith('/teams/t-1/projects', {
      project_id: 'p-2',
      active_from: '2027-01-01',
      active_to: null,
      share_pct: 100,
      available_source: 'manual',
      units_per_pd: 1,
      all_members: true,
      member_ids: [],
      member_shares: [],
      area_paths: [],
    })
  })

  it('explains a project another team already serves', async () => {
    respondWith({ assignments: [], projects: [project('p-1', 'ISK Portal')] })
    mockApi.post.mockRejectedValue({
      response: {
        status: 409,
        data: { detail: { error: 'PROJECT_ALREADY_ASSIGNED', message: "'ISK Portal' is already served by 'Frontline'." } },
      },
    })
    view()

    await userEvent.click(await screen.findByRole('button', { name: '+ Assign project' }))
    const dialog = within(screen.getByRole('dialog'))
    await userEvent.selectOptions(dialog.getByLabelText(/^Project/), 'p-1')
    await userEvent.click(dialog.getByRole('button', { name: 'Assign project' }))

    expect(await dialog.findByText(/already served by 'Frontline'/)).toBeInTheDocument()
  })

  it('removes an assignment and its whole history only after saying so', async () => {
    mockApi.delete.mockResolvedValue({ data: null, headers: {} })
    view()

    await userEvent.click(await screen.findByRole('button', { name: 'Actions for ISK Portal' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Remove…' }))
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByText(/Remove ISK Portal and its whole history/)).toBeInTheDocument()
    expect(dialog.getByText(/keeps the Available it holds now/)).toBeInTheDocument()
    expect(dialog.getByText(/can’t be undone/)).toBeInTheDocument()

    await userEvent.click(dialog.getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(mockApi.delete).toHaveBeenCalled())
    expect(mockApi.delete).toHaveBeenCalledWith('/teams/t-1/projects/p-1', {
      headers: { 'If-Match': '"assignment-tag"' },
    })
  })

  it('changes the period, warning first about the versions it drops', async () => {
    respondWith({
      assignments: [assignment({ allocation_count: 2 })],
      versions: [allocation(), allocation({ system_id: 'v-2', effective_from: '2027-01-01', share_pct: 40 })],
    })
    mockApi.post.mockResolvedValue({
      data: { changes_anything: true, affected_from: '2026-12-01', affected_to: null, deletes_version_ids: ['v-2'], has_calendar: false, sprints: [] },
      headers: {},
    })
    mockApi.put.mockResolvedValue({ data: assignment(), headers: {} })
    view()

    await userEvent.click(await screen.findByRole('button', { name: 'Actions for ISK Portal' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Change period…' }))
    const dialog = within(screen.getByRole('dialog'))
    await userEvent.type(dialog.getByLabelText('Until'), '30.11.2026')
    await userEvent.tab()

    expect(await dialog.findByText(/Saving deletes the version from 01.01.2027/)).toBeInTheDocument()
    expect(mockApi.post).toHaveBeenCalledWith('/teams/t-1/projects/p-1/allocations/preview', {
      action: 'period', active_from: null, active_to: '2026-11-30',
    })

    await userEvent.click(dialog.getByRole('button', { name: 'Save period' }))
    await waitFor(() => expect(mockApi.put).toHaveBeenCalled())
    expect(mockApi.put).toHaveBeenCalledWith(
      '/teams/t-1/projects/p-1/period',
      { active_from: null, active_to: '2026-11-30' },
      { headers: { 'If-Match': '"assignment-tag"' } },
    )
  })

  it('ends one project and continues with the next the day after', async () => {
    respondWith({
      assignments: [assignment({ active_to: '2026-12-31', available_source: 'factor', units_per_pd: 1.5 })],
      projects: [project('p-1', 'ISK Portal'), project('p-3', 'Search')],
    })
    mockApi.post.mockImplementation((url: string) =>
      Promise.resolve({
        data: url.endsWith('/preview')
          ? { changes_anything: false, deletes_version_ids: [], has_calendar: false, sprints: [] }
          : [assignment(), assignment({ project_id: 'p-3' })],
        headers: {},
      }),
    )
    view()

    await userEvent.click(await screen.findByRole('button', { name: 'Actions for ISK Portal' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'End and continue with another project…' }))
    const dialog = within(screen.getByRole('dialog'))
    // ISK is already served, so only the others are offered.
    expect(dialog.queryByRole('option', { name: 'ISK Portal' })).not.toBeInTheDocument()
    await userEvent.selectOptions(dialog.getByLabelText(/^Continue with/), 'p-3')
    await userEvent.click(dialog.getByRole('button', { name: 'End and continue' }))

    await waitFor(() =>
      expect(mockApi.post).toHaveBeenCalledWith(
        '/teams/t-1/projects/p-1/end-and-continue',
        {
          ends_on: '2026-12-31',
          project_id: 'p-3',
          starts_on: '2027-01-01',
          share_pct: 70,
          all_members: true,
          member_ids: [],
          member_shares: [],
          available_source: 'factor',
          units_per_pd: 1.5,
        },
        { headers: { 'If-Match': '"assignment-tag"' } },
      ),
    )
  })

  it('lets a reader look at the versions, and gives them none of the write controls', async () => {
    useAuthStore.setState({ user: { username: 'r', role: 'reader' } as User, isEditing: false })
    view()

    await rowOf('ISK Portal')
    expect(screen.queryByRole('button', { name: '+ Assign project' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Edit ISK Portal' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Actions for ISK Portal' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Versions of ISK Portal' })).toBeInTheDocument()
  })

  // ── The push, and the staleness it resolves (§6.6, §6.7) ───────────────────

  it('shows how far a project has drifted from the team', async () => {
    respondWith({ assignments: [assignment({ available_source: 'factor' })], statuses: [pushStatus({ stale_sprints: 3 })] })
    view()

    expect(await screen.findByText('3 sprints differ from the team')).toBeInTheDocument()
  })

  it('offers the push, which is the only way the number reaches a project', async () => {
    view()

    await userEvent.click(await screen.findByRole('button', { name: 'Update projects' }))
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByText(/Update projects from team Platform/)).toBeInTheDocument()
  })

  it('hides the push from a reader, who cannot write a project', async () => {
    useAuthStore.setState({ user: { username: 'r', role: 'reader' } as User, isEditing: false })
    respondWith({ assignments: [assignment({ available_source: 'factor' })], statuses: [pushStatus({ stale_sprints: 2 })] })
    view()

    expect(await screen.findByText('2 sprints differ from the team')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Update projects' })).not.toBeInTheDocument()
  })
})

// plan-test-cadence.md F3: a team spans projects, so it never speaks of one
// project's increments in that project's word, nor says "PI" (ADR 0026, rule 6).
describe('TeamProjectsView — a team serving a Quarter project and a PI project', () => {
  it('shows no project’s word for its increments, and no "PI"', async () => {
    const quarterly = { ...project('p-1', 'ISK Portal'), increment_term: 'Quarter', increment_term_plural: 'Quarters' }
    respondWith({
      assignments: [assignment(), assignment({ system_id: 'a-2', project_id: 'p-2', project_name: 'Payments', share_pct: 30 })],
      projects: [quarterly, project('p-2', 'Payments')],
    })
    view()

    await rowOf('Payments')
    expect(document.body.textContent).not.toMatch(/\b(PIs?|Quarters?)\b/)
  })
})
