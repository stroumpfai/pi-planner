// Where a date sits on the PI board's sprint area, and how "now" relates to the PI.
//
// Sprint columns are all the same width (SPRINT_COLUMN), but sprints need not be the
// same length. So a date's horizontal position is its sprint's column plus how far
// through that sprint it falls — never a straight line across the PI's calendar,
// which would put a marker under the wrong column as soon as two sprints differ.
// Positions are fractions of the sprint area: 0 is the left edge of the first
// column, 1 the right edge of the last. The timeline markers, the holiday bands, the
// event lines and the current-sprint tint all share this one coordinate system.

import type { Sprint } from '@/types'

const DAY_MS = 86_400_000

function dayMs(iso: string): number {
  return Date.parse(`${iso.slice(0, 10)}T00:00:00Z`)
}

interface DatedColumn {
  readonly column: number
  readonly start: number
  readonly end: number
}

function datedColumns(sprints: readonly Sprint[]): DatedColumn[] {
  const out: DatedColumn[] = []
  sprints.forEach((s, column) => {
    if (s.start_date && s.end_date) out.push({ column, start: dayMs(s.start_date), end: dayMs(s.end_date) })
  })
  return out
}

/**
 * Where in the sprint area a day falls, as a fraction 0–1. `at` picks the point of
 * the day: 0 its start, 0.5 its middle (a marker), 1 its end (the far edge of a span).
 *
 * A day between two sprints sits on the boundary after the earlier one; a day before
 * or after every sprint clamps to that edge. With no dated sprint there is nothing to
 * measure against, and everything goes to the start of the first column, which is
 * where the old events row put it too. Null only for a PI with no sprints at all.
 */
export function datePosition(iso: string, sprints: readonly Sprint[], at: 0 | 0.5 | 1 = 0.5): number | null {
  const n = sprints.length
  if (n === 0) return null
  const dated = datedColumns(sprints)
  if (dated.length === 0) return 0
  const t = dayMs(iso)
  for (const d of dated) {
    if (t >= d.start && t <= d.end) {
      const days = (d.end - d.start) / DAY_MS + 1
      return (d.column + ((t - d.start) / DAY_MS + at) / days) / n
    }
  }
  if (t < dated[0].start) return dated[0].column / n
  let previous = dated[0]
  for (const d of dated) if (d.end < t) previous = d
  return (previous.column + 1) / n
}

/** The left and right edges of a run of whole days, or null when it has no width. */
export function spanPosition(
  startIso: string,
  endIso: string,
  sprints: readonly Sprint[],
): { left: number; width: number } | null {
  const left = datePosition(startIso, sprints, 0)
  const right = datePosition(endIso, sprints, 1)
  if (left == null || right == null || right <= left) return null
  return { left, width: right - left }
}

export interface MarkerBox {
  /** The marker's anchor point, in px from the left of the timeline. */
  readonly x: number
  /** The rendered width of the marker (diamond and label), in px. */
  readonly width: number
}

export interface MarkerPlacement {
  readonly row: number
  /** Left edge of the marker, in px. */
  readonly left: number
  /** True when the label runs to the left of its diamond, because it would overflow the right edge. */
  readonly flip: boolean
}

/**
 * Lay out timeline markers without overlaps: each goes on the first row where it
 * clears the marker before it by `gap`. A marker whose label would run past the right
 * edge flips its label to the left of the diamond. Results come back in input order.
 *
 * `anchor` is how far the diamond's centre sits from the marker's leading edge.
 */
export function stackMarkers(
  boxes: readonly MarkerBox[],
  containerWidth: number,
  { gap = 8, anchor = 5 }: { gap?: number; anchor?: number } = {},
): { placements: MarkerPlacement[]; rows: number } {
  const order = boxes.map((_, i) => i).sort((a, b) => boxes[a].x - boxes[b].x)
  const rowEnds: number[] = []
  const placements: MarkerPlacement[] = new Array(boxes.length)
  for (const i of order) {
    const { x, width } = boxes[i]
    let left = x - anchor
    let flip = false
    if (left + width > containerWidth) {
      flip = true
      left = x + anchor - width
    }
    left = Math.max(0, left)
    let row = 0
    while (row < rowEnds.length && rowEnds[row] + gap > left) row++
    rowEnds[row] = left + width
    placements[i] = { row, left, flip }
  }
  return { placements, rows: Math.max(1, rowEnds.length) }
}

/** The column of the sprint that contains `todayIso`, or null when today is in no sprint. */
export function currentSprintColumn(todayIso: string, sprints: readonly Sprint[]): number | null {
  const t = dayMs(todayIso)
  const hit = datedColumns(sprints).find((d) => t >= d.start && t <= d.end)
  return hit ? hit.column : null
}

/**
 * The one-line status beside the PI's capacity. Null when there is nothing honest to
 * say: no dated sprint, or today falls in a gap between two sprints.
 */
export function piStatusLabel(todayIso: string, sprints: readonly Sprint[]): string | null {
  const dated = datedColumns(sprints)
  if (dated.length === 0) return null
  const t = dayMs(todayIso)
  const column = currentSprintColumn(todayIso, sprints)
  if (column != null) return `Sprint ${(sprints[column].sprint_index ?? column) + 1} in progress`
  if (t < Math.min(...dated.map((d) => d.start))) return 'Not started'
  if (t > Math.max(...dated.map((d) => d.end))) return 'Ended'
  return null
}
