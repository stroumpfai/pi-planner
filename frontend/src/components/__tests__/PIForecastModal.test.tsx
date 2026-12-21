import { vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { PIForecastModal, sprintsChangedNote } from '../PIForecastModal'
import * as piForecastService from '@/services/piForecast'
import type { PIForecast, PIForecastTeamSprint } from '@/types'

vi.mock('@/services/piForecast')
const mockApi = vi.mocked(piForecastService.piForecastApi)

const team = (pct: number, pd: number, forecast: number | null): PIForecastTeamSprint => ({
  share_pct: pct, share_days: null, remaining: false, available_pd: pd, forecast,
})

/**
 * PI 09 over three sprints, the first closed, the second running, the third ahead.
 * Saved at the start with 40 + 42 + 42 forecast; since then S3's forecast fell to 39
 * and its share from 80 to 70.
 */
const forecast = (overrides: Partial<PIForecast> = {}): PIForecast => ({
  pi_id: 'pi-1',
  project_id: 'proj-1',
  pi_state: 'in_progress',
  effort_unit: 'SP',
  last_csv_import_at: '2026-12-08T14:32:00Z',
  sprints: [
    { sprint_id: 's1', sprint_number: 1, label: 'Sprint 1', start_date: '2026-11-02', end_date: '2026-11-13', status: 'closed' },
    { sprint_id: 's2', sprint_number: 2, label: 'Sprint 2', start_date: '2026-11-16', end_date: '2026-11-27', status: 'running' },
    { sprint_id: 's3', sprint_number: 3, label: 'Sprint 3', start_date: '2026-11-30', end_date: '2026-12-11', status: 'future' },
  ],
  plan: [38, 45, null],
  achieved: [{ achieved: 35, committed: 28, uncommitted: 7 }, null, null],
  teams: [{
    team_id: 'team-1',
    team_name: 'ISK',
    forecast_sprints: 3,
    live: [team(80, 43, 40), team(80, 46, 42), team(70, 40.3, 39)],
    basis: { avg_capacity: 47, avg_velocity: 41, planning_factor: 0.8723 },
  }],
  baseline: {
    saved_at: '2026-11-02T09:00:00Z',
    saved_by: 'alice',
    trigger: 'pi_started',
    plan: [38, 42, 30],
    teams: [{
      team_id: 'team-1',
      team_name: 'ISK',
      sprints: [team(80, 43, 40), team(80, 46, 42), team(80, 44, 42)],
    }],
  },
  ...overrides,
})

function renderModal(data: PIForecast, canEdit = false, onExportPng = vi.fn(), term?: [string, string]) {
  mockApi.get.mockResolvedValue(data)
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  if (term) qc.setQueryData(['projects', 'proj-1'], { system_id: 'proj-1', increment_term: term[0], increment_term_plural: term[1] })
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <PIForecastModal
          open piId="pi-1" projectId="proj-1" piName="PI 09" canEdit={canEdit}
          onExportPng={onExportPng} onClose={vi.fn()}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/** The cells of the row headed `label` in the block titled `block`, PI column last. */
async function row(block: string, label: string): Promise<string[]> {
  const table = await screen.findByRole('table')
  const bodies = within(table).getAllByRole('rowgroup').slice(1) // after the thead
  const body = bodies.find((b) => within(b).queryByRole('rowheader', { name: new RegExp(`^${block}(?! \\[)`) }))
  if (!body) throw new Error(`no block ${block}`)
  const header = within(body).getByRole('rowheader', { name: label })
  const tr = header.closest('tr')
  if (!tr) throw new Error('no row')
  return within(tr).getAllByRole('cell').map((cell) => cell.textContent ?? '')
}

describe('PIForecastModal', () => {
  beforeEach(() => vi.clearAllMocks())

  it('shows the saved plan, with Load against the saved forecast', async () => {
    renderModal(forecast())

    expect(await row('PI Planning', 'Plan [SP]')).toEqual(['38', '42', '30', '110'])
    expect(await row('PI Planning', 'Forecast [SP]')).toEqual(['40', '42', '42', '124'])
    // 38 ÷ 40, 42 ÷ 42, 30 ÷ 42; PI: 110 ÷ 124.
    expect(await row('PI Planning', 'Load [%]')).toEqual(['95%', '100%', '71%', '89%'])
    expect(screen.getByText(/Saved .* · PI started · by alice/)).toBeInTheDocument()
  })

  it('says when sprints were added or removed since the plan was saved', async () => {
    const base = forecast()
    renderModal({ ...base, baseline: { ...base.baseline!, sprints_added: 1, sprints_removed: 2 } })
    expect(await screen.findByText('1 sprint added since, not in the plan · 2 sprints removed since')).toBeInTheDocument()
  })

  it('says nothing about sprints when the PI kept the ones it was saved with', async () => {
    renderModal(forecast())
    await screen.findByText(/Saved .* · PI started/)
    expect(screen.queryByText(/added since|removed since/)).not.toBeInTheDocument()
    expect(sprintsChangedNote(0, 0)).toBeNull()
  })

  it('shows the change of each live figure since the save', async () => {
    renderModal(forecast())

    expect(await row('Forecast', 'Forecast [SP]')).toEqual(['40', '42', '39−3', '121−3'])
    expect(await row('Forecast', 'Available [PD]')).toEqual(['43.0', '46.0', '40.3−3.7', '129.3−3.7'])
    expect(await row('Forecast', 'Share of team [%]')).toEqual(['80', '80', '70', '70–80'])
  })

  it('shows Done for closed sprints only, and the PI column counts only those', async () => {
    renderModal(forecast())

    expect(await row('Done', 'Achieved [SP]')).toEqual(['35', '—', '—', '35'])
    expect(await row('Done', 'Committed [SP]')).toEqual(['28', '—', '—', '28'])
    expect(await row('Done', 'Uncommitted [SP]')).toEqual(['7', '—', '—', '7'])
    expect(screen.getByText(/last CSV import/)).toBeInTheDocument()
  })

  it('reads "—" for a sprint with no plan, never 0', async () => {
    renderModal(forecast({ pi_state: 'draft', baseline: null }))
    expect(await row('PI Planning', 'Plan [SP]')).toEqual(['38', '45', '—', '83'])
    expect(await row('PI Planning', 'Load [%]')).toEqual(['95%', '107%', '—', '69%'])
  })

  it('shows live values while the PI is a draft, even with a plan saved before', async () => {
    renderModal(forecast({ pi_state: 'draft' }))
    expect(await row('PI Planning', 'Plan [SP]')).toEqual(['38', '45', '—', '83'])
    expect(screen.getByText(/saved when the PI starts/)).toBeInTheDocument()
    // Nothing is saved to compare against: no change figures.
    expect(await row('Forecast', 'Forecast [SP]')).toEqual(['40', '42', '39', '121'])
  })

  it('shows "—" in PI Planning for a closed PI that was never saved', async () => {
    renderModal(forecast({ pi_state: 'closed', baseline: null }))
    expect(await row('PI Planning', 'Plan [SP]')).toEqual(['—', '—', '—', '—'])
    expect(screen.getByText('No plan saved')).toBeInTheDocument()
  })

  it('draws achieved bars for a closed sprint and planned bars otherwise', async () => {
    renderModal(forecast())
    await screen.findByRole('table')

    expect(document.querySelectorAll('[data-bar="committed"]')).toHaveLength(1)
    expect(document.querySelectorAll('[data-bar="uncommitted"]')).toHaveLength(1)
    // S2 is planned above its live forecast (45 > 42); S3 has no plan, so no bar.
    const planned = document.querySelectorAll('[data-bar="planned"]')
    expect(planned).toHaveLength(1)
    expect(planned[0]).toHaveAttribute('data-over', 'true')
  })

  it('offers Save plan again only in edit mode on a PI in progress', async () => {
    renderModal(forecast(), false)
    await screen.findByRole('table')
    expect(screen.queryByRole('button', { name: /save plan/i })).not.toBeInTheDocument()
  })

  it('hides Save plan again on a draft, even in edit mode', async () => {
    renderModal(forecast({ pi_state: 'draft' }), true)
    await screen.findByRole('table')
    expect(screen.queryByRole('button', { name: /save plan/i })).not.toBeInTheDocument()
  })

  it('saves the plan again and shows the answer', async () => {
    const resaved = forecast({
      baseline: { ...forecast().baseline!, trigger: 'resaved', plan: [38, 45, null] },
    })
    mockApi.savePlan.mockResolvedValue(resaved)
    renderModal(forecast(), true)

    await userEvent.click(await screen.findByRole('button', { name: 'Save plan again' }))

    await waitFor(() => expect(screen.getByText(/saved again/)).toBeInTheDocument())
    expect(mockApi.savePlan).toHaveBeenCalledWith('pi-1')
    expect(await row('PI Planning', 'Plan [SP]')).toEqual(['38', '45', '—', '83'])
  })

  it('states the forecast basis and links to the team', async () => {
    renderModal(forecast())
    expect(await screen.findByText(/forecast window 3 sprints/)).toBeInTheDocument()
    expect(screen.getByText('0.87 SP/PD')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Change window' })).toHaveAttribute('href', '/teams/team-1/achievement')
    expect(screen.getByRole('link', { name: 'Team Capacity' })).toHaveAttribute('href', '/teams/team-1/capacity')
  })

  it('says the word the project uses for its increments (D6)', async () => {
    renderModal(forecast(), false, vi.fn(), ['Quarter', 'Quarters'])
    expect(await screen.findByText('Quarter forecast')).toBeInTheDocument()
    expect(await row('Quarter Planning', 'Plan [SP]')).toHaveLength(4)
    expect(screen.getByRole('columnheader', { name: /^Quarter\s*Σ/ })).toBeInTheDocument()
  })

  it('says when no team serves the project, and still shows plan and done', async () => {
    renderModal(forecast({ teams: [], baseline: null }))
    expect(await screen.findByText(/No team serves this project, so there is no forecast/)).toBeInTheDocument()
    expect(await row('PI Planning', 'Plan [SP]')).toEqual(['38', '45', '—', '83'])
    expect(await row('Done', 'Achieved [SP]')).toEqual(['35', '—', '—', '35'])
  })

  describe('Export PNG…', () => {
    it('is offered to a reader, and opens the export', async () => {
      const onExportPng = vi.fn()
      renderModal(forecast(), false, onExportPng)
      await userEvent.click(await screen.findByRole('button', { name: 'Export PNG…' }))
      expect(onExportPng).toHaveBeenCalledOnce()
    })

    it('sits just above the Team Capacity link', async () => {
      renderModal(forecast())
      const button = await screen.findByRole('button', { name: 'Export PNG…' })
      const link = screen.getByRole('link', { name: 'Team Capacity' })
      expect(button.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(button.parentElement).toBe(link.parentElement)
    })

    it('is there when no team serves the project', async () => {
      renderModal(forecast({ teams: [], baseline: null }))
      expect(await screen.findByRole('button', { name: 'Export PNG…' })).toBeInTheDocument()
    })
  })

  // ── Several teams: the Show switch (ADR 0028) ──────────────────────────────

  describe('with several teams', () => {
    const several = () => {
      const base = forecast()
      return forecast({
        plan: [38, 45, null],
        unowned_plan: [3, null, null],
        teams: [
          { ...base.teams[0], plan: [20, 30, null], achieved: [{ achieved: 20, committed: 16, uncommitted: 4 }, null, null] },
          {
            team_id: 'team-2', team_name: 'Zeta', forecast_sprints: 3, basis: null,
            live: [team(50, 20, 18), team(50, 20, 18), team(50, 20, 18)],
            plan: [15, 15, null], achieved: [{ achieved: 15, committed: 12, uncommitted: 3 }, null, null],
          },
        ],
        baseline: null,
      })
    }

    it('has no switch on a project one team serves', async () => {
      renderModal(forecast())
      await screen.findByRole('table')
      expect(screen.queryByRole('group', { name: 'Show' })).not.toBeInTheDocument()
    })

    it('opens on all teams: the forecasts summed, the plan split by owner', async () => {
      renderModal(several())

      expect(await screen.findByRole('radio', { name: 'All teams' })).toBeChecked()
      expect(screen.getByRole('heading', { name: 'All teams' })).toBeInTheDocument()
      expect(await row('PI Planning', 'Plan [SP]')).toEqual(['38', '45', '—', '83'])
      expect(await row('PI Planning', '· ISK')).toEqual(['20', '30', '—', '50'])
      expect(await row('PI Planning', '· Zeta')).toEqual(['15', '15', '—', '30'])
      expect(await row('PI Planning', '· No team')).toEqual(['3', '—', '—', '3'])
      // 38 against 40 + 18.
      expect(await row('PI Planning', 'Load [%]')).toEqual(['66%', '75%', '—', '47%'])
      expect(await row('Done', '· Zeta')).toEqual(['15', '—', '—', '15'])
    })

    it('shows one team against the items it owns', async () => {
      renderModal(several())
      await userEvent.click(await screen.findByRole('radio', { name: 'Zeta' }))

      expect(screen.getByRole('heading', { name: 'Zeta' })).toBeInTheDocument()
      expect(await row('PI Planning', 'Plan [SP]')).toEqual(['15', '15', '—', '30'])
      expect(await row('PI Planning', 'Load [%]')).toEqual(['83%', '83%', '—', '56%'])
      expect(await row('Done', 'Achieved [SP]')).toEqual(['15', '—', '—', '15'])
      expect(screen.queryByRole('rowheader', { name: '· ISK' })).not.toBeInTheDocument()

      await userEvent.click(screen.getByRole('radio', { name: 'All teams' }))
      expect(await row('PI Planning', 'Plan [SP]')).toEqual(['38', '45', '—', '83'])
    })
  })
})
