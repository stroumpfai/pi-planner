import { vi, type Mock } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AchievementView } from '../AchievementView'
import * as apiModule from '@/services/api'
import type { CapacitySprint, Project, ProjectAchievementRow, TeamAchievement } from '@/types'

vi.mock('@/services/api', async (importOriginal) => {
  const actual = await importOriginal<typeof apiModule>()
  return { ...actual, api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() } }
})

const mockApi = apiModule.api as unknown as { get: Mock }

function wrapper() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  )
}

const sprint = (over: Partial<CapacitySprint> = {}): CapacitySprint => ({
  sprint_id: 's-1',
  pi_id: 'pi-1',
  pi_name: 'Q3-2026',
  pi_state: 'draft',
  sprint_number: 1,
  label: 'Q3-2026.1',
  start_date: '2026-07-13',
  end_date: '2026-07-24',
  computable: true,
  available: 24,
  ...over,
})

/** Alpha: a factor project, in the PD total, measured in sprint 1. */
const alpha = (over: Partial<ProjectAchievementRow> = {}): ProjectAchievementRow => ({
  project_id: 'p-alpha',
  name: 'Alpha',
  effort_unit: 'pts',
  share_pct: 70,
  available_source: 'factor',
  units_per_pd: 1.5,
  in_pd_total: true,
  effort: [24, null],
  committed: [20, null],
  uncommitted: [4, null],
  achieved: [21, null],
  pd_given: [16.8, null],
  measured: [true, false],
  avg_capacity: [16.84, null],
  avg_velocity: [20.45, null],
  // 0.125 must read 0.13: display rounding is half-up (forecast §3.1).
  planning_factor: [0.125, null],
  predicted_velocity: [12.5, null],
  outside_calendar_points: 0,
  done_undated_count: 0,
  item_types_without_done_state: [],
  ...over,
})

/** Beta: manual, so out of the PD total; no sprint of its own on sprint 1's dates. */
const beta = (over: Partial<ProjectAchievementRow> = {}): ProjectAchievementRow => ({
  project_id: 'p-beta',
  name: 'Beta',
  effort_unit: 'sp',
  share_pct: 30,
  available_source: 'manual',
  units_per_pd: 1,
  in_pd_total: false,
  effort: [null, null],
  committed: [null, null],
  uncommitted: [null, null],
  achieved: [5, null],
  pd_given: [7.2, null],
  measured: [false, false],
  avg_capacity: [null, null],
  avg_velocity: [null, null],
  planning_factor: [null, null],
  predicted_velocity: [null, null],
  outside_calendar_points: 0,
  done_undated_count: 0,
  item_types_without_done_state: [],
  ...over,
})

const report = (over: Partial<TeamAchievement> = {}): TeamAchievement => ({
  team_id: 't-1',
  has_projects: true,
  sprints: [
    sprint(),
    sprint({ sprint_id: 's-2', sprint_number: 2, label: 'Q3-2026.2', start_date: null, end_date: null, computable: false }),
  ],
  forecast_sprints: 5,
  projects: [alpha()],
  team: {
    achieved_pd: [19.3, null],
    available_pd: [24, null],
    realised: [0.804, null],
    effort_pd: [16, null],
    realised_of_effort: [1.206, null],
  },
  ...over,
})

const alphaProject: Project = {
  system_id: 'p-alpha',
  name: 'Alpha',
  description: null,
  azure_devops_url: 'https://devops.test/Coll/Alpha',
  work_item_path_template: '_workitems/edit/{id}',
  effort_unit: 'pts',
  created_at: '2026-01-01T00:00:00Z',
  modified_at: '2026-01-01T00:00:00Z',
}

function serve(data: TeamAchievement) {
  mockApi.get.mockImplementation((url: string) => {
    if (url.endsWith('/achievement')) return Promise.resolve({ data, headers: {} })
    if (url === '/projects/p-alpha') return Promise.resolve({ data: alphaProject, headers: {} })
    return Promise.reject(new Error(`unexpected GET ${url}`))
  })
}

const block = (name: string) => within(screen.getByRole('rowgroup', { name }))

