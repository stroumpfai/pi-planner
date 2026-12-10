/**
 * Figures as the Achievement view and the PI forecast modal print them.
 *
 * Rounded for display only, half-up (spec/achievement-forecast.md §3.1): PD to
 * one decimal, points whole, factors to two decimals. Computations keep the
 * unrounded values.
 */

/** Points as they are, without float noise: 21 reads "21", 2.5 reads "2.5". */
export const fmtPoints = (value: number): string => String(Math.round(value * 100) / 100)

/**
 * `toFixed` rounds the binary value, so 0.125 could read 0.12; the nudge keeps a
 * written .5 going up.
 */
export const halfUp = (decimals: number) => (value: number): string => {
  const scale = 10 ** decimals
  return (Math.round(value * scale + 1e-9) / scale).toFixed(decimals)
}

export const fmtPd = halfUp(1)
export const fmtWhole = halfUp(0)
export const fmtFactor = halfUp(2)
export const fmtPercent = (ratio: number): string => `${halfUp(0)(ratio * 100)}%`
