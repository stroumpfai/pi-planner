import { describe, it, expect } from 'vitest'
import { fmtDateTime, fromInputDate, isoToLocalDate, localDateToIso, parseInputDate } from '../dates'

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
  it('formats an ISO datetime as date plus time', () => {
    const formatted = fmtDateTime('2026-08-17T16:05:00+00:00')
    expect(formatted).toContain('2026')
    expect(formatted).toMatch(/\d{1,2}:\d{2}/)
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
