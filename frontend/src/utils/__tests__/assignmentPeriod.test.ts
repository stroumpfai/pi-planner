import { activeOn, dayAfter, fmtStart, periodHint, periodText, phaseOn } from '@/utils/assignmentPeriod'

describe('assignment periods (ADR 0020)', () => {
  const isk = { active_from: '2026-01-01', active_to: '2026-12-31' }

  it('says "since ever" for a period, or a first version, with no start', () => {
    expect(fmtStart(null)).toBe('since ever')
    expect(fmtStart('2000-01-01')).toBe('since ever')
    expect(fmtStart('2026-03-01')).toBe('01.03.2026')
    expect(periodText({ active_from: null, active_to: null })).toBe('since ever – open')
    expect(periodText(isk)).toBe('01.01.2026 – 31.12.2026')
  })

  it('serves a project on both end days and not outside them', () => {
    expect(activeOn(isk, '2026-01-01')).toBe(true)
    expect(activeOn(isk, '2026-12-31')).toBe(true)
    expect(activeOn(isk, '2027-01-01')).toBe(false)
    expect(activeOn({}, '1990-01-01')).toBe(true)
    expect(phaseOn(isk, '2025-12-31')).toBe('upcoming')
    expect(phaseOn(isk, '2027-01-01')).toBe('ended')
  })

  it('starts the next project the day after, across a year end', () => {
    expect(dayAfter('2026-12-31')).toBe('2027-01-01')
    expect(dayAfter('2028-02-28')).toBe('2028-02-29')
  })

  it('hints at a near end and a coming start, and says nothing about a far one', () => {
    expect(periodHint(isk, '2026-10-01')).toBe('ends in 3 months')
    expect(periodHint(isk, '2026-02-01')).toBeNull()
    expect(periodHint({ active_from: '2027-01-01' }, '2026-10-01')).toBe('starts in 3 months')
    expect(periodHint(isk, '2027-03-01')).toBe('ended 2 months ago')
  })
})
