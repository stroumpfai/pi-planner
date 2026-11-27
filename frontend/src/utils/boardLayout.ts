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

/** Narrowest a sprint column gets; below it the board scrolls horizontally. */
export const SPRINT_COLUMN_MIN = '8rem'

/** Classes for a sprint column, used by every row of the board. */
export const SPRINT_COLUMN =
  'flex-1 basis-0 min-w-[var(--sprint-col-min)] border-r border-white/50 dark:border-white/5 last:border-r-0'

/** Width below which the board scrolls instead of squeezing its columns. */
export function boardMinWidth(sprintCount: number): string {
  return `calc(var(--feature-col-width, 192px) + ${sprintCount} * var(--sprint-col-min))`
}
