import { describe, it, expect } from 'vitest'
import { fmtDate, fmtDateTime, fmtDayRange, fmtLocalDate, fmtSince, fmtTime, fromInputDate, isoToLocalDate, localDateToIso, parseInputDate } from '../dates'

describe('fmtDateTime', () => {
  it('returns the default fallback for missing values', () => {
    expect(fmtDateTime(null)).toBe('—')
    expect(fmtDateTime(undefined)).toBe('—')
    expect(fmtDateTime('')).toBe('—')
  })

  it('returns a custom fallback when given one', () => {
    expect(fmtDateTime(null, 'Never')).toBe('Never')
  })

  // The exact wall clock depends on the runner's TZ, so assert the shape rather
  // than the full locale string. The correctness of the UTC offset is pinned by
  // the backend serialization test.
  it('formats an ISO datetime as dd.mm.yyyy HH:MM', () => {
    expect(fmtDateTime('2026-08-17T16:05:00+00:00')).toMatch(/^\d{2}\.08\.2026 \d{2}:05$/)
  })

  it('writes local time, so a local midnight-ish moment keeps its own day', () => {
    const local = new Date(2026, 7, 17, 0, 7)
    expect(fmtDateTime(local.toISOString())).toBe('17.08.2026 00:07')
  })

  it('accepts a Z-suffixed datetime', () => {
    expect(fmtDateTime('2026-08-17T16:05:00Z')).toContain('2026')
  })
})

describe('parseInputDate', () => {
  it.each([
    ['05.03.2026', '2026-03-05'],
    ['5.3.2026', '2026-03-05'],
    ['05.03.26', '2026-03-05'],
    ['5.3.26', '2026-03-05'],
    [' 31.12.99 ', '2099-12-31'],
    ['29.02.2028', '2028-02-29'],
  ])('reads %s as %s', (text, iso) => {
    expect(parseInputDate(text)).toEqual({ iso })
  })

  it('reads blank as an empty date', () => {
    expect(parseInputDate('')).toEqual({ iso: '' })
    expect(parseInputDate('   ')).toEqual({ iso: '' })
    expect(parseInputDate(null)).toEqual({ iso: '' })
  })

  it.each(['31.02.26', '29.02.2026', '00.01.26', '15.13.2026'])('rejects %s as not a real date', (text) => {
    expect(parseInputDate(text)).toEqual({ error: expect.stringMatching(/is not a real date$/) })
  })

  it.each(['march 5', '5/3/26', '5-3-26', '5.3.', '5.3.026', '2026-03-05', '123.1.26'])(
    'rejects %s as an unreadable format',
    (text) => {
      expect(parseInputDate(text)).toEqual({ error: 'Use dd.mm.yy or dd.mm.yyyy, e.g. 5.3.26' })
    },
  )
})

describe('fromInputDate', () => {
  it('returns the ISO date for a valid input and null otherwise', () => {
    expect(fromInputDate('5.3.26')).toBe('2026-03-05')
    expect(fromInputDate('31.02.26')).toBeNull()
    expect(fromInputDate('')).toBeNull()
  })
})

describe('isoToLocalDate / localDateToIso', () => {
  it('round-trips a calendar day through a local Date', () => {
    const d = isoToLocalDate('2026-03-05')
    expect([d.getFullYear(), d.getMonth(), d.getDate()]).toEqual([2026, 2, 5])
    expect(localDateToIso(d)).toBe('2026-03-05')
  })
})

describe('fmtDate', () => {
  it('writes an ISO date as dd.mm.yyyy, and ? when there is none', () => {
    expect(fmtDate('2026-03-05')).toBe('05.03.2026')
    expect(fmtDate(null)).toBe('?')
  })
})

describe('fmtLocalDate', () => {
  it('writes the local day of a datetime, without the time', () => {
    expect(fmtLocalDate(new Date(2026, 10, 3, 23, 30).toISOString())).toBe('03.11.2026')
    expect(fmtLocalDate(null)).toBe('—')
  })
})

describe('fmtDayRange', () => {
  it('drops the year and pads both ends', () => {
    expect(fmtDayRange('2026-04-06', '2026-04-17')).toBe('06.04.–17.04.')
    expect(fmtDayRange('2026-12-28', '2027-01-08')).toBe('28.12.–08.01.')
    expect(fmtDayRange('2026-04-06', null)).toBe('—')
  })
})

describe('fmtTime / fmtSince', () => {
  // Built from local parts, so the test reads the same in any timezone.
  const at = (y: number, mo: number, d: number, h: number, mi: number) => new Date(y, mo - 1, d, h, mi).toISOString()

  it('gives the local time of day', () => {
    expect(fmtTime(at(2026, 12, 2, 9, 5))).toBe('09:05')
  })

  it('gives just the time for earlier today, and the date too for any other day', () => {
    const now = new Date(2026, 11, 2, 15, 0)
    expect(fmtSince(at(2026, 12, 2, 14, 5), now)).toBe('14:05')
    expect(fmtSince(at(2026, 12, 1, 14, 5), now)).toBe('01.12.2026 14:05')
  })
})
