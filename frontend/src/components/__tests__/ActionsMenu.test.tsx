import { vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ActionsMenu } from '../ActionsMenu'

describe('ActionsMenu', () => {
  it('names its trigger, lists the actions in order and runs the chosen one', async () => {
    const onEdit = vi.fn()
    const onDelete = vi.fn()
    render(
      <ActionsMenu
        label="Actions for project ISK"
        actions={[
          { label: 'Edit', onSelect: onEdit },
          { label: 'Export', onSelect: vi.fn(), disabled: true },
          { label: 'Delete…', onSelect: onDelete, destructive: true },
        ]}
      />,
    )
    const trigger = screen.getByRole('button', { name: 'Actions for project ISK' })
    expect(trigger).toHaveAttribute('title', 'Actions for project ISK')

    await userEvent.click(trigger)
    const items = await screen.findAllByRole('menuitem')
    expect(items.map((item) => item.textContent)).toEqual(['Edit', 'Export', 'Delete…'])
    expect(items[1]).toHaveAttribute('data-disabled')

    await userEvent.click(items[2])
    expect(onDelete).toHaveBeenCalledTimes(1)
    expect(onEdit).not.toHaveBeenCalled()
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })
})
