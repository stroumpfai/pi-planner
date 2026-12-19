import { sprintDates, weeksLabel } from '../sprintDates'

describe('sprintDates', () => {
  it('runs sprints back to back, each ending the day before the next', () => {
    expect(sprintDates('2027-01-04', 2, 3)).toEqual([
      { start_date: '2027-01-04', end_date: '2027-01-17' },
      { start_date: '2027-01-18', end_date: '2027-01-31' },
      { start_date: '2027-02-01', end_date: '2027-02-14' },
    ])
  })

  it('crosses the year end and a DST change without shifting a day', () => {
    expect(sprintDates('2026-12-14', 3, 2)[1]).toEqual({ start_date: '2027-01-04', end_date: '2027-01-24' })
    expect(sprintDates('2027-03-22', 1, 2)[1]).toEqual({ start_date: '2027-03-29', end_date: '2027-04-04' })
  })

  it('matches the backend on a leap day', () => {
    expect(sprintDates('2028-02-21', 1, 2)[1]).toEqual({ start_date: '2028-02-28', end_date: '2028-03-05' })
  })
})

describe('weeksLabel', () => {
  it('says week or weeks', () => {
    expect(weeksLabel(1)).toBe('1 week')
    expect(weeksLabel(3)).toBe('3 weeks')
  })
})
