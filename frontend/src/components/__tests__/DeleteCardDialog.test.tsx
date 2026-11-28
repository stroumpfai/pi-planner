import { vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { DeleteCardDialog } from '../DeleteCardDialog'

const story = { label: '[150746] Operative Stats', isGroup: false, stories: [{ id: 'p-1', label: '[150746] Operative Stats' }] }
const group = {
  label: 'Reporting v2',
  isGroup: true,
  stories: [
    { id: 'p-2', label: '[150747] Export hours per member as CSV' },
    { id: 'p-3', label: '[150748] Filter stats by team' },
  ],
}

describe('DeleteCardDialog', () => {
  it('names a lone story and says the delete is permanent', () => {
    render(<DeleteCardDialog target={story} onConfirm={vi.fn()} onCancel={vi.fn()} />)
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('Delete [150746] Operative Stats?')).toBeInTheDocument()
    expect(within(dialog).getByText('Permanent. There is no trash and no undo.')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Delete story' })).toBeInTheDocument()
  })

  it('for a group, lists every story and counts them on the button', () => {
    render(<DeleteCardDialog target={group} onConfirm={vi.fn()} onCancel={vi.fn()} />)
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('Delete "Reporting v2" and its 2 stories?')).toBeInTheDocument()
    expect(within(dialog).getByText('[150747] Export hours per member as CSV')).toBeInTheDocument()
    expect(within(dialog).getByText('[150748] Filter stats by team')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Delete 2 stories' })).toBeInTheDocument()
  })

  it('starts on Cancel, so Enter never deletes', async () => {
    const onConfirm = vi.fn()
    const onCancel = vi.fn()
    render(<DeleteCardDialog target={group} onConfirm={onConfirm} onCancel={onCancel} />)
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    expect(onConfirm).not.toHaveBeenCalled()
    expect(onCancel).toHaveBeenCalled()
  })

  it('confirms only from the delete button', async () => {
    const onConfirm = vi.fn()
    render(<DeleteCardDialog target={story} onConfirm={onConfirm} onCancel={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Delete story' }))
    expect(onConfirm).toHaveBeenCalledOnce()
  })

  it('renders nothing without a target', () => {
    render(<DeleteCardDialog target={null} onConfirm={vi.fn()} onCancel={vi.fn()} />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})
