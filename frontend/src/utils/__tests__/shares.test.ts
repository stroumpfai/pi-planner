import { describeCounted, fmtDays, formatLoad, formatShare, formatSharesShown, shareFields } from '../shares'

const names: Record<string, string> = { 'm-1': 'Anna', 'm-2': 'Bruno' }
const nameOf = (id: string) => names[id] ?? '…'

describe('shares', () => {
  // The label beside the shown sprints names their shares, not today's (ADR 0020).
  it('names the share the shown sprints use, not the one in force today', () => {
    const today = { share_pct: 100, share_days: null, remaining: false }
    const shown = [{ from_date: '2027-01-04', share_pct: 60, share_days: null, remaining: false }]
    expect(formatSharesShown(shown, today)).toBe('60%')
  })

  it('names each change of share inside the shown sprints, with its date', () => {
    const shown = [
      { from_date: '2027-01-04', share_pct: 100, share_days: null, remaining: false },
      { from_date: '2027-03-01', share_pct: 60, share_days: null, remaining: false },
      { from_date: '2027-04-26', share_pct: 100, share_days: 2, remaining: false },
    ]
    expect(formatSharesShown(shown, { share_pct: 100 })).toBe('100% → 60% from 01.03.2027 → 2 d/wk from 26.04.2027')
  })

  it("falls back to the row's own share when no shown sprint is dated", () => {
    expect(formatSharesShown([], { share_pct: 70 })).toBe('70%')
    expect(formatSharesShown(undefined, { share_pct: 100, remaining: true })).toBe('remaining')
  })

  it('shows a share the way it was entered', () => {
    expect(formatShare(70, null)).toBe('70%')
    expect(formatShare(70, 2)).toBe('2 d/wk')
    expect(formatShare(100, 2.5)).toBe('2.5 d/wk')
  })

  it('writes days without float noise', () => {
    expect(fmtDays(2)).toBe('2')
    expect(fmtDays(4.333)).toBe('4.3')
  })

  it('shows a load as a percentage and in days of the contract', () => {
    expect(
      formatLoad({ member_id: 'm-1', name: 'Anna', share_pct: 119.6, days_per_week: 6, contracted_days: 5 }),
    ).toBe('120% · 6 of 5 d/wk')
  })

  it('sends one unit, never both', () => {
    expect(shareFields('pct', '40')).toEqual({ share_pct: 40 })
    expect(shareFields('days', '2.5')).toEqual({ share_days: 2.5 })
  })

  describe('describeCounted', () => {
    it('says nothing for a whole team at the assignment share', () => {
      expect(describeCounted(true, [], [], nameOf)).toBeNull()
    })

    it('names whoever has a share of their own on a whole-team project', () => {
      expect(describeCounted(true, [], [{ member_id: 'm-1', share_days: 2 }], nameOf)).toBe(
        'whole team · Anna 2 d/wk',
      )
    })

    it('lists a scoped project, with own shares inline', () => {
      expect(
        describeCounted(false, ['m-1', 'm-2'], [{ member_id: 'm-2', share_pct: 40 }], nameOf),
      ).toBe('Anna, Bruno 40%')
    })

    it('says so when a scoped project counts nobody', () => {
      expect(describeCounted(false, [], [], nameOf)).toBe('nobody — no capacity')
    })
  })
})
