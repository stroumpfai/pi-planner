import { FULL_WEEK, dayBefore, describeHalves, type HalfDayMap } from '../workingDays'

const with_ = (patch: Partial<HalfDayMap>): HalfDayMap => ({ ...FULL_WEEK, ...patch })

describe('describeHalves', () => {
  it('collapses a run of whole days into a range', () => {
    expect(describeHalves(FULL_WEEK)).toBe('Mon–Fri')
    expect(describeHalves(with_({ fri_am: false, fri_pm: false }))).toBe('Mon–Thu')
  })

  it('names a day worked in part by its half', () => {
    expect(describeHalves(with_({ fri_pm: false }))).toBe('Mon–Thu, Fri am')
  })

  it('lists days that do not run together', () => {
    expect(
      describeHalves(with_({ mon_am: false, mon_pm: false, wed_am: false, wed_pm: false, fri_am: false, fri_pm: false })),
    ).toBe('Tue, Thu')
  })

  it('says so when nothing is worked', () => {
    const none = Object.fromEntries(Object.keys(FULL_WEEK).map((key) => [key, false])) as HalfDayMap
    expect(describeHalves(none)).toBe('No working days')
  })
})

describe('dayBefore', () => {
  it('crosses month and year boundaries', () => {
    expect(dayBefore('2026-09-01')).toBe('2026-08-31')
    expect(dayBefore('2027-01-01')).toBe('2026-12-31')
    expect(dayBefore('2028-03-01')).toBe('2028-02-29')
  })
})
