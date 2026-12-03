import { vi, type Mock } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AllocationVersionsDrawer } from '../AllocationVersionsDrawer'
import * as apiModule from '@/services/api'
import { useAuthStore } from '@/stores/authStore'
import type { AllocationChangePreview, AllocationVersion, TeamAssignment, User } from '@/types'

vi.mock('@/services/api', async (importOriginal) => {
  const actual = await importOriginal<typeof apiModule>()
  return { ...actual, api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() } }
})

const mockApi = apiModule.api as unknown as { get: Mock; post: Mock; patch: Mock; delete: Mock }

function wrapper() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  )
}

const version = (over: Partial<AllocationVersion>): AllocationVersion => ({
  system_id: 'v-1',
  team_project_id: 'a-1',
  effective_from: '2000-01-01',
  share_pct: 60,
  remaining: false,
  all_members: true,
  member_ids: [],
  member_shares: [],
  note: null,
  same_as_previous: false,
  created_at: '2026-01-01T00:00:00Z',
  modified_at: '2026-01-01T00:00:00Z',
  etag: '"tag-1"',
  ...over,
})

const FIRST = version({})
const OCT = version({ system_id: 'v-2', effective_from: '2026-10-01', share_pct: 40, note: 'Billing ramps up', etag: '"tag-2"' })

const ASSIGNMENT = {
  system_id: 'a-1',
  team_id: 't-1',
  project_id: 'p-1',
  project_name: 'ISK',
  effort_unit: 'pts',
  active_from: null,
  active_to: '2026-12-31',
  as_of: '2026-11-02',
  allocation_id: 'v-2',
  allocation_from: '2026-10-01',
  allocation_count: 2,
  share_pct: 40,
  all_members: true,
  member_ids: [],
  member_shares: [],
  remaining: false,
  available_source: 'factor',
  units_per_pd: 1.5,
  created_at: '2026-01-01T00:00:00Z',
  modified_at: '2026-01-01T00:00:00Z',
  etag: '"assignment-tag"',
} as TeamAssignment

const PREVIEW: AllocationChangePreview = {
  changes_anything: true,
  affected_from: '2026-11-02',
  affected_to: '2026-12-31',
  replaces_version_id: null,
  deletes_version_ids: [],
  has_calendar: true,
  sprints: [
    {
      project_id: 'p-1', project_name: 'ISK', sprint_id: 's-9', pi_id: 'pi-1', pi_name: 'PI 26.4',
      pi_state: 'planning', label: 'PI 26.4 · S2', start_date: '2026-11-02', end_date: '2026-11-13',
      before_pd: 16, after_pd: 0, before_coverage: 'full', after_coverage: 'full',
    },
    {
      project_id: 'p-2', project_name: 'Search', sprint_id: 's-19', pi_id: 'pi-2', pi_name: 'Search 1',
      pi_state: 'planning', label: 'Search 1 · S2', start_date: '2026-11-02', end_date: '2026-11-13',
      before_pd: 24, after_pd: 40, before_coverage: 'full', after_coverage: 'full',
    },
  ],
}

const MEMBERS = [{ system_id: 'm-1', name: 'Anna', counts_towards_capacity: true }]

function serve() {
  mockApi.get.mockImplementation((url: string) => {
    if (url.endsWith('/allocations')) return Promise.resolve({ data: [FIRST, OCT], headers: {} })
    if (url.startsWith('/teams/t-1/members')) return Promise.resolve({ data: MEMBERS, headers: {} })
    if (url === '/teams/t-1') {
      return Promise.resolve({
        data: { system_id: 't-1', member_loads: [{ member_id: 'm-1', name: 'Anna', share_pct: 40, days_per_week: 2, contracted_days: 5, remaining_days: 3 }] },
        headers: {},
      })
    }
    return Promise.resolve({ data: [], headers: {} })
  })
  mockApi.post.mockImplementation((url: string) =>
    Promise.resolve({ data: url.endsWith('/preview') ? PREVIEW : version({ system_id: 'v-3' }), headers: {} }),
  )
}

const onShow = vi.fn()

