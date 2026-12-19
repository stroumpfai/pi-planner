import { vi, type Mock } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { PatternVersionsDrawer } from '../PatternVersionsDrawer'
import * as apiModule from '@/services/api'
import { useAuthStore } from '@/stores/authStore'
import type { PatternChangePreview, PatternVersion, TeamMember, User } from '@/types'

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

const FULL = {
  mon_am: true, mon_pm: true, tue_am: true, tue_pm: true, wed_am: true, wed_pm: true,
  thu_am: true, thu_pm: true, fri_am: true, fri_pm: true,
  sat_am: false, sat_pm: false, sun_am: false, sun_pm: false,
}

const version = (over: Partial<PatternVersion>): PatternVersion => ({
  system_id: 'v-1',
  member_id: 'm-1',
  effective_from: '2026-01-01',
  ...FULL,
  hours_per_day: 8,
  focus: 1,
  note: null,
  created_at: '2026-01-01T00:00:00Z',
  modified_at: '2026-01-01T00:00:00Z',
  etag: '"tag-1"',
  same_as_previous: false,
  ...over,
})

const FIRST = version({ note: 'Initial contract' })
const SEPT = version({
  system_id: 'v-2', effective_from: '2026-09-01', fri_am: false, fri_pm: false,
  note: '80% from Sept', etag: '"tag-2"',
})
const OCT = version({
  system_id: 'v-3', effective_from: '2026-10-01', fri_am: false, fri_pm: false,
  etag: '"tag-3"', same_as_previous: true,
})
const VERSIONS = [FIRST, SEPT, OCT]

const MEMBER: TeamMember = {
  system_id: 'm-1',
  team_id: 't-1',
  name: 'Anna Keller',
  role: null,
  organisation: null,
  active_from: null,
  active_to: null,
  counts_towards_capacity: true,
  order_index: 0,
  created_at: '2026-01-01T00:00:00Z',
  modified_at: '2026-01-01T00:00:00Z',
  etag: '"member-tag"',
  effective_version: SEPT,
  version_dates: VERSIONS.map((v) => v.effective_from),
  absence_count: 0,
  meeting_count: 0,
}

const PREVIEW: PatternChangePreview = {
  changes_anything: true,
  affected_from: '2026-09-01',
  affected_to: '2026-09-30',
  replaces_version_id: null,
  counts_towards_capacity: true,
  has_calendar: true,
  sprints: [
    {
      sprint_id: 's-1', pi_id: 'pi-1', pi_name: 'PI 26.3', pi_state: 'closed', label: 'PI 26.3.4',
      start_date: '2026-09-07', end_date: '2026-09-18', before_pd: 8, after_pd: 10,
    },
  ],
}

function renderDrawer(onShow = vi.fn(), onClose = vi.fn()) {
  render(
    <PatternVersionsDrawer open teamId="t-1" member={MEMBER} asOf="2026-11-15" onShow={onShow} onClose={onClose} />,
    { wrapper: wrapper() },
  )
  return { onShow, onClose }
}

const drawer = () => screen.getByRole('dialog', { name: /Anna Keller — working-pattern versions/ })
const previewCalls = () => mockApi.post.mock.calls.filter(([url]) => String(url).endsWith('/preview'))

