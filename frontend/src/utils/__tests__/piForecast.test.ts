import { describe, expect, it } from 'vitest'
import { barMode, change, forTeam, load, planningBlock, shareRange, shareText, sumKnown } from '@/utils/piForecast'
import type { PIForecast, PIForecastTeamSprint } from '@/types'

const pct = (share_pct: number): PIForecastTeamSprint => ({
  share_pct, share_days: null, remaining: false, available_pd: 10, forecast: 8,
})

describe('piForecast figures', () => {
  it('sums the known values, and nothing known is null, not 0', () => {
    expect(sumKnown([1, null, 2.5, undefined])).toBe(3.5)
    expect(sumKnown([null, undefined])).toBeNull()
    expect(sumKnown([0])).toBe(0)
  })

  it('loads the plan against the forecast only when both are known and the forecast is positive', () => {
    expect(load(45, 42)).toBeCloseTo(1.0714)
    expect(load(null, 42)).toBeNull()
    expect(load(10, null)).toBeNull()
    expect(load(10, 0)).toBeNull()
  })

  it('counts a change only where it shows in the displayed precision', () => {
    expect(change(39, 42, 0)).toBe(-3)
    expect(change(42.4, 42, 0)).toBeNull() // both read 42
    expect(change(40.25, 40.2, 1)).toBeCloseTo(0.1) // 40.3 against 40.2, rounded half-up
    expect(change(null, 42, 0)).toBeNull()
  })

  it('writes a share as a percent, days or the rest', () => {
    expect(shareText(pct(80))).toBe('80')
    expect(shareText({ ...pct(0), share_days: 2 })).toBe('2 d')
    expect(shareText({ ...pct(0), remaining: true })).toBe('rest')
    expect(shareText(null)).toBeNull()
  })

  it('spans the PI column of a share row', () => {
    expect(shareRange([pct(80), pct(80)])).toBe('80')
    expect(shareRange([pct(80), null, pct(70)])).toBe('70–80')
    expect(shareRange([pct(80), { ...pct(0), remaining: true }])).toBe('80, rest')
    expect(shareRange([null])).toBeNull()
  })

  it('shows achieved for a closed sprint and planned otherwise', () => {
    expect(barMode('closed')).toBe('achieved')
    expect(barMode('running')).toBe('planned')
    expect(barMode('future')).toBe('planned')
  })
})

describe('forTeam', () => {
  const two = (): PIForecast => ({
    pi_id: 'pi', project_id: 'p', pi_state: 'in_progress', effort_unit: 'SP', last_csv_import_at: null,
    sprints: [
      { sprint_id: 's1', sprint_number: 1, label: 'Sprint 1', start_date: null, end_date: null, status: 'closed' },
      { sprint_id: 's2', sprint_number: 2, label: 'Sprint 2', start_date: null, end_date: null, status: 'future' },
    ],
    plan: [30, 20],
    achieved: [{ achieved: 25, committed: 20, uncommitted: 5 }, null],
    unowned_plan: [2, null],
    teams: [
      {
        team_id: 'a', team_name: 'Alpha', forecast_sprints: 3, basis: null, live: [pct(50), pct(50)],
        plan: [18, 20], achieved: [{ achieved: 15, committed: 12, uncommitted: 3 }, null],
      },
      {
        team_id: 'b', team_name: 'Beta', forecast_sprints: 3, basis: null, live: [pct(100), null],
        plan: [10, null], achieved: [{ achieved: 10, committed: 8, uncommitted: 2 }, null],
      },
    ],
    baseline: {
      saved_at: '2026-01-01T00:00:00Z', saved_by: null, trigger: 'pi_started', plan: [28, 22],
      teams: [
        { team_id: 'a', team_name: 'Alpha', sprints: [pct(50), pct(50)], plan: [16, 22] },
        { team_id: 'b', team_name: 'Beta', sprints: [pct(100), null], plan: [] },
      ],
    },
  })

  it('narrows the project to one team: its forecast, its plan, its Done', () => {
    const alpha = forTeam(two(), 'a')
    expect(alpha.teams.map((t) => t.team_name)).toEqual(['Alpha'])
    expect(alpha.plan).toEqual([18, 20])
    expect(alpha.achieved[0]?.achieved).toBe(15)
    expect(alpha.unowned_plan).toEqual([])
    const block = planningBlock(alpha)
    expect(block.plan).toEqual([16, 22])
    expect(block.forecast).toEqual([8, 8])
  })

  it('leaves a saved plan unknown for a team it holds no part for, never zero', () => {
    const beta = forTeam(two(), 'b')
    expect(beta.baseline?.plan).toEqual([null, null])
    expect(beta.baseline?.teams.map((t) => t.team_name)).toEqual(['Beta'])
  })

  it('returns the project untouched for a team that does not serve it', () => {
    const data = two()
    expect(forTeam(data, 'zzz')).toBe(data)
  })

  it('carries each team’s plan into the block of the whole project', () => {
    expect(planningBlock(two()).teams.map((t) => t.plan)).toEqual([[16, 22], []])
  })
})
