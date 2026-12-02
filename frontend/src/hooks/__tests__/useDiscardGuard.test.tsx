import { vi } from 'vitest'
import { useEffect, useState } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import * as Dialog from '@radix-ui/react-dialog'
import { useDiscardGuard } from '../useDiscardGuard'

/** A dialog built the way the app's hand-made forms are: state seeded after opening. */
function NoteDialog({ open, onClose, seed = '' }: { open: boolean; onClose: () => void; seed?: string }) {
  const [note, setNote] = useState('')
  // Like an edit dialog filling its fields from props once it is open.
  useEffect(() => {
    if (open) setNote(seed)
  }, [open, seed])
  const guard = useDiscardGuard({ open, onClose, values: { note } })
  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) guard.requestClose() }}>
      <Dialog.Portal>
        <Dialog.Content {...guard.contentProps} aria-describedby={undefined}>
          <Dialog.Title>Edit note</Dialog.Title>
          <textarea aria-label="Note" value={note} onChange={(e) => setNote(e.target.value)} />
          <button type="button" onClick={guard.requestClose}>Cancel</button>
          <button type="button" onClick={onClose}>Save</button>
        </Dialog.Content>
      </Dialog.Portal>
      {guard.confirm}
    </Dialog.Root>
  )
}

const discardQuestion = () => screen.queryByRole('dialog', { name: 'Discard your changes?' })

describe('useDiscardGuard', () => {
  it('closes at once when nothing was entered, even with fields filled from props', async () => {
    const onClose = vi.fn()
    render(<NoteDialog open onClose={onClose} seed="from the server" />)
    await userEvent.click(screen.getByLabelText('Note'))
    await userEvent.keyboard('{Escape}')
    expect(discardQuestion()).not.toBeInTheDocument()
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('asks before Esc throws away what was typed, and keeps it on Keep editing', async () => {
    const onClose = vi.fn()
    render(<NoteDialog open onClose={onClose} />)
    await userEvent.type(screen.getByLabelText('Note'), 'A long description')
    await userEvent.keyboard('{Escape}')

    expect(discardQuestion()).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Keep editing' }))
    expect(discardQuestion()).not.toBeInTheDocument()
    expect(screen.getByLabelText('Note')).toHaveValue('A long description')
    expect(onClose).not.toHaveBeenCalled()
  })

  it('closes on Discard', async () => {
    const onClose = vi.fn()
    render(<NoteDialog open onClose={onClose} />)
    await userEvent.type(screen.getByLabelText('Note'), 'x')
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await userEvent.click(screen.getByRole('button', { name: 'Discard' }))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('counts typing a value back to what it was as unchanged', async () => {
    const onClose = vi.fn()
    render(<NoteDialog open onClose={onClose} />)
    await userEvent.type(screen.getByLabelText('Note'), 'x{Backspace}')
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('never asks about saving', async () => {
    const onClose = vi.fn()
    render(<NoteDialog open onClose={onClose} />)
    await userEvent.type(screen.getByLabelText('Note'), 'x')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(discardQuestion()).not.toBeInTheDocument()
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('starts fresh when the dialog opens again', async () => {
    const onClose = vi.fn()
    const { rerender } = render(<NoteDialog open onClose={onClose} />)
    await userEvent.type(screen.getByLabelText('Note'), 'x')
    rerender(<NoteDialog open={false} onClose={onClose} />)
    rerender(<NoteDialog open onClose={onClose} seed="fresh" />)
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('takes a form library’s isDirty as it is', async () => {
    const onClose = vi.fn()
    function Rhf() {
      const guard = useDiscardGuard({ open: true, onClose, isDirty: true })
      return (
        <>
          <button type="button" onClick={guard.requestClose}>Cancel</button>
          {guard.confirm}
        </>
      )
    }
    render(<Rhf />)
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(discardQuestion()).toBeInTheDocument()
  })
})
