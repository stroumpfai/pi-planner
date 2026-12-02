import { vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { BoardFindBox, BoardFindButton } from '../BoardFindBox'

const setup = (props: Partial<React.ComponentProps<typeof BoardFindBox>> = {}) => {
  const onQueryChange = vi.fn()
  const onStep = vi.fn()
  const onClose = vi.fn()
  render(
    <BoardFindBox
      query="auth"
      onQueryChange={onQueryChange}
      matchCount={3}
      activeIndex={0}
      onStep={onStep}
      onClose={onClose}
      {...props}
    />,
  )
  return { onQueryChange, onStep, onClose, input: screen.getByRole('searchbox', { name: /find a feature/i }) }
}

describe('BoardFindBox', () => {
  it('takes the focus when it opens, so the user can type at once', () => {
    const { input } = setup({ query: '' })
    expect(input).toHaveFocus()
  })

  it('says which match is current, and how many there are', () => {
    setup({ activeIndex: 1 })
    expect(screen.getByRole('status')).toHaveTextContent('2 of 3')
  })

  it('says when nothing matches, and offers no steps', () => {
    setup({ matchCount: 0, activeIndex: -1 })
    expect(screen.getByRole('status')).toHaveTextContent('No matches')
    expect(screen.getByRole('button', { name: 'Next match' })).toBeDisabled()
  })

  it('jumps on with Enter and back with Shift+Enter', async () => {
    const { input, onStep } = setup()
    await userEvent.type(input, '{Enter}')
    await userEvent.type(input, '{Shift>}{Enter}{/Shift}')
    expect(onStep.mock.calls).toEqual([[1], [-1]])
  })

  it('closes on Escape, like the backlog search', async () => {
    const { input, onClose } = setup()
    await userEvent.type(input, '{Escape}')
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('shows no count and no steps before anything is typed', () => {
    setup({ query: '', matchCount: 0, activeIndex: -1 })
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
    expect(screen.queryByRole('button', { name: 'Next match' })).not.toBeInTheDocument()
  })
})

describe('BoardFindButton', () => {
  it('offers the search while closed and closing it while open', async () => {
    const onToggle = vi.fn()
    const { rerender } = render(<BoardFindButton open={false} onToggle={onToggle} />)
    const button = screen.getByRole('button', { name: 'Search the board' })
    expect(button).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(button)
    expect(onToggle).toHaveBeenCalledOnce()

    rerender(<BoardFindButton open onToggle={onToggle} />)
    expect(screen.getByRole('button', { name: 'Close board search' })).toHaveAttribute('aria-expanded', 'true')
  })
})
