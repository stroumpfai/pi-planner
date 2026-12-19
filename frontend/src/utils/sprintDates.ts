/**
 * Sprint dates from a start date and a sprint length (plan-sprint-cadence.md, D5).
 * Mirrors backend/app/services/sprint_dates.py: sprint k runs from
 * start + k·L to start + (k+1)·L − 1 day, back to back. Used for the New PI
 * preview and Edit PI's "Fill sprint dates"; the server makes the real ones.
 */

export interface SprintDateRange {
  start_date: string // ISO YYYY-MM-DD
  end_date: string
}

/** A sprint is 1 to 6 weeks long; null means no automatic dates. */
export const SPRINT_LENGTH_WEEKS = [1, 2, 3, 4, 5, 6] as const

const DAY_MS = 24 * 60 * 60 * 1000

// Whole UTC days: no local time zone or DST change can shift a date.
function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d) + days * DAY_MS).toISOString().slice(0, 10)
}

/** The dates of `count` back-to-back sprints of `weeks` weeks from `start`. */
export function sprintDates(start: string, weeks: number, count: number): SprintDateRange[] {
  const days = weeks * 7
  return Array.from({ length: count }, (_, k) => ({
    start_date: addDays(start, k * days),
    end_date: addDays(start, (k + 1) * days - 1),
  }))
}

/** "2 weeks", "1 week". */
export function weeksLabel(weeks: number): string {
  return weeks === 1 ? '1 week' : `${weeks} weeks`
}
