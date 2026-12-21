import type { ColumnWidthLimits } from '@/stores/settingsStore'

/** How far one arrow-key press moves the column's edge. */
const KEY_STEP = 8

interface Props {
  /** The accessible name, such as "Resize backlog column". */
  readonly label: string
  readonly width: number
  readonly limits: ColumnWidthLimits
  readonly onResize: (width: number) => void
}

/**
 * The draggable right edge of a column: drag it, or focus it and use ← / →, to
 * resize; double-click puts the column back to its default width. Sits inside a
 * `relative` parent, over that parent's right edge.
 */
export function ColumnResizeHandle({ label, width, limits, onResize }: Props) {
  const clamp = (w: number) => Math.min(limits.max, Math.max(limits.min, w))

  function handleMouseDown(e: React.MouseEvent) {
    e.preventDefault()
    const startX = e.clientX
    const startWidth = width
    function onMove(ev: MouseEvent) {
      onResize(clamp(startWidth + ev.clientX - startX))
    }
    function onUp() {
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
    }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'ArrowRight') onResize(clamp(width + KEY_STEP))
    else if (e.key === 'ArrowLeft') onResize(clamp(width - KEY_STEP))
  }

  return (
    <button
      type="button"
      aria-label={label}
      title="Drag to resize · double-click to reset"
      onMouseDown={handleMouseDown}
      onKeyDown={handleKeyDown}
      onDoubleClick={() => onResize(limits.default)}
      className="absolute right-0 top-0 bottom-0 w-1.5 cursor-col-resize hover:bg-blue-300 transition-colors focus:outline-hidden focus:bg-blue-300 p-0 border-0 bg-transparent"
    />
  )
}
