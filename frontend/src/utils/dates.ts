/**
 * The app's one way of writing a date for people: dd.mm.yyyy, from an ISO date
 * (YYYY-MM-DD). Returns '?' for null/undefined. Date fields, labels, tooltips and
 * the backend's reports and exports (app/services/date_format.py) all read alike.
 */
export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '?'
  const [y, m, d] = iso.slice(0, 10).split('-')
  return `${d}.${m}.${y}`
}

/** A sprint's days without the year, "06.04.–17.04.", as the sprint headers show them; "—" when either is missing. */
export function fmtDayRange(start: string | null | undefined, end: string | null | undefined): string {
  if (!start || !end) return '—'
  const dayMonth = (iso: string) => {
    const [, m, d] = iso.split('-')
    return `${d}.${m}.`
  }
  return `${dayMonth(start)}–${dayMonth(end)}`
}

/** Convert ISO date (YYYY-MM-DD) to dd.mm.yyyy for date input fields. Returns '' for null/undefined. */
export function toInputDate(iso: string | null | undefined): string {
  if (!iso) return ''
  const [y, m, d] = iso.split('-')
  return `${d}.${m}.${y}`
}

export type ParsedInputDate = { iso: string } | { error: string }

const pad2 = (n: number) => String(n).padStart(2, '0')

/**
 * Parse what a user typed into a date field: `d.m.yy`, `dd.mm.yy`, `d.m.yyyy` or
 * `dd.mm.yyyy`, dots only. A two-digit year is 20yy. Blank gives `{ iso: '' }`;
 * anything else that is not a real calendar date gives an `error` to show.
 */
export function parseInputDate(text: string | null | undefined): ParsedInputDate {
  const t = (text ?? '').trim()
  if (!t) return { iso: '' }
  const match = /^(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})$/.exec(t)
  if (!match) return { error: 'Use dd.mm.yy or dd.mm.yyyy, e.g. 5.3.26' }
  const day = Number(match[1])
  const month = Number(match[2])
  const year = match[3].length === 2 ? 2000 + Number(match[3]) : Number(match[3])
  const dt = new Date(Date.UTC(year, month - 1, day))
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) {
    return { error: `${pad2(day)}.${pad2(month)}.${year} is not a real date` }
  }
  return { iso: `${year}-${pad2(month)}-${pad2(day)}` }
}

/** Parse a date field's text (see `parseInputDate`) to ISO YYYY-MM-DD. Returns null for empty or invalid values. */
export function fromInputDate(dmy: string | null | undefined): string | null {
  const parsed = parseInputDate(dmy)
  return 'iso' in parsed && parsed.iso ? parsed.iso : null
}

/** An ISO date as a local-midnight `Date`, the form date pickers work in. */
export function isoToLocalDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d)
}

/** A `Date`'s local calendar day as ISO YYYY-MM-DD. */
export function localDateToIso(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

/** An ISO datetime as the viewer's local "05.03.2026 16:05". Returns `fallback` for null/undefined/empty. */
export function fmtDateTime(iso: string | null | undefined, fallback = '—'): string {
  if (!iso) return fallback
  const d = new Date(iso)
  return `${localDateToIso(d).split('-').reverse().join('.')} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

/** An ISO datetime's local calendar day as dd.mm.yyyy, for when the time doesn't matter. */
export function fmtLocalDate(iso: string | null | undefined, fallback = '—'): string {
  if (!iso) return fallback
  return fmtDate(localDateToIso(new Date(iso)))
}

/** An ISO datetime's local time of day, "16:05". */
export function fmtTime(iso: string): string {
  const d = new Date(iso)
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

/** "16:05" for a moment earlier today, "05.03.2026 16:05" for any other day. */
export function fmtSince(iso: string, now: Date = new Date()): string {
  return new Date(iso).toDateString() === now.toDateString() ? fmtTime(iso) : fmtDateTime(iso)
}
