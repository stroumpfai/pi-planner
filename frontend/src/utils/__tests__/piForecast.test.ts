import { describe, expect, it } from 'vitest'
import { barMode, change, load, shareRange, shareText, sumKnown } from '@/utils/piForecast'
import type { PIForecastTeamSprint } from '@/types'

const pct = (share_pct: number): PIForecastTeamSprint => ({
  share_pct, share_days: null, remaining: false, available_pd: 10, forecast: 8,
})

describe('piForecast figures', () => {
  it('sums the known values, and nothing known is null, not 0', () => {
    expect(sumKnown([1, null, 2.5, undefined])).toBe(3.5)
    expect(sumKnown([null, undefined])).toBeNull()
    expect(sumKnown([0])).toBe(0)
  })

  it('loads the plan against the forecast only when both are known and the forecast is positive', () => {
    expect(load(45, 42)).toBeCloseTo(1.0714)
    expect(load(null, 42)).toBeNull()
    expect(load(10, null)).toBeNull()
    expect(load(10, 0)).toBeNull()
  })

  it('counts a change only where it shows in the displayed precision', () => {
    expect(change(39, 42, 0)).toBe(-3)
    expect(change(42.4, 42, 0)).toBeNull() // both read 42
    expect(change(40.25, 40.2, 1)).toBeCloseTo(0.1) // 40.3 against 40.2, rounded half-up
    expect(change(null, 42, 0)).toBeNull()
  })

  it('writes a share as a percent, days or the rest', () => {
    expect(shareText(pct(80))).toBe('80')
    expect(shareText({ ...pct(0), share_days: 2 })).toBe('2 d')
    expect(shareText({ ...pct(0), remaining: true })).toBe('rest')
    expect(shareText(null)).toBeNull()
  })

  it('spans the PI column of a share row', () => {
    expect(shareRange([pct(80), pct(80)])).toBe('80')
    expect(shareRange([pct(80), null, pct(70)])).toBe('70–80')
    expect(shareRange([pct(80), { ...pct(0), remaining: true }])).toBe('80, rest')
    expect(shareRange([null])).toBeNull()
  })

  it('shows achieved for a closed sprint and planned otherwise', () => {
    expect(barMode('closed')).toBe('achieved')
    expect(barMode('running')).toBe('planned')
    expect(barMode('future')).toBe('planned')
  })
})
