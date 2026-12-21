import { fireEvent, render, screen } from '@testing-library/react'
import { ColumnResizeHandle } from '../ColumnResizeHandle'

const LIMITS = { default: 288, min: 192, max: 576 }

function renderHandle(width: number) {
  const onResize = vi.fn()
  render(<ColumnResizeHandle label="Resize test column" width={width} limits={LIMITS} onResize={onResize} />)
  return { onResize, handle: screen.getByRole('button', { name: 'Resize test column' }) }
}

describe('ColumnResizeHandle', () => {
  it('moves the edge 8 px per arrow key', () => {
    const { onResize, handle } = renderHandle(300)
    fireEvent.keyDown(handle, { key: 'ArrowRight' })
    fireEvent.keyDown(handle, { key: 'ArrowLeft' })
    fireEvent.keyDown(handle, { key: 'Enter' })
    expect(onResize.mock.calls).toEqual([[308], [292]])
  })

  it.each([
    ['the maximum', 572, 'ArrowRight', 576],
    ['the minimum', 196, 'ArrowLeft', 192],
  ])('stops at %s', (_case, start, key, expected) => {
    const { onResize, handle } = renderHandle(start)
    fireEvent.keyDown(handle, { key })
    expect(onResize).toHaveBeenLastCalledWith(expected)
  })

  it('follows a drag within the limits, and stops tracking on mouse up', () => {
    const { onResize, handle } = renderHandle(288)
    fireEvent.mouseDown(handle, { clientX: 300 })
    fireEvent.mouseMove(document, { clientX: 350 })
    expect(onResize).toHaveBeenLastCalledWith(338)
    fireEvent.mouseMove(document, { clientX: 0 })
    expect(onResize).toHaveBeenLastCalledWith(192)
    fireEvent.mouseUp(document)
    onResize.mockClear()
    fireEvent.mouseMove(document, { clientX: 400 })
    expect(onResize).not.toHaveBeenCalled()
  })

  it('puts the column back to its default width on a double-click', () => {
    const { onResize, handle } = renderHandle(500)
    fireEvent.doubleClick(handle)
    expect(onResize).toHaveBeenCalledWith(288)
  })
})