describe('AchievementView', () => {
  const onOpenProjects = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    serve(report())
  })

  it("labels a project with the share its shown sprints use, not with today's", async () => {
    serve(report({
      projects: [alpha({
        share_pct: 100,
        shares_shown: [{ from_date: '2026-07-13', share_pct: 60, share_days: null, remaining: false }],
      })],
    }))
    render(<AchievementView teamId="t-1" onOpenProjects={onOpenProjects} />, { wrapper: wrapper() })

    await screen.findByRole('rowgroup', { name: 'Alpha' })
    expect(block('Alpha').getByRole('rowheader', { name: /Alpha/ })).toHaveTextContent('share 60%')
  })

  it('reads the nine project rows and the five team rows, in order, with their units', async () => {
    render(<AchievementView teamId="t-1" onOpenProjects={onOpenProjects} />, { wrapper: wrapper() })

    await screen.findByRole('rowgroup', { name: 'Alpha' })
    expect(mockApi.get).toHaveBeenCalledWith('/teams/t-1/achievement', { params: {} })

    // Column heads: {PI}.{n}, dates beneath, as in the Capacity view.
    expect(screen.getByRole('columnheader', { name: /Q3-2026\.1/ })).toHaveTextContent('13.07.–24.07.')

    const a = block('Alpha')
    expect(a.getByRole('rowheader', { name: /Alpha/ })).toHaveTextContent('share 70%')
    const labels = a.getAllByRole('row').slice(1).map((row) => within(row).getByRole('rowheader').textContent)
    expect(labels).toEqual([
      'Capacity [PD]',
      'Effort [pts]',
      'Committed [pts]',
      'Uncommitted [pts]',
      'Velocity [pts]',
      'Ø capacity [PD]',
      'Ø velocity [pts]',
      'Predicted velocity [pts]',
      'Planning factor',
    ])
    const first = (label: string) => within(a.getByRole('row', { name: new RegExp(`^${label.replace(/[[\]]/g, '\\$&')}`) })).getAllByRole('cell')[0]
    expect(first('Capacity [PD]')).toHaveTextContent('16.8')
    expect(first('Effort [pts]')).toHaveTextContent('24')
    expect(first('Committed [pts]')).toHaveTextContent('20')
    expect(first('Uncommitted [pts]')).toHaveTextContent('4')
    expect(first('Velocity [pts]')).toHaveTextContent('21')
    expect(first('Ø capacity [PD]')).toHaveTextContent('16.8')
    expect(first('Ø velocity [pts]')).toHaveTextContent('20.5')
    expect(first('Predicted velocity [pts]')).toHaveTextContent('13')
    expect(first('Planning factor')).toHaveTextContent('0.13')

    const team = block('Team')
    const teamLabels = team.getAllByRole('row').slice(1).map((row) => within(row).getByRole('rowheader').textContent)
    expect(teamLabels).toEqual([
      'Available [PD]',
      'Effort [PD]',
      'Achieved [PD]',
      'Realised of effort [%]',
      'Realised of available [%]',
    ])
    expect(team.getByRole('row', { name: /^Available \[PD\]/ })).toHaveTextContent('24.0')
    expect(team.getByRole('row', { name: /^Effort \[PD\]/ })).toHaveTextContent('16.0')
    expect(team.getByRole('row', { name: /^Achieved \[PD\]/ })).toHaveTextContent('19.3')
    expect(team.getByRole('row', { name: /^Realised of effort/ })).toHaveTextContent('121%')
    expect(team.getByRole('row', { name: /^Realised of available/ })).toHaveTextContent('80%')
  })

  it('explains every row in its hover text, naming the team window', async () => {
    serve(report({ forecast_sprints: 3 }))
    render(<AchievementView teamId="t-1" onOpenProjects={onOpenProjects} />, { wrapper: wrapper() })

    await screen.findByRole('rowgroup', { name: 'Alpha' })
    const header = (name: RegExp) => block('Alpha').getByRole('rowheader', { name })
    expect(header(/^Uncommitted/)).toHaveAttribute('title', expect.stringMatching(/Effort − Committed/))
    expect(header(/^Planning factor/)).toHaveAttribute('title', expect.stringMatching(/Ø velocity ÷ Ø capacity/))
    expect(header(/^Ø capacity/)).toHaveAttribute('title', expect.stringMatching(/the 2 before it \(3 sprints/))
    for (const row of [...block('Alpha').getAllByRole('row').slice(1), ...block('Team').getAllByRole('row').slice(1)]) {
      expect(within(row).getByRole('rowheader').getAttribute('title')).not.toBe('')
    }
    expect(screen.getByText(/Forecast window:/)).toHaveTextContent('Forecast window: last 3 sprints')
  })

  it('reads "—" for an unknown figure, never 0', async () => {
    serve(report({ projects: [alpha(), beta()] }))
    render(<AchievementView teamId="t-1" onOpenProjects={onOpenProjects} />, { wrapper: wrapper() })

    await screen.findByRole('rowgroup', { name: 'Beta' })
    // The undated second sprint: every row of every block reads "—".
    for (const row of [...block('Alpha').getAllByRole('row').slice(1), ...block('Team').getAllByRole('row').slice(1)]) {
      expect(within(row).getAllByRole('cell')[1]).toHaveTextContent('—')
    }
    // Beta has no sprint on sprint 1's dates: Effort is unknown, Velocity still counts.
    const effort = within(block('Beta').getByRole('row', { name: /^Effort \[sp\]/ })).getAllByRole('cell')
    expect(effort[0]).toHaveTextContent('—')
    expect(block('Beta').getByRole('row', { name: /^Velocity \[sp\]/ })).toHaveTextContent('5')
    expect(screen.queryByText('0')).not.toBeInTheDocument()
    expect(screen.queryByText('0.0')).not.toBeInTheDocument()
  })

  it('shows a Velocity figure as plain text, with no items behind it', async () => {
    render(<AchievementView teamId="t-1" onOpenProjects={onOpenProjects} />, { wrapper: wrapper() })

    await screen.findByRole('rowgroup', { name: 'Alpha' })
    expect(within(block('Alpha').getByRole('row', { name: /^Velocity/ })).queryByRole('button')).not.toBeInTheDocument()
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
  })

  it('marks the running sprint and says its Velocity stays out of the averages', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-07-20T12:00:00Z'))
    try {
      render(<AchievementView teamId="t-1" onOpenProjects={onOpenProjects} />, { wrapper: wrapper() })

      await screen.findByRole('rowgroup', { name: 'Alpha' })
      expect(screen.getByRole('columnheader', { name: /Q3-2026\.1/ })).toHaveTextContent('running')
      expect(screen.getByText(/is running/)).toHaveTextContent(
        'Q3-2026.1 is running: its Velocity is not final, so it stays out of the averages',
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it('says nothing about a running sprint when none is shown', async () => {
    render(<AchievementView teamId="t-1" onOpenProjects={onOpenProjects} />, { wrapper: wrapper() })

    await screen.findByRole('rowgroup', { name: 'Alpha' })
    expect(screen.queryByText(/is running/)).not.toBeInTheDocument()
    expect(screen.queryByText('running')).not.toBeInTheDocument()
  })

  it('offers Edit team for the window only when the reader may edit', async () => {
    const onEditTeam = vi.fn()
    const { unmount } = render(<AchievementView teamId="t-1" onOpenProjects={onOpenProjects} />, { wrapper: wrapper() })
    await screen.findByRole('rowgroup', { name: 'Alpha' })
    expect(screen.queryByRole('button', { name: 'Edit team' })).not.toBeInTheDocument()
    unmount()

    render(<AchievementView teamId="t-1" onOpenProjects={onOpenProjects} onEditTeam={onEditTeam} />, { wrapper: wrapper() })
    await userEvent.click(await screen.findByRole('button', { name: 'Edit team' }))
    expect(onEditTeam).toHaveBeenCalled()
  })

  it('names a manual project left out of the PD total and keeps its rows', async () => {
    serve(report({ projects: [alpha(), beta()] }))
    render(<AchievementView teamId="t-1" onOpenProjects={onOpenProjects} />, { wrapper: wrapper() })

    await screen.findByRole('rowgroup', { name: 'Beta' })
    expect(screen.getByRole('rowgroup', { name: 'Team' })).toBeInTheDocument()
    expect(screen.getByText(/Not in the PD total: Beta/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Set a factor in Projects' }))
    expect(onOpenProjects).toHaveBeenCalled()
  })

  it('shows no team block, and says why, when every project is manual', async () => {
    serve(
      report({
        projects: [beta()],
        team: {
          achieved_pd: [null, null],
          available_pd: [24, null],
          realised: [null, null],
          effort_pd: [null, null],
          realised_of_effort: [null, null],
        },
      }),
    )
    render(<AchievementView teamId="t-1" onOpenProjects={onOpenProjects} />, { wrapper: wrapper() })

    await screen.findByRole('rowgroup', { name: 'Beta' })
    expect(screen.queryByRole('rowgroup', { name: 'Team' })).not.toBeInTheDocument()
    expect(screen.getByText(/No team total in person-days: every project here is/)).toBeInTheDocument()
    expect(screen.queryByText(/Not in the PD total/)).not.toBeInTheDocument()
  })

  it('shows the §5.5 footers only when they have something to say', async () => {
    render(<AchievementView teamId="t-1" onOpenProjects={onOpenProjects} />, { wrapper: wrapper() })
    await screen.findByRole('rowgroup', { name: 'Alpha' })
    expect(screen.queryByText(/Outside the calendar/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Done but undated/)).not.toBeInTheDocument()
    expect(screen.queryByText(/No done State/)).not.toBeInTheDocument()
  })

  it('lists points outside the calendar, undated done items and missing done States', async () => {
    serve(
      report({
        projects: [
          alpha({ outside_calendar_points: 3, done_undated_count: 12 }),
          beta({ done_undated_count: 1, item_types_without_done_state: ['bug'] }),
        ],
      }),
    )
    render(<AchievementView teamId="t-1" onOpenProjects={onOpenProjects} />, { wrapper: wrapper() })

    await screen.findByRole('rowgroup', { name: 'Beta' })
    const outside = screen.getByText(/Outside the calendar/)
    expect(outside).toHaveTextContent('3 pts (Alpha)')
    expect(outside).not.toHaveTextContent('Beta')
    const undated = screen.getByText(/Done but undated/)
    expect(undated).toHaveTextContent('12 items (Alpha), 1 item (Beta)')
    expect(undated).toHaveTextContent(/Closed Date/)
    const noDone = screen.getByText(/No done State/)
    expect(noDone).toHaveTextContent('Beta (bugs)')
    expect(noDone).toHaveTextContent('Edit Project → Manage States')
  })

  it('sends a team with no project to the view that gives it a calendar', async () => {
    serve(report({ has_projects: false, sprints: [], projects: [], team: { achieved_pd: [], available_pd: [], realised: [], effort_pd: [], realised_of_effort: [] } }))
    render(<AchievementView teamId="t-1" onOpenProjects={onOpenProjects} />, { wrapper: wrapper() })

    expect(await screen.findByText(/assign a project to give the team a sprint calendar/i)).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Assign a project' }))
    expect(onOpenProjects).toHaveBeenCalled()
  })

  it('says so when the report cannot be read', async () => {
    mockApi.get.mockRejectedValue(new Error('boom'))
    render(<AchievementView teamId="t-1" onOpenProjects={onOpenProjects} />, { wrapper: wrapper() })

    expect(await screen.findByRole('alert')).toHaveTextContent(/could not be loaded/)
  })

  it('shows a loading line while the report is computed', () => {
    mockApi.get.mockReturnValue(new Promise(() => {}))
    render(<AchievementView teamId="t-1" onOpenProjects={onOpenProjects} />, { wrapper: wrapper() })

    expect(screen.getByText('Computing achievement…')).toBeInTheDocument()
  })

  it('pages through the sprint window six columns at a time', async () => {
    const many = Array.from({ length: 8 }, (_, i) =>
      sprint({
        sprint_id: `s-${i + 1}`,
        sprint_number: i + 1,
        label: `Q3-2026.${i + 1}`,
        start_date: `2026-0${7 + Math.floor(i / 2)}-0${1 + (i % 2) * 5}`,
        end_date: `2026-0${7 + Math.floor(i / 2)}-0${4 + (i % 2) * 5}`,
      }),
    )
    const eight = <T,>(value: T) => Array.from({ length: 8 }, () => value)
    serve(
      report({
        sprints: many,
        projects: [
          alpha({
            effort: eight(1),
            committed: eight(1),
            achieved: eight(null),
            pd_given: eight(1),
          }),
        ],
        team: {
          achieved_pd: eight(null),
          available_pd: eight(1),
          realised: eight(null),
          effort_pd: eight(null),
          realised_of_effort: eight(null),
        },
      }),
    )
    render(<AchievementView teamId="t-1" onOpenProjects={onOpenProjects} />, { wrapper: wrapper() })

    await screen.findByRole('columnheader', { name: /Q3-2026\.6/ })
    expect(screen.queryByRole('columnheader', { name: /Q3-2026\.7/ })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Later sprints' }))
    expect(screen.getByRole('columnheader', { name: /Q3-2026\.8/ })).toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: /^Q3-2026\.1 / })).not.toBeInTheDocument()
  })
})

// plan-test-cadence.md F3: a team spans projects, so it names their increments by
// name and never by one project's word for them, nor by "PI" (ADR 0026, rule 6).
describe('AchievementView — a team serving a Quarter project and a PI project', () => {
  it('shows no project’s word for its increments, and no "PI"', async () => {
    mockApi.get.mockImplementation((url: string) => {
      if (url.endsWith('/achievement')) {
        return Promise.resolve({
          data: report({
            sprints: [
              sprint({ pi_name: 'Q3-2026', label: 'Q3-2026.1' }),
              sprint({ sprint_id: 's-2', pi_id: 'pi-2', pi_name: '2026.4', sprint_number: 1, label: '2026.4.1',
                start_date: '2026-07-27', end_date: '2026-08-07' }),
            ],
            projects: [alpha(), beta()],
          }),
          headers: {},
        })
      }
      if (url === '/projects/p-alpha') {
        return Promise.resolve({ data: { ...alphaProject, increment_term: 'Quarter', increment_term_plural: 'Quarters' }, headers: {} })
      }
      return Promise.resolve({ data: { ...alphaProject, system_id: 'p-beta', name: 'Beta' }, headers: {} })
    })
    render(<AchievementView teamId="t-1" onOpenProjects={vi.fn()} />, { wrapper: wrapper() })

    await screen.findByText('Q3-2026.1')
    expect(screen.getByText('2026.4.1')).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/\b(PIs?|Quarters?)\b/)
  })
})
