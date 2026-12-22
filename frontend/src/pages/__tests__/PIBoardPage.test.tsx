import { vi, describe, it, expect, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { PIBoardPage } from '../PIBoardPage'
import { useAuthStore } from '@/stores/authStore'
import { useSwimlaneCollapseStore } from '@/stores/swimlaneCollapseStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { useToastStore } from '@/stores/toastStore'
import * as pisService from '@/services/pis'
import * as saveExportService from '@/services/saveExport'
import * as piForecastService from '@/services/piForecast'

const stamps = { created_at: '2026-01-01T00:00:00Z', last_login_at: null, password_changed_at: null }

// ── Heavy hooks ──────────────────────────────────────────────────────────────
// No team serves these projects, so there is no push status to show.
vi.mock('@/services/teamPush', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/teamPush')>()
  return { ...actual, teamPushApi: { ...actual.teamPushApi, status: vi.fn().mockResolvedValue([]) } }
})

vi.mock('@/hooks/usePIs', () => ({
  usePIs: () => ({ data: [{ ...fakePi, state: board.piState }] }),
}))
const fakeSwimline = {
  system_id: 'sw-1',
  pi_id: 'pi-1',
  name: 'Team A',
  position: 0,
  created_at: '2026-01-01T00:00:00Z',
  modified_at: '2026-01-01T00:00:00Z',
}

// Mutable so a test can render an empty board, or one with sprint columns.
const board = vi.hoisted(() => ({
  swimlines: [] as unknown[],
  sprints: [] as unknown[],
  events: [] as unknown[],
  sprintsLoading: false,
  piState: 'in_progress' as string,
}))