describe('PatternVersionsDrawer', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useAuthStore.setState({ user: { username: 'u', role: 'editor' } as User, isEditing: true })
    mockApi.get.mockResolvedValue({ data: VERSIONS, headers: {} })
    mockApi.post.mockImplementation((url: string) =>
      Promise.resolve({ data: url.endsWith('/preview') ? PREVIEW : SEPT, headers: {} }),
    )
    mockApi.patch.mockResolvedValue({ data: SEPT, headers: {} })
    mockApi.delete.mockResolvedValue({ data: null, headers: {} })
  })

  it('lists every version with the days it holds, its note, and the hints', async () => {
    renderDrawer()
    const list = await within(drawer()).findByRole('list', { name: 'Versions' })
    const items = await within(list).findAllByRole('listitem')
    expect(items).toHaveLength(3)

    // Intervals are derived: each version ends the day before the next starts.
    expect(items[0]).toHaveTextContent('01.01.2026 – 31.08.2026')
    expect(items[0]).toHaveTextContent('Mon–Fri · 8 h · focus 1.00')
    expect(items[0]).toHaveTextContent('“Initial contract”')
    expect(items[1]).toHaveTextContent('Mon–Thu')
    expect(items[2]).toHaveTextContent('01.10.2026 – open')
    expect(items[2]).toHaveTextContent('same as the previous version')

    // The version on screen behind the drawer is marked, and has no Show.
    expect(items[1]).toHaveAttribute('aria-current', 'true')
    // The earliest has no Delete — something has to define the beginning.
    expect(within(items[0]).queryByRole('button', { name: /^Delete/ })).not.toBeInTheDocument()
    expect(within(items[1]).getByRole('button', { name: /^Delete/ })).toBeInTheDocument()
  })

  it('moves the view to a version on Show, and stays open', async () => {
    const { onShow, onClose } = renderDrawer()
    await userEvent.click(
      await within(drawer()).findByRole('button', { name: 'Show — version from 01.10.2026' }),
    )
    expect(onShow).toHaveBeenCalledWith('2026-10-01')
    expect(onClose).not.toHaveBeenCalled()
  })

  it('adds a version from the view\'s date, carrying over the pattern in force there', async () => {
    const { onShow } = renderDrawer()
    await userEvent.click(await within(drawer()).findByRole('button', { name: '+ New version from…' }))
    await userEvent.type(within(drawer()).getByLabelText('Note'), 'Back to 100%')
    await userEvent.click(within(drawer()).getByRole('switch', { name: 'New version for Anna Keller Fri am' }))

    // The effect is previewed before anything is written…
    await waitFor(() => expect(previewCalls().length).toBeGreaterThan(0))
    const [, change] = previewCalls()[previewCalls().length - 1] as [string, Record<string, unknown>]
    expect(change).toMatchObject({ action: 'add', effective_from: '2026-11-15', fri_am: true, fri_pm: false })
    // …without the note, which changes no figure.
    expect(change).not.toHaveProperty('note')
    expect(await within(drawer()).findByText('PI 26.3.4')).toBeInTheDocument()

    await userEvent.click(within(drawer()).getByRole('button', { name: 'Save version' }))

    await waitFor(() =>
      expect(mockApi.post).toHaveBeenCalledWith(
        '/teams/t-1/members/m-1/working-days',
        expect.objectContaining({ effective_from: '2026-11-15', note: 'Back to 100%', focus: 1 }),
        undefined,
      ),
    )
    expect(onShow).toHaveBeenCalledWith('2026-11-15')
  })

  it('deletes a version after showing what it hands back, with the closed-PI warning', async () => {
    renderDrawer()
    await userEvent.click(
      await within(drawer()).findByRole('button', { name: 'Delete — version from 01.09.2026' }),
    )

    const form = within(drawer()).getByRole('form', { name: 'Delete version' })
    expect(form).toHaveTextContent('Its days go back to the version from 01.01.2026')
    expect(await within(form).findByText(/1 sprint is in a closed increment/)).toBeInTheDocument()
    expect(form).toHaveTextContent('(+2.0)')
    expect(previewCalls()[0][1]).toEqual({ action: 'delete', version_id: 'v-2' })

    await userEvent.click(within(form).getByRole('button', { name: 'Delete version' }))

    await waitFor(() =>
      expect(mockApi.delete).toHaveBeenCalledWith(
        '/teams/t-1/members/m-1/working-days/v-2',
        expect.objectContaining({ headers: { 'If-Match': '"tag-2"' } }),
      ),
    )
  })

  it('moves a version to another date', async () => {
    const { onShow } = renderDrawer()
    await userEvent.click(
      await within(drawer()).findByRole('button', { name: 'Change date — version from 01.09.2026' }),
    )
    const input = within(drawer()).getByLabelText('Starts on')
    await userEvent.clear(input)
    await userEvent.type(input, '15.09.2026')
    await userEvent.tab()

    await waitFor(() =>
      expect(previewCalls().some(([, body]) => (body as { effective_from?: string }).effective_from === '2026-09-15')).toBe(true),
    )
    await userEvent.click(within(drawer()).getByRole('button', { name: 'Change date' }))

    await waitFor(() =>
      expect(mockApi.patch).toHaveBeenCalledWith(
        '/teams/t-1/members/m-1/working-days/v-2',
        { effective_from: '2026-09-15' },
        expect.objectContaining({ headers: { 'If-Match': '"tag-2"' } }),
      ),
    )
    expect(onShow).toHaveBeenCalledWith('2026-09-15')
  })

  it('says when deleting a version changes nothing', async () => {
    mockApi.post.mockResolvedValue({
      data: { ...PREVIEW, changes_anything: false, affected_from: null, affected_to: null, sprints: [] },
      headers: {},
    })
    renderDrawer()
    await userEvent.click(
      await within(drawer()).findByRole('button', { name: 'Delete — version from 01.10.2026' }),
    )
    expect(await within(drawer()).findByText(/No day changes/)).toBeInTheDocument()
  })

  it('asks before closing over a new version that was edited', async () => {
    const { onClose } = renderDrawer()
    await userEvent.click(await within(drawer()).findByRole('button', { name: '+ New version from…' }))
    await userEvent.type(within(drawer()).getByLabelText('Note'), 'x')
    await userEvent.click(within(drawer()).getByRole('button', { name: 'Close' }))

    expect(await screen.findByText('Discard your changes?')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('lets a reader look through the versions without changing them', async () => {
    useAuthStore.setState({ user: { username: 'r', role: 'reader' } as User, isEditing: false })
    renderDrawer()
    await within(drawer()).findByRole('list', { name: 'Versions' })

    expect(within(drawer()).queryByRole('button', { name: '+ New version from…' })).not.toBeInTheDocument()
    expect(within(drawer()).queryByRole('button', { name: /^Delete/ })).not.toBeInTheDocument()
    expect(within(drawer()).queryByRole('button', { name: /^Change date/ })).not.toBeInTheDocument()
    expect(await within(drawer()).findByRole('button', { name: 'Show — version from 01.01.2026' })).toBeInTheDocument()
  })
})
