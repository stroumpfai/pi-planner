import type { PIForecast, PIForecastTeamSprint } from '@/types'

/**
 * The PI forecast modal's figures, from the API's per-sprint lists
 * (spec/pi-plan-baseline.md §2). Pure, so the rules the table rests on are
 * tested without rendering it.
 *
 * Null is never zero: a sum over nothing known is null, and the table prints "—".
 */

export type PlanningSource =
  /** The saved plan: the PI started, or was saved again. */
  | 'saved'
  /** The board as it is: a draft, or a PI in progress that was never saved. */
  | 'live'
  /** A closed PI that was never saved: nothing to show (§7.2). */
  | 'none'

/**
 * Where the PI Planning block reads from. A draft always shows live values, even
 * with a plan saved before it went back to draft (§3.1).
 */
export const planningSource = (data: PIForecast): PlanningSource => {
  if (data.pi_state === 'draft') return 'live'
  if (data.baseline) return 'saved'
  return data.pi_state === 'closed' ? 'none' : 'live'
}

/** The sum of the known values; null when none is known. */
export const sumKnown = (values: readonly (number | null | undefined)[]): number | null => {
  let total: number | null = null
  for (const value of values) {
    if (value !== null && value !== undefined) total = (total ?? 0) + value
  }
  return total
}

/** One field of every team's figures in sprint `index`, summed over the teams. */
const teamTotal = (
  teams: readonly { readonly figures: readonly (PIForecastTeamSprint | null)[] }[],
  index: number,
  field: 'available_pd' | 'forecast',
): number | null => sumKnown(teams.map((team) => team.figures[index]?.[field]))

export interface TeamFigures {
  readonly teamId: string
  readonly teamName: string
  readonly figures: readonly (PIForecastTeamSprint | null)[]
  /**
   * The effort placed for the team per sprint: the items it owns (ADR 0027).
   * Empty for a plan saved before items had owners.
   */
  readonly plan: readonly (number | null)[]
}

export interface PlanningBlock {
  readonly source: PlanningSource
  readonly teams: readonly TeamFigures[]
  readonly plan: readonly (number | null)[]
  /** Σ over teams per sprint: what the plan is loaded against. */
  readonly forecast: readonly (number | null)[]
  readonly available: readonly (number | null)[]
}

const liveTeams = (data: PIForecast): TeamFigures[] =>
  data.teams.map((team) => ({
    teamId: team.team_id, teamName: team.team_name, figures: team.live, plan: team.plan ?? [],
  }))

/** The PI Planning block: saved, live or empty, by `planningSource`. */
export const planningBlock = (data: PIForecast): PlanningBlock => {
  const source = planningSource(data)
  const sprints = data.sprints.length
  let teams: TeamFigures[]
  let plan: (number | null)[]
  if (source === 'saved' && data.baseline) {
    teams = data.baseline.teams.map((team) => ({
      teamId: team.team_id, teamName: team.team_name, figures: team.sprints, plan: team.plan ?? [],
    }))
    plan = data.baseline.plan
  } else if (source === 'live') {
    teams = liveTeams(data)
    plan = data.plan
  } else {
    teams = []
    plan = Array.from({ length: sprints }, () => null)
  }
  const indices = data.sprints.map((_, index) => index)
  return {
    source,
    teams,
    plan,
    forecast: indices.map((index) => teamTotal(teams, index, 'forecast')),
    available: indices.map((index) => teamTotal(teams, index, 'available_pd')),
  }
}

/**
 * The forecast as one team sees it (ADR 0028): its own forecast against the
 * plan and the Done of the items it owns.
 *
 * Narrowing the data rather than teaching every block about a selection keeps
 * one rule for both views — the modal draws whatever it is handed. A plan saved
 * before items had owners holds no part per team, so the team's saved plan is
 * unknown (null), never zero.
 */
export const forTeam = (data: PIForecast, teamId: string): PIForecast => {
  const team = data.teams.find((t) => t.team_id === teamId)
  if (!team) return data
  const unknown = (length: number): null[] => Array.from({ length }, () => null)
  const sprints = data.sprints.length
  const baseline = data.baseline
  const savedTeam = baseline?.teams.find((t) => t.team_id === teamId)
  return {
    ...data,
    teams: [team],
    plan: (team.plan ?? []).length === sprints ? (team.plan ?? []) : unknown(sprints),
    achieved: (team.achieved ?? []).length === sprints ? (team.achieved ?? []) : unknown(sprints),
    unowned_plan: [],
    baseline: baseline
      ? {
          ...baseline,
          teams: savedTeam ? [savedTeam] : [],
          plan: savedTeam && (savedTeam.plan ?? []).length === baseline.plan.length
            ? (savedTeam.plan ?? [])
            : unknown(baseline.plan.length),
        }
      : baseline,
  }
}

/** The live forecast and available PD per sprint, Σ over the teams. */
export const liveTotals = (data: PIForecast) => {
  const teams = liveTeams(data)
  const indices = data.sprints.map((_, index) => index)
  return {
    forecast: indices.map((index) => teamTotal(teams, index, 'forecast')),
    available: indices.map((index) => teamTotal(teams, index, 'available_pd')),
  }
}

/** Plan ÷ Forecast, as a ratio; null when either is unknown or the forecast is not above 0. */
export const load = (plan: number | null, forecast: number | null): number | null =>
  plan === null || forecast === null || forecast <= 0 ? null : plan / forecast

/**
 * The change of a live figure since the plan was saved, in the figure's displayed
 * precision: a difference that rounds to nothing is no change. Null when either
 * side is unknown.
 */
export const change = (
  live: number | null | undefined,
  saved: number | null | undefined,
  decimals: number,
): number | null => {
  if (live === null || live === undefined || saved === null || saved === undefined) return null
  const scale = 10 ** decimals
  const delta = Math.round(live * scale + 1e-9) / scale - Math.round(saved * scale + 1e-9) / scale
  const rounded = Math.round(delta * scale) / scale
  return rounded === 0 ? null : rounded
}

/** A team's share as a cell reads it: `80`, `2 d` or `rest`. */
export const shareText = (figures: PIForecastTeamSprint | null | undefined): string | null => {
  if (!figures) return null
  if (figures.remaining) return 'rest'
  if (figures.share_days !== null && figures.share_days !== undefined) return `${figures.share_days} d`
  return String(figures.share_pct)
}

/** The PI column of a share row: one value, or the range the sprints span. */
export const shareRange = (figures: readonly (PIForecastTeamSprint | null)[]): string | null => {
  const known = figures.filter((f): f is PIForecastTeamSprint => f !== null)
  if (known.length === 0) return null
  const asPercent = known.every((f) => !f.remaining && (f.share_days ?? null) === null)
  if (asPercent) {
    const low = Math.min(...known.map((f) => f.share_pct))
    const high = Math.max(...known.map((f) => f.share_pct))
    return low === high ? String(low) : `${low}–${high}`
  }
  return [...new Set(known.map(shareText))].join(', ')
}

export type BarMode = 'planned' | 'achieved'

/** A closed sprint shows what was done; any other shows what is planned (§2.1). */
export const barMode = (status: PIForecast['sprints'][number]['status']): BarMode =>
  status === 'closed' ? 'achieved' : 'planned'
