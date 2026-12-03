import { fmtDate } from '@/utils/dates'

/**
 * The dates a team serves a project between, and the dated allocations inside
 * them (ADR 0020).
 *
 * An assignment with no start has served the project "since ever": its first
 * allocation version is stored at `SINCE_EVER`, a date before any sprint, so an
 * earlier-dated version can never slip in front of it. The UI never shows that
 * date: it says "since ever".
 */
export const SINCE_EVER = '2000-01-01'

export const isSinceEver = (iso: string | null | undefined): boolean => !iso || iso <= SINCE_EVER

/** A version's or a period's start, as the user reads it. */
export const fmtStart = (iso: string | null | undefined): string =>
  isSinceEver(iso) ? 'since ever' : fmtDate(iso)

/** The day after an ISO date, as an ISO date — where the next project starts. */
export function dayAfter(iso: string): string {
  const [year, month, day] = iso.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10)
}

export interface Period {
  readonly active_from?: string | null
  readonly active_to?: string | null
}

/** Whether the team serves the project on *date*. */
export const activeOn = (period: Period, date: string): boolean =>
  (!period.active_from || period.active_from <= date) && (!period.active_to || date <= period.active_to)

/** "01.01.2026 – 31.12.2026", "since ever – open". */
export const periodText = (period: Period): string =>
  `${fmtStart(period.active_from)} – ${period.active_to ? fmtDate(period.active_to) : 'open'}`

/** Where *date* falls against the period: before it starts, inside it, or after it ended. */
export type PeriodPhase = 'upcoming' | 'active' | 'ended'

export function phaseOn(period: Period, date: string): PeriodPhase {
  if (period.active_from && date < period.active_from) return 'upcoming'
  if (period.active_to && date > period.active_to) return 'ended'
  return 'active'
}

/** Whole months from *from* to *to*, rounded: the "ends in 3 months" hint. */
function monthsBetween(from: string, to: string): number {
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000
  return Math.round(days / 30.44)
}

/** A short hint relative to the date on screen: "starts in 3 months", "ended 2 weeks ago". */
export function periodHint(period: Period, date: string): string | null {
  const phase = phaseOn(period, date)
  if (phase === 'upcoming' && period.active_from) return `starts ${inTime(date, period.active_from)}`
  if (phase === 'ended' && period.active_to) return `ended ${agoTime(period.active_to, date)}`
  if (period.active_to && monthsBetween(date, period.active_to) <= 6) {
    return `ends ${inTime(date, period.active_to)}`
  }
  return null
}

function inTime(from: string, to: string): string {
  const months = monthsBetween(from, to)
  if (months >= 1) return `in ${months} month${months === 1 ? '' : 's'}`
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000)
  return days <= 0 ? 'today' : `in ${days} day${days === 1 ? '' : 's'}`
}

function agoTime(from: string, to: string): string {
  const months = monthsBetween(from, to)
  if (months >= 1) return `${months} month${months === 1 ? '' : 's'} ago`
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000)
  return `${days} day${days === 1 ? '' : 's'} ago`
}
