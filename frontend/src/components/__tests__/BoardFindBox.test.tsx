import { vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { BoardFindBox } from '../BoardFindBox'

const setup = (props: Partial<React.ComponentProps<typeof BoardFindBox>> = {}) => {
  const onQueryChange = vi.fn()
  const onStep = vi.fn()
  render(
    <BoardFindBox query="auth" onQueryChange={onQueryChange} matchCount={3} activeIndex={0} onStep={onStep} {...props} />,
  )
  return { onQueryChange, onStep, input: screen.getByRole('searchbox', { name: /find a feature/i }) }
}

describe('BoardFindBox', () => {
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

  it('clears on Escape', async () => {
    const { input, onQueryChange } = setup()
    await userEvent.type(input, '{Escape}')
    expect(onQueryChange).toHaveBeenLastCalledWith('')
  })

  it('shows no count and no steps before anything is typed', () => {
    setup({ query: '', matchCount: 0, activeIndex: -1 })
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
    expect(screen.queryByRole('button', { name: 'Next match' })).not.toBeInTheDocument()
  })
})
