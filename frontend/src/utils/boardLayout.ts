// Column layout of the PI board.
//
// The sprint header, the events row and every swimlane row are separate flex
// rows. For a sprint to sit under its own header, every row must split its width
// the same way, whatever its content. So each sprint column takes the same class:
// an equal share (flex-1 from a zero basis) with an *explicit* minimum width. The
// explicit minimum matters: with the default `min-width: auto` a column can't
// shrink below its content (a long sprint label, an event chip, a card), and rows
// with different content then shrink differently — at 1024 px a Sprint 4 card
// ended up under the Sprint 3 header. When the board is narrower than all
// minimums together, it scrolls sideways instead (see boardMinWidth).

/**
 * Height of the band that heads each panel of a project page: the Views list, the
 * backlog and the PI board's toolbar sit side by side, so their bottom borders must
 * meet in one line. A minimum, not a fixed height: the toolbar wraps on a narrow screen.
 */
export const PANEL_HEADER_HEIGHT = 'min-h-[49px]'

/** Narrowest a sprint column gets; below it the board scrolls horizontally. */
export const SPRINT_COLUMN_MIN = '8rem'

/** Classes for a sprint column, used by every row of the board. */
export const SPRINT_COLUMN =
  'flex-1 basis-0 min-w-[var(--sprint-col-min)] border-r border-white/50 dark:border-white/5 last:border-r-0'

/** Width below which the board scrolls instead of squeezing its columns. */
export function boardMinWidth(sprintCount: number): string {
  return `calc(var(--feature-col-width, 192px) + ${sprintCount} * var(--sprint-col-min))`
}

/** The tint every row gives the column of the sprint that contains today. */
export const CURRENT_SPRINT_TINT = 'bg-blue-500/[0.05] dark:bg-blue-400/[0.06]'

/**
 * Props for one sprint column's cell: its layout class, and the current-sprint tint
 * when it is that column. Lane cells carry `data-current-sprint` so tests can find it.
 */
export function sprintColumnProps(column: number, currentColumn: number | null | undefined) {
  const isCurrent = column === currentColumn
  return {
    className: isCurrent ? `${SPRINT_COLUMN} ${CURRENT_SPRINT_TINT}` : SPRINT_COLUMN,
    'data-current-sprint': isCurrent ? '' : undefined,
  }
}