const renderDrawer = () =>
  render(
    <AllocationVersionsDrawer
      open
      teamId="t-1"
      assignment={ASSIGNMENT}
      assigned={[ASSIGNMENT]}
      asOf="2026-11-02"
      onShow={onShow}
      onClose={vi.fn()}
    />,
    { wrapper: wrapper() },
  )

describe('AllocationVersionsDrawer', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useAuthStore.setState({ user: { username: 'u', role: 'editor' } as User, isEditing: true })
    serve()
  })

  it('lists the versions inside the period, the first one "since ever"', async () => {
    renderDrawer()

    const list = within(await screen.findByRole('list', { name: 'Versions' }))
    const items = await list.findAllByRole('listitem')
    expect(items).toHaveLength(2)
    expect(items[0]).toHaveTextContent('since ever – 30.09.2026')
    expect(items[0]).toHaveTextContent('Whole team · 60%')
    // The latest runs to the end of the period, not "open".
    expect(items[1]).toHaveTextContent('01.10.2026 – 31.12.2026')
    expect(items[1]).toHaveTextContent('“Billing ramps up”')
    expect(items[1]).toHaveAttribute('aria-current', 'true')
    expect(screen.getByText(/Served since ever – 31.12.2026/)).toBeInTheDocument()
  })

  it('adds a pause from the tab’s date, showing every served project it moves', async () => {
    renderDrawer()
    await userEvent.click(await screen.findByRole('button', { name: '+ New version from…' }))
    const form = within(screen.getByRole('form', { name: 'New version' }))
    const share = form.getByRole('spinbutton', { name: /share/i })
    await userEvent.clear(share)
    await userEvent.type(share, '0')

    const effect = within(await screen.findByRole('region', { name: 'Effect on capacity' }))
    expect(await effect.findByText('Search · Search 1 · S2')).toBeInTheDocument()
    await waitFor(() =>
      expect(mockApi.post).toHaveBeenLastCalledWith('/teams/t-1/projects/p-1/allocations/preview', {
        action: 'add',
        effective_from: '2026-11-02',
        share_pct: 0,
        all_members: true,
        member_ids: [],
        member_shares: [],
      }),
    )

    await userEvent.click(form.getByRole('button', { name: 'Save version' }))
    await waitFor(() =>
      expect(mockApi.post).toHaveBeenCalledWith(
        '/teams/t-1/projects/p-1/allocations',
        {
          share_pct: 0, all_members: true, member_ids: [], member_shares: [],
          effective_from: '2026-11-02', note: null,
        },
        undefined,
      ),
    )
    expect(onShow).toHaveBeenCalledWith('2026-11-02')
  })

  it('deletes a version after saying what its days go back to', async () => {
    mockApi.delete.mockResolvedValue({ data: null, headers: {} })
    renderDrawer()

    await userEvent.click(await screen.findByRole('button', { name: 'Delete — version from 01.10.2026' }))
    const form = within(screen.getByRole('form', { name: 'Delete version' }))
    expect(form.getByText(/go back to the version from since ever/)).toBeInTheDocument()
    await userEvent.click(form.getByRole('button', { name: 'Delete version' }))

    await waitFor(() =>
      expect(mockApi.delete).toHaveBeenCalledWith('/teams/t-1/projects/p-1/allocations/v-2', {
        headers: { 'If-Match': '"tag-2"' },
      }),
    )
  })

  it('never offers to delete the first version', async () => {
    renderDrawer()
    await screen.findByRole('button', { name: 'Delete — version from 01.10.2026' })
    expect(screen.queryByRole('button', { name: 'Delete — version from since ever' })).not.toBeInTheDocument()
  })

  it('lets a reader look without changing anything', async () => {
    useAuthStore.setState({ user: { username: 'r', role: 'reader' } as User, isEditing: false })
    renderDrawer()

    await screen.findByRole('list', { name: 'Versions' })
    expect(screen.queryByRole('button', { name: '+ New version from…' })).not.toBeInTheDocument()
    expect(screen.getByText(/Enter edit mode/)).toBeInTheDocument()
  })
})