vi.mock('@/hooks/useSwimlinesAndGroups', () => ({
  useSwimlinesForPI: () => ({ data: board.swimlines }),
  useCreateSwimline: () => ({ mutate: vi.fn() }),
  useUpdateSwimline: () => ({ mutate: vi.fn() }),
  useDeleteSwimline: () => ({ mutate: vi.fn() }),
  useGroupsForSwimline: () => ({ data: [] }),
  useGroupsForSwimlines: () => [],
  useCreateGroup: () => ({ mutate: vi.fn() }),
  useUpdateGroup: () => ({ mutate: vi.fn() }),
  useDeleteGroup: () => ({ mutate: vi.fn() }),
}))
vi.mock('@/hooks/useSprints', () => ({
  useSprints: () => ({ data: board.sprints, isLoading: board.sprintsLoading }),
  useUpdateSprint: () => ({ mutate: vi.fn(), isPending: false }),
  useSetTeamAvailable: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
// The timeline row and the board overlay fetch on render; without this the spec hits the network.
vi.mock('@/hooks/useHolidays', () => ({ usePIHolidays: () => ({ data: undefined }) }))
vi.mock('@/hooks/usePIEvents', () => ({
  usePIEvents: () => ({ data: board.events }),
  useCreatePIEvent: () => ({ mutate: vi.fn(), isPending: false }),
  useUpdatePIEvent: () => ({ mutate: vi.fn(), isPending: false }),
  useDeletePIEvent: () => ({ mutate: vi.fn(), isPending: false }),
}))
// The backlog column counts each feature's stories from one project-wide list.
vi.mock('@/services/pbis', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/pbis')>()
  return { ...actual, pbisApi: { ...actual.pbisApi, list: vi.fn().mockResolvedValue([]) } }
})
vi.mock('@/hooks/useFeatures', () => ({
  useFeatures: () => ({ data: [] }),
  useUpdateFeature: () => ({ mutate: vi.fn() }),
  useDeleteFeature: () => ({ mutate: vi.fn(), isPending: false }),
  useDeletionPreview: () => ({ data: undefined, isLoading: false, isError: false }),
  useCarryPlan: () => ({ data: undefined, isLoading: false }),
  useCarryFeature: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('@/hooks/useProjects', () => ({
  useEffortUnit: () => 'pts',
  useProject: () => ({ data: { name: 'Demo' } }),
}))
vi.mock('@/hooks/useMaxTextWidth', () => ({
  useMaxTextWidth: () => 120,
}))
// What the board's filter reads besides the lists above: no team serves the project, and it has no States.
vi.mock('@/hooks/useProjectTeams', () => ({ useProjectTeams: () => ({ data: [] }) }))
vi.mock('@/hooks/useStates', () => ({ useStates: () => ({ data: [] }) }))

// ── Export renders: the PNG dialog's live preview must not reach the network ──
vi.mock('@/services/pis', async (importOriginal) => {
  const actual = await importOriginal<typeof pisService>()
  return {
    ...actual,
    fetchPICSV: vi.fn(() => Promise.resolve(new Blob(['csv']))),
    fetchPIPNG: vi.fn(() => new Promise(() => {})),
  }
})

// Saving produces the file, as the real helper does once a destination is chosen.
vi.mock('@/services/piForecast', () => ({
  piForecastApi: {
    get: vi.fn().mockResolvedValue({
      pi_id: 'pi-1', project_id: 'proj-1', pi_state: 'in_progress', effort_unit: 'SP',
      last_csv_import_at: null, sprints: [], plan: [], achieved: [], teams: [], baseline: null,
    }),
    savePlan: vi.fn(),
  },
}))

vi.mock('@/services/saveExport', () => ({
  canChooseFolder: () => false,
  saveExport: vi.fn(async (_target: unknown, produce: () => Promise<Blob>) => {
    await produce()
    return 'saved'
  }),
}))

// ── Fake data ─────────────────────────────────────────────────────────────────
const fakePi = {
  system_id: 'pi-1',
  name: 'PI 2024.1',
  state: 'in_progress' as const,
  total_effort: 10,
  total_available: 20,
  project_id: 'proj-1',
  description: null,
  start_date: null,
  end_date: null,
  created_at: '2026-01-01T00:00:00Z',
  modified_at: '2026-01-01T00:00:00Z',
}

const fakeSprint = {
  system_id: 'sp-1',
  pi_id: 'pi-1',
  name: 'Sprint 1',
  sprint_index: 0,
  available: 20,
  effort: 5,
  start_date: '2026-01-05',
  end_date: '2026-01-16',
}

const fakeEvent = {
  system_id: 'ev-1',
  pi_id: 'pi-1',
  name: 'Go live',
  event_date: '2026-01-08',
  color: 'green' as const,
  description: null,
  created_at: '2026-01-01T00:00:00Z',
  modified_at: '2026-01-01T00:00:00Z',
}

/** The PI view's functions live in the toolbar's Toolbox menu (spec/pi-plan-baseline.md §2.3). */
async function openToolbox() {
  await userEvent.click(await screen.findByRole('button', { name: /^toolbox/i }))
}

async function chooseExport(item: RegExp) {
  await openToolbox()
  await userEvent.click(await screen.findByRole('menuitem', { name: item }))
}

function makeWrapper() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  )
}

describe('PIBoardPage export buttons', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    board.swimlines = [fakeSwimline]
    board.sprints = []
    board.events = []
    board.sprintsLoading = false
    board.piState = 'in_progress'
    useToastStore.setState({ toasts: [] })
    useSettingsStore.setState({ focusMode: false })
    useAuthStore.setState({
      user: { username: 'testuser', role: 'admin', display_name: 'Test User', ...stamps },
      isEditing: false,
    })
  })

  it('gathers the PI view functions in the Toolbox: Planning, then Export', async () => {
    render(<PIBoardPage projectId="proj-1" piId="pi-1" />, { wrapper: makeWrapper() })

    await openToolbox()

    const groups = await screen.findAllByRole('group')
    expect(groups.map((g) => within(g).getAllByRole('menuitem').map((i) => i.textContent))).toEqual([
      [expect.stringMatching(/^PI forecast…/)],
      [
        expect.stringMatching(/^CSV file/),
        expect.stringMatching(/^PNG image/),
        expect.stringMatching(/^Reports/),
      ],
    ])
    expect(groups.map((g) => g.firstChild?.textContent)).toEqual(['Planning', 'Export'])
  })

  it('opens the PI forecast from the Toolbox, for a reader too', async () => {
    useAuthStore.setState({
      user: { username: 'reader', role: 'reader', display_name: 'Reader', ...stamps },
      isEditing: false,
    })
    render(<PIBoardPage projectId="proj-1" piId="pi-1" />, { wrapper: makeWrapper() })

    await chooseExport(/pi forecast/i)

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/forecast vs plan/i)).toBeInTheDocument()
    expect(piForecastService.piForecastApi.get).toHaveBeenCalledWith('pi-1')
  })

  it('exports the CSV straight from the menu, named after the project, PI and content', async () => {
    render(<PIBoardPage projectId="proj-1" piId="pi-1" />, { wrapper: makeWrapper() })

    await chooseExport(/csv file/i)

    await waitFor(() =>
      expect(saveExportService.saveExport).toHaveBeenCalledWith(
        { filename: 'Demo - PI 2024.1 - PBIs.csv', mimeType: 'text/csv', description: 'CSV file' },
        expect.any(Function),
      ),
    )
    expect(pisService.fetchPICSV).toHaveBeenCalledWith('pi-1')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('has the board filter in its header, for a reader too', async () => {
    useAuthStore.setState({ isEditing: false })
    render(<PIBoardPage projectId="proj-1" piId="pi-1" />, { wrapper: makeWrapper() })
    await userEvent.click(await screen.findByRole('button', { name: 'Filter' }))
    const menu = await screen.findByRole('menu')
    // No team serves this project: the menu starts at State.
    expect(within(menu).getAllByRole('group').map((g) => g.firstChild?.textContent)).toEqual([
      'State', 'Committed', 'Type', 'At risk', 'Placement', 'Carried over',
    ])
    await userEvent.click(within(menu).getByRole('menuitemcheckbox', { name: 'Bug' }))
    await userEvent.keyboard('{Escape}')
    expect(await screen.findByRole('button', { name: 'Filter, 1 active' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove Type filter' })).toBeInTheDocument()
    // An empty board: nothing to match, and the count says so.
    expect(screen.getByText('0 of 0 stories match', { selector: '[role="status"]' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Clear' }))
    expect(screen.getByRole('button', { name: 'Filter' })).toBeInTheDocument()
  })

  it('shows loading text while the CSV is exporting', async () => {
    vi.mocked(pisService.fetchPICSV).mockImplementationOnce(() => new Promise(() => {}))
    render(<PIBoardPage projectId="proj-1" piId="pi-1" />, { wrapper: makeWrapper() })

    await chooseExport(/csv file/i)

    // The trigger keeps its label; the CSV item says what is running.
    await openToolbox()
    const item = await screen.findByRole('menuitem', { name: /exporting/i })
    expect(item).toHaveAttribute('data-disabled')
    // The open menu hides the rest of the page from the accessibility tree — the
    // trigger itself now, since the filter's live region beside it stays exposed —
    // so the trigger's label is read where it still counts: it names the menu.
    expect(screen.getByRole('menu', { name: 'Toolbox' })).toBeInTheDocument()
  })

  it('toasts when the CSV export fails', async () => {
    vi.mocked(saveExportService.saveExport).mockRejectedValueOnce(new Error('boom'))
    render(<PIBoardPage projectId="proj-1" piId="pi-1" />, { wrapper: makeWrapper() })

    await chooseExport(/csv file/i)

    await waitFor(() =>
      expect(useToastStore.getState().toasts.map((t) => t.message)).toContain('CSV export failed'),
    )
    expect(await screen.findByRole('button', { name: /^toolbox/i })).toBeEnabled()
  })

  it('opens the export PNG modal from the Export menu', async () => {
    render(<PIBoardPage projectId="proj-1" piId="pi-1" />, { wrapper: makeWrapper() })

    await chooseExport(/png image/i)

    await waitFor(() => {
      // The modal dialog should be present
      expect(screen.getByRole('dialog')).toBeInTheDocument()
      // The Roadmap layout's sections; PBI list and Forecast fold (spec/png-export.md §2.2)
      expect(screen.getAllByRole('checkbox')).toHaveLength(7)
    })
  })

  it('collapses all swimlanes when Collapse all is clicked', async () => {
    useSwimlaneCollapseStore.setState({ collapsed: {} })

    render(<PIBoardPage projectId="proj-1" piId="pi-1" />, { wrapper: makeWrapper() })

    const collapseBtn = await screen.findByRole('button', { name: /collapse all/i })
    // The lanes' own triangle: open while any lane is.
    expect(collapseBtn.querySelector('svg')).toHaveClass('rotate-90')
    await userEvent.click(collapseBtn)

    expect(useSwimlaneCollapseStore.getState().isCollapsed('pi-1', 'sw-1')).toBe(true)
  })

  it('offers Expand all once every swimlane is collapsed, and expands them', async () => {
    useSwimlaneCollapseStore.setState({ collapsed: { 'pi-1:sw-1': true } })

    render(<PIBoardPage projectId="proj-1" piId="pi-1" />, { wrapper: makeWrapper() })

    expect(screen.queryByRole('button', { name: /collapse all/i })).not.toBeInTheDocument()
    const expandBtn = await screen.findByRole('button', { name: /expand all/i })
    expect(expandBtn.querySelector('svg')).not.toHaveClass('rotate-90')
    await userEvent.click(expandBtn)

    expect(useSwimlaneCollapseStore.getState().isCollapsed('pi-1', 'sw-1')).toBe(false)
  })

  // ── Feature column resize ───────────────────────────────────────────────────

  it('widens and narrows the feature column with the arrow keys', async () => {
    useSettingsStore.setState({ featureColumnWidth: 200 })
    render(<PIBoardPage projectId="proj-1" piId="pi-1" />, { wrapper: makeWrapper() })

    const handle = await screen.findByRole('button', { name: /resize feature column/i })
    fireEvent.keyDown(handle, { key: 'ArrowRight' })
    expect(useSettingsStore.getState().featureColumnWidth).toBe(208)

    fireEvent.keyDown(handle, { key: 'ArrowLeft' })
    expect(useSettingsStore.getState().featureColumnWidth).toBe(200)
  })

  it('ignores other keys on the resize handle', async () => {
    useSettingsStore.setState({ featureColumnWidth: 200 })
    render(<PIBoardPage projectId="proj-1" piId="pi-1" />, { wrapper: makeWrapper() })

    const handle = await screen.findByRole('button', { name: /resize feature column/i })
    fireEvent.keyDown(handle, { key: 'Enter' })
    expect(useSettingsStore.getState().featureColumnWidth).toBe(200)
  })

  it.each([
    ['widening past the maximum', 480, 'ArrowRight'],
    ['narrowing past the minimum', 120, 'ArrowLeft'],
  ])('clamps the keyboard resize when %s', async (_case, start, key) => {
    useSettingsStore.setState({ featureColumnWidth: start })
    render(<PIBoardPage projectId="proj-1" piId="pi-1" />, { wrapper: makeWrapper() })

    fireEvent.keyDown(await screen.findByRole('button', { name: /resize feature column/i }), { key })
    expect(useSettingsStore.getState().featureColumnWidth).toBe(start)
  })

  it('resizes by dragging the handle, and stops tracking on mouse up', async () => {
    useSettingsStore.setState({ featureColumnWidth: 200 })
    render(<PIBoardPage projectId="proj-1" piId="pi-1" />, { wrapper: makeWrapper() })

    const handle = await screen.findByRole('button', { name: /resize feature column/i })
    fireEvent.mouseDown(handle, { clientX: 300 })
    fireEvent.mouseMove(document, { clientX: 360 })
    expect(useSettingsStore.getState().featureColumnWidth).toBe(260)

    // Past the maximum, the width clamps rather than running away.
    fireEvent.mouseMove(document, { clientX: 900 })
    expect(useSettingsStore.getState().featureColumnWidth).toBe(480)

    fireEvent.mouseUp(document)
    fireEvent.mouseMove(document, { clientX: 310 })
    expect(useSettingsStore.getState().featureColumnWidth).toBe(480)
  })

  // ── Modals open and close ───────────────────────────────────────────────────

  it.each([
    ['PNG image', /png image/i],
    ['Reports', /reports/i],
  ])('opens and closes the %s modal', async (_label, item) => {
    render(<PIBoardPage projectId="proj-1" piId="pi-1" />, { wrapper: makeWrapper() })

    await chooseExport(item)
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: /cancel|close/i }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('opens and closes the add-swimlane modal', async () => {
    useAuthStore.setState({
      user: { username: 'testuser', role: 'admin', display_name: 'Test User', ...stamps },
      isEditing: true,
    })
    render(<PIBoardPage projectId="proj-1" piId="pi-1" />, { wrapper: makeWrapper() })

    await userEvent.click(await screen.findByRole('button', { name: /^\+ swimlane$/i }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: /cancel/i }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  // ── Board states that only appear with different data ───────────────────────

  it('offers to add the first swimlane on an empty board', async () => {
    board.swimlines = []
    useAuthStore.setState({
      user: { username: 'testuser', role: 'admin', display_name: 'Test User', ...stamps },
      isEditing: true,
    })
    render(<PIBoardPage projectId="proj-1" piId="pi-1" />, { wrapper: makeWrapper() })

    expect(await screen.findByText('No swimlanes yet')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /add first swimlane/i }))

    expect(await screen.findByRole('dialog')).toBeInTheDocument()
  })

  it('hides the empty-board call to action for a read-only user', async () => {
    board.swimlines = []
    render(<PIBoardPage projectId="proj-1" piId="pi-1" />, { wrapper: makeWrapper() })

    expect(await screen.findByText('No swimlanes yet')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /add first swimlane/i })).not.toBeInTheDocument()
  })

  it('lays out every row\'s sprint columns the same way, so they stay under their headers', async () => {
    // jsdom can't measure layout, so pin the rule that keeps columns aligned: each
    // row (header, events, swimlanes) gives its sprint columns the same classes —
    // an equal share with an explicit minimum — and the board scrolls sideways
    // below that minimum instead of letting content squeeze rows differently.
    board.sprints = [fakeSprint, { ...fakeSprint, system_id: 'sp-2', name: 'Sprint 2', sprint_index: 1 }]
    board.events = [fakeEvent]
    const { container } = render(<PIBoardPage projectId="proj-1" piId="pi-1" />, { wrapper: makeWrapper() })
    await screen.findByText('Go live')

    const columns = [...container.querySelectorAll<HTMLElement>('[class*="min-w-(--sprint-col-min)"]')]
    const rows = new Set(columns.map((c) => c.parentElement))
    expect(rows.size).toBeGreaterThanOrEqual(3) // sprint header, events, the swimlane
    for (const row of rows) {
      const own = columns.filter((c) => c.parentElement === row)
      expect(own).toHaveLength(2)
      for (const c of own) expect(c.className).toMatch(/^flex-1 basis-0 min-w-\(--sprint-col-min\)/)
    }
    const minWidth = [...container.querySelectorAll<HTMLElement>('div')].find((d) => d.style.minWidth)?.style.minWidth
    expect(minWidth).toContain('2 * var(--sprint-col-min)')
  })

  // plan-test-cadence.md F4: the same rule at any count a project can choose (1–26).
  it.each([1, 13, 26])('lays out %i sprints: one header each, numbered 1…n, and a board that scrolls past them', async (count) => {
    board.sprints = Array.from({ length: count }, (_, i) => ({
      ...fakeSprint, system_id: `sp-${i}`, name: `Sprint ${i + 1}`, sprint_index: i, start_date: null, end_date: null,
    }))
    const { container } = render(<PIBoardPage projectId="proj-1" piId="pi-1" />, { wrapper: makeWrapper() })
    await screen.findByText(`Sprint ${count}`)

    const columns = [...container.querySelectorAll<HTMLElement>('[class*="min-w-(--sprint-col-min)"]')]
    const rows = new Set(columns.map((c) => c.parentElement))
    expect(rows.size).toBeGreaterThanOrEqual(2) // the sprint header and the swimlane
    for (const row of rows) expect(columns.filter((c) => c.parentElement === row)).toHaveLength(count)
    expect(screen.getAllByText(/^Sprint \d+$/).map((label) => label.textContent)).toEqual(
      Array.from({ length: count }, (_, i) => `Sprint ${i + 1}`),
    )
    const minWidth = [...container.querySelectorAll<HTMLElement>('div')].find((d) => d.style.minWidth)?.style.minWidth
    expect(minWidth).toContain(`${count} * var(--sprint-col-min)`)
  })

  it('opens and closes the Available editor from a sprint column', async () => {
    board.sprints = [fakeSprint]
    useAuthStore.setState({
      user: { username: 'testuser', role: 'admin', display_name: 'Test User', ...stamps },
      isEditing: true,
    })
    render(<PIBoardPage projectId="proj-1" piId="pi-1" />, { wrapper: makeWrapper() })

    // Both controls are glyph buttons ("✎", "+"), so the title is the only label.
    await userEvent.click(await screen.findByTitle('Edit Available'))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: /cancel/i }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('offers no Available editor without the edit lock', async () => {
    board.sprints = [fakeSprint]
    render(<PIBoardPage projectId="proj-1" piId="pi-1" />, { wrapper: makeWrapper() })

    expect(await screen.findByText('Sprint 1')).toBeInTheDocument()
    expect(screen.queryByTitle('Edit Available')).not.toBeInTheDocument()
  })

  it('opens and closes the PI event editor', async () => {
    useAuthStore.setState({
      user: { username: 'testuser', role: 'admin', display_name: 'Test User', ...stamps },
      isEditing: true,
    })
    render(<PIBoardPage projectId="proj-1" piId="pi-1" />, { wrapper: makeWrapper() })

    await userEvent.click(await screen.findByRole('button', { name: /^\+ event$/i }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: /cancel/i }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('shows a loading message until the sprints arrive', async () => {
    board.sprintsLoading = true
    render(<PIBoardPage projectId="proj-1" piId="pi-1" />, { wrapper: makeWrapper() })

    expect(await screen.findByText('Loading board…')).toBeInTheDocument()
  })

  it('badges a PI that is not in progress with its own state', async () => {
    board.piState = 'planning'
    render(<PIBoardPage projectId="proj-1" piId="pi-1" />, { wrapper: makeWrapper() })

    expect(await screen.findByText('planning')).toBeInTheDocument()
    expect(screen.queryByText('In progress')).not.toBeInTheDocument()
  })

  it('switches between Backlog and Focus, which hides the backlog panel', async () => {
    render(<PIBoardPage projectId="proj-1" piId="pi-1" />, { wrapper: makeWrapper() })

    const backlog = await screen.findByRole('button', { name: 'Backlog' })
    const focus = screen.getByRole('button', { name: 'Focus' })
    expect(backlog).toHaveAttribute('aria-pressed', 'true')

    await userEvent.click(focus)
    expect(useSettingsStore.getState().focusMode).toBe(true)
    expect(focus).toHaveAttribute('aria-pressed', 'true')

    // Pressing the switch that is already on changes nothing.
    await userEvent.click(focus)
    expect(useSettingsStore.getState().focusMode).toBe(true)

    await userEvent.click(screen.getByRole('button', { name: 'Backlog' }))
    expect(useSettingsStore.getState().focusMode).toBe(false)
  })

  it('shows readers no create actions at all', async () => {
    render(<PIBoardPage projectId="proj-1" piId="pi-1" />, { wrapper: makeWrapper() })

    expect(await screen.findByRole('button', { name: /^toolbox/i })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /\+ swimlane/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /\+ event/i })).not.toBeInTheDocument()
  })

  it('labels the PI capacity', async () => {
    render(<PIBoardPage projectId="proj-1" piId="pi-1" />, { wrapper: makeWrapper() })

    expect(await screen.findByText(/PI capacity/)).toBeInTheDocument()
    expect(screen.getByText(/10\/20 pts - 50%/)).toBeInTheDocument()
  })

  it('marks the current sprint by its column, with no status badge beside it', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-01-08T12:00:00'))
    try {
      board.sprints = [fakeSprint, { ...fakeSprint, system_id: 'sp-2', sprint_index: 1, start_date: '2026-01-19', end_date: '2026-01-30' }]
      const { container } = render(<PIBoardPage projectId="proj-1" piId="pi-1" />, { wrapper: makeWrapper() })

      expect(await screen.findByText(/PI capacity/)).toBeInTheDocument()
      expect(screen.queryByText(/in progress/)).not.toBeInTheDocument()
      const current = container.querySelectorAll('[data-current]')
      expect(current).toHaveLength(1)
      expect(current[0]).toHaveTextContent('Sprint 1')
    } finally {
      vi.useRealTimers()
    }
  })

  it('opens the event editor for an existing event', async () => {
    board.sprints = [fakeSprint]
    board.events = [fakeEvent]
    useAuthStore.setState({
      user: { username: 'testuser', role: 'admin', display_name: 'Test User', ...stamps },
      isEditing: true,
    })
    render(<PIBoardPage projectId="proj-1" piId="pi-1" />, { wrapper: makeWrapper() })

    await userEvent.click(await screen.findByRole('button', { name: /^Go live,/ }))

    expect(await screen.findByRole('dialog')).toBeInTheDocument()
  })
})
