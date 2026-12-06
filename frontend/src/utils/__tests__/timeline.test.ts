import { describe, it, expect } from 'vitest'
import {
  currentSprintColumn,
  datePosition,
  piStatusLabel,
  spanPosition,
  stackMarkers,
} from '../timeline'
import type { Sprint } from '@/types'

const sprint = (index: number, start: string | null, end: string | null): Sprint => ({
  system_id: `s-${index}`,
  pi_id: 'pi-1',
  sprint_index: index,
  available: 10,
  effort: 0,
  start_date: start,
  end_date: end,
  created_at: '2026-01-01T00:00:00Z',
  modified_at: '2026-01-01T00:00:00Z',
})

// PI 8 from the review: five three-week sprints, 14.08 – 26.11.26.
const pi8 = [
  sprint(0, '2026-08-14', '2026-09-03'),
  sprint(1, '2026-09-04', '2026-09-24'),
  sprint(2, '2026-09-25', '2026-10-15'),
  sprint(3, '2026-10-16', '2026-11-05'),
  sprint(4, '2026-11-06', '2026-11-26'),
]

describe('datePosition', () => {
  it('places a day at its sprint column plus how far through the sprint it is', () => {
    // 20.10 is day 5 of 21 in Sprint 4 (column 3): the middle of that day.
    expect(datePosition('2026-10-20', pi8)).toBeCloseTo((3 + 4.5 / 21) / 5)
  })

  it('measures each sprint by its own length, so columns stay aligned', () => {
    const uneven = [sprint(0, '2026-01-01', '2026-01-10'), sprint(1, '2026-01-11', '2026-01-30')]
    // The last day of each sprint ends exactly at its column's right edge.
    expect(datePosition('2026-01-10', uneven, 1)).toBeCloseTo(0.5)
    expect(datePosition('2026-01-30', uneven, 1)).toBeCloseTo(1)
  })

  it('puts the start and end of a day at its edges', () => {
    expect(datePosition('2026-08-14', pi8, 0)).toBe(0)
    expect(datePosition('2026-11-26', pi8, 1)).toBeCloseTo(1)
  })

  it('clamps days before and after the PI to its edges', () => {
    expect(datePosition('2026-07-01', pi8)).toBe(0)
    expect(datePosition('2027-01-01', pi8)).toBe(1)
  })

  it('puts a day between two sprints on the boundary after the earlier one', () => {
    const gap = [sprint(0, '2026-01-01', '2026-01-10'), sprint(1, '2026-01-15', '2026-01-24')]
    expect(datePosition('2026-01-12', gap)).toBe(0.5)
  })

  it('skips undated sprints but keeps their columns', () => {
    const mixed = [sprint(0, null, null), sprint(1, '2026-01-01', '2026-01-10')]
    expect(datePosition('2026-01-01', mixed, 0)).toBe(0.5)
  })

  it('falls back to the first column when no sprint is dated, and is null with no sprints', () => {
    expect(datePosition('2026-01-01', [sprint(0, null, null)])).toBe(0)
    expect(datePosition('2026-01-01', [])).toBeNull()
  })

  it('accepts timestamps as well as dates', () => {
    expect(datePosition('2026-10-20T09:30:00Z', pi8)).toBe(datePosition('2026-10-20', pi8))
  })
})

describe('spanPosition', () => {
  it('spans whole days, from the start of the first to the end of the last', () => {
    const span = spanPosition('2026-11-19', '2026-11-20', pi8)
    expect(span?.left).toBeCloseTo((4 + 13 / 21) / 5)
    expect(span?.width).toBeCloseTo(2 / 21 / 5)
  })

  it('is null for a span that lies entirely outside the PI', () => {
    expect(spanPosition('2027-01-01', '2027-01-02', pi8)).toBeNull()
  })
})

describe('stackMarkers', () => {
  it('keeps markers that do not overlap on one row', () => {
    const { placements, rows } = stackMarkers([{ x: 100, width: 80 }, { x: 300, width: 80 }], 1000)
    expect(rows).toBe(1)
    expect(placements.map((p) => p.row)).toEqual([0, 0])
  })

  it('stacks a marker that would overlap the one before it', () => {
    const { placements, rows } = stackMarkers([{ x: 600, width: 120 }, { x: 640, width: 140 }], 1000)
    expect(rows).toBe(2)
    expect(placements.map((p) => p.row)).toEqual([0, 1])
  })

  it('reuses the first row once a marker clears it', () => {
    const { placements } = stackMarkers(
      [{ x: 100, width: 120 }, { x: 150, width: 120 }, { x: 400, width: 60 }],
      1000,
    )
    expect(placements.map((p) => p.row)).toEqual([0, 1, 0])
  })

  it('returns placements in input order, whatever order the dates are in', () => {
    const { placements } = stackMarkers([{ x: 640, width: 140 }, { x: 600, width: 120 }], 1000)
    expect(placements.map((p) => p.row)).toEqual([1, 0])
  })

  it('flips a label that would run past the right edge', () => {
    const { placements } = stackMarkers([{ x: 950, width: 120 }], 1000)
    expect(placements[0]).toEqual({ row: 0, left: 835, flip: true })
  })

  it('always reports at least one row', () => {
    expect(stackMarkers([], 1000).rows).toBe(1)
  })
})

describe('currentSprintColumn', () => {
  it('finds the sprint that contains today', () => {
    expect(currentSprintColumn('2026-10-02', pi8)).toBe(2)
    expect(currentSprintColumn('2026-09-04', pi8)).toBe(1)
  })

  it('is null outside the PI', () => {
    expect(currentSprintColumn('2026-11-28', pi8)).toBeNull()
  })
})

describe('piStatusLabel', () => {
  it.each([
    ['2026-11-28', 'Ended'],
    ['2026-08-01', 'Not started'],
  ])('on %s reads "%s"', (today, label) => {
    expect(piStatusLabel(today, pi8)).toBe(label)
  })

  it('says nothing while a sprint runs, between two sprints, or when no sprint is dated', () => {
    expect(piStatusLabel('2026-10-02', pi8)).toBeNull()
    const gap = [sprint(0, '2026-01-01', '2026-01-10'), sprint(1, '2026-01-15', '2026-01-24')]
    expect(piStatusLabel('2026-01-12', gap)).toBeNull()
    expect(piStatusLabel('2026-01-12', [sprint(0, null, null)])).toBeNull()
  })
})
