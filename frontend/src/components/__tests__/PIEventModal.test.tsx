import { vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { PIEventModal } from '../PIEventModal'
import { useCreatePIEvent, useDeletePIEvent, useUpdatePIEvent } from '@/hooks/usePIEvents'
import type { PIEvent } from '@/types'

vi.mock('@/hooks/usePIEvents')

const makeWrapper = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  )
}

const createMutateAsync = vi.fn()
const updateMutateAsync = vi.fn()
const deleteMutateAsync = vi.fn()

const fakeEvent: PIEvent = {
  system_id: 'ev-1',
  pi_id: 'pi-1',
  name: 'Release v2.0',
  event_date: '2026-03-05',
  color: 'green',
  description: 'Ship to all customers',
  created_at: '2026-01-01T00:00:00Z',
  modified_at: '2026-01-01T00:00:00Z',
}

const onClose = vi.fn()
const defaultProps = { open: true, piId: 'pi-1', onClose }

/** Mock the three mutation hooks; `pending` flips isPending on all of them at once. */
const mockHooks = (pending = false) => {
  vi.mocked(useCreatePIEvent).mockReturnValue({
    mutateAsync: createMutateAsync, isPending: pending,
  } as unknown as ReturnType<typeof useCreatePIEvent>)
  vi.mocked(useUpdatePIEvent).mockReturnValue({
    mutateAsync: updateMutateAsync, isPending: pending,
  } as unknown as ReturnType<typeof useUpdatePIEvent>)
  vi.mocked(useDeletePIEvent).mockReturnValue({
    mutateAsync: deleteMutateAsync, isPending: pending,
  } as unknown as ReturnType<typeof useDeletePIEvent>)
}

beforeEach(() => {
  vi.clearAllMocks()
  createMutateAsync.mockResolvedValue(undefined)
  updateMutateAsync.mockResolvedValue(undefined)
  deleteMutateAsync.mockResolvedValue(undefined)
  mockHooks()
})

describe('PIEventModal', () => {
  it('renders the Add Event title when creating', () => {
    render(<PIEventModal {...defaultProps} />, { wrapper: makeWrapper() })
    expect(screen.getByText('Add Event')).toBeInTheDocument()
  })

  it('renders the Edit Event title and pre-fills the fields when editing', () => {
    render(<PIEventModal {...defaultProps} event={fakeEvent} />, { wrapper: makeWrapper() })
    expect(screen.getByText('Edit Event')).toBeInTheDocument()
    expect(screen.getByLabelText(/name/i)).toHaveValue('Release v2.0')
    expect(screen.getByLabelText(/^date$/i)).toHaveValue('05.03.2026')
    expect(screen.getByRole('radio', { name: 'Green' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByLabelText(/notes/i)).toHaveValue('Ship to all customers')
  })

  it('defaults a new event to blue, with no notes', () => {
    render(<PIEventModal {...defaultProps} />, { wrapper: makeWrapper() })
    expect(screen.getByRole('radio', { name: 'Blue' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getAllByRole('radio', { checked: true })).toHaveLength(1)
    expect(screen.getByLabelText(/notes/i)).toHaveValue('')
    expect(screen.queryByLabelText(/type/i)).not.toBeInTheDocument()
  })

  it('offers the six colours, and arrow keys move the choice', async () => {
    render(<PIEventModal {...defaultProps} />, { wrapper: makeWrapper() })
    const names = screen.getAllByRole('radio').map((r) => r.getAttribute('aria-label'))
    expect(names).toEqual(['Blue', 'Green', 'Orange', 'Red', 'Purple', 'Gray'])

    screen.getByRole('radio', { name: 'Blue' }).focus()
    await userEvent.keyboard('{ArrowLeft}')
    expect(screen.getByRole('radio', { name: 'Gray' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('radio', { name: 'Gray' })).toHaveFocus()
    await userEvent.keyboard('{ArrowRight}{ArrowRight}')
    expect(screen.getByRole('radio', { name: 'Green' })).toHaveAttribute('aria-checked', 'true')
  })

  it('counts the notes against their limit', async () => {
    render(<PIEventModal {...defaultProps} />, { wrapper: makeWrapper() })
    await userEvent.type(screen.getByLabelText(/notes/i), 'Bring the build')
    expect(screen.getByText('15 / 500')).toBeInTheDocument()
    expect(screen.getByLabelText(/notes/i)).toHaveAttribute('maxLength', '500')
  })

  // ── The PI's dates ───────────────────────────────────────────────────────────

  const piRange = { from: '2026-10-05', to: '2026-12-20', label: 'PI 2026.4' }

  it('warns, without blocking, when the date falls outside the PI', async () => {
    render(<PIEventModal {...defaultProps} piRange={piRange} />, { wrapper: makeWrapper() })
    await userEvent.type(screen.getByLabelText(/name/i), 'Late')
    await userEvent.type(screen.getByLabelText(/^date$/i), '15.1.27')
    await userEvent.tab()
    expect(screen.getByText(/Outside PI 2026.4 \(05.10.2026 – 20.12.2026\)/)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /^add$/i }))
    await waitFor(() => expect(createMutateAsync).toHaveBeenCalled())
  })

  it('does not warn for a date inside the PI', async () => {
    render(<PIEventModal {...defaultProps} piRange={piRange} />, { wrapper: makeWrapper() })
    await userEvent.type(screen.getByLabelText(/^date$/i), '1.11.26')
    await userEvent.tab()
    expect(screen.queryByText(/Outside PI/)).not.toBeInTheDocument()
  })

  it('opens the calendar on the PI and names it', async () => {
    render(<PIEventModal {...defaultProps} piRange={{ ...piRange, from: '2031-10-05', to: '2031-12-20' }} />, { wrapper: makeWrapper() })
    await userEvent.click(screen.getByRole('button', { name: 'Open calendar' }))
    expect(screen.getByText('October 2031')).toBeInTheDocument()
    expect(screen.getByText('PI 2026.4')).toBeInTheDocument()
  })

  // ── Validation ───────────────────────────────────────────────────────────────

  it('rejects a blank name without calling the mutation', async () => {
    render(<PIEventModal {...defaultProps} />, { wrapper: makeWrapper() })
    await userEvent.click(screen.getByRole('button', { name: /^add$/i }))
    expect(await screen.findByText('Name is required')).toBeInTheDocument()
    expect(createMutateAsync).not.toHaveBeenCalled()
  })

  it('rejects a whitespace-only name', async () => {
    render(<PIEventModal {...defaultProps} />, { wrapper: makeWrapper() })
    await userEvent.type(screen.getByLabelText(/name/i), '   ')
    await userEvent.click(screen.getByRole('button', { name: /^add$/i }))
    expect(await screen.findByText('Name is required')).toBeInTheDocument()
    expect(createMutateAsync).not.toHaveBeenCalled()
  })

  it('rejects a missing date without calling the mutation', async () => {
    render(<PIEventModal {...defaultProps} />, { wrapper: makeWrapper() })
    await userEvent.type(screen.getByLabelText(/name/i), 'Kickoff')
    await userEvent.click(screen.getByRole('button', { name: /^add$/i }))
    expect(await screen.findByText('Date is required')).toBeInTheDocument()
    expect(createMutateAsync).not.toHaveBeenCalled()
  })

  // ── Create ───────────────────────────────────────────────────────────────────

  it('creates an event with a trimmed name, ISO date, chosen colour and trimmed notes', async () => {
    render(<PIEventModal {...defaultProps} />, { wrapper: makeWrapper() })

    await userEvent.type(screen.getByLabelText(/name/i), '  Kickoff  ')
    await userEvent.type(screen.getByLabelText(/^date$/i), '5.3.26')
    await userEvent.tab()   // DateInput only emits on blur
    await userEvent.click(screen.getByRole('radio', { name: 'Red' }))
    await userEvent.type(screen.getByLabelText(/notes/i), '  Whole team on site  ')
    await userEvent.click(screen.getByRole('button', { name: /^add$/i }))

    await waitFor(() =>
      expect(createMutateAsync).toHaveBeenCalledWith({
        name: 'Kickoff',
        event_date: '2026-03-05',
        color: 'red',
        description: 'Whole team on site',
      }),
    )
    expect(onClose).toHaveBeenCalled()
  })

  it('sends blank notes as null', async () => {
    render(<PIEventModal {...defaultProps} />, { wrapper: makeWrapper() })
    await userEvent.type(screen.getByLabelText(/name/i), 'Kickoff')
    await userEvent.type(screen.getByLabelText(/^date$/i), '05.03.2026')
    await userEvent.tab()
    await userEvent.type(screen.getByLabelText(/notes/i), '   ')
    await userEvent.click(screen.getByRole('button', { name: /^add$/i }))
    await waitFor(() =>
      expect(createMutateAsync).toHaveBeenCalledWith(expect.objectContaining({ color: 'blue', description: null })),
    )
  })

  it('does not save while the date text is invalid', async () => {
    render(<PIEventModal {...defaultProps} event={fakeEvent} />, { wrapper: makeWrapper() })
    await userEvent.clear(screen.getByLabelText(/^date$/i))
    await userEvent.type(screen.getByLabelText(/^date$/i), '31.02.26')
    await userEvent.tab()
    expect(screen.getByText('31.02.2026 is not a real date')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }))
    expect(updateMutateAsync).not.toHaveBeenCalled()
  })

  it('shows a save error and stays open when creating fails', async () => {
    createMutateAsync.mockRejectedValue(new Error('boom'))
    render(<PIEventModal {...defaultProps} />, { wrapper: makeWrapper() })

    await userEvent.type(screen.getByLabelText(/name/i), 'Kickoff')
    await userEvent.type(screen.getByLabelText(/^date$/i), '05.03.2026')
    await userEvent.tab()
    await userEvent.click(screen.getByRole('button', { name: /^add$/i }))

    expect(await screen.findByText('Failed to save event')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  // ── Update ───────────────────────────────────────────────────────────────────

  it('updates an existing event with its system_id and the edited values', async () => {
    render(<PIEventModal {...defaultProps} event={fakeEvent} />, { wrapper: makeWrapper() })

    await userEvent.clear(screen.getByLabelText(/name/i))
    await userEvent.type(screen.getByLabelText(/name/i), 'Release v2.1')
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }))

    await waitFor(() =>
      expect(updateMutateAsync).toHaveBeenCalledWith({
        eventId: 'ev-1',
        body: { name: 'Release v2.1', event_date: '2026-03-05', color: 'green', description: 'Ship to all customers' },
      }),
    )
    expect(onClose).toHaveBeenCalled()
  })

  // ── Delete ───────────────────────────────────────────────────────────────────

  it('has no Delete button when creating', () => {
    render(<PIEventModal {...defaultProps} />, { wrapper: makeWrapper() })
    expect(screen.queryByRole('button', { name: /delete/i })).not.toBeInTheDocument()
  })

  it('requires a second click to confirm a delete', async () => {
    render(<PIEventModal {...defaultProps} event={fakeEvent} />, { wrapper: makeWrapper() })

    await userEvent.click(screen.getByRole('button', { name: /^delete$/i }))
    expect(deleteMutateAsync).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: /confirm delete\?/i })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /confirm delete\?/i }))
    await waitFor(() => expect(deleteMutateAsync).toHaveBeenCalledWith('ev-1'))
    expect(onClose).toHaveBeenCalled()
  })

  it('shows a delete error and stays open when deleting fails', async () => {
    deleteMutateAsync.mockRejectedValue(new Error('boom'))
    render(<PIEventModal {...defaultProps} event={fakeEvent} />, { wrapper: makeWrapper() })

    await userEvent.click(screen.getByRole('button', { name: /^delete$/i }))
    await userEvent.click(screen.getByRole('button', { name: /confirm delete\?/i }))

    expect(await screen.findByText('Failed to delete event')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  // ── Pending and close ────────────────────────────────────────────────────────

  it('disables the actions and shows Saving… while a mutation is pending', () => {
    mockHooks(true)
    render(<PIEventModal {...defaultProps} event={fakeEvent} />, { wrapper: makeWrapper() })
    expect(screen.getByRole('button', { name: /saving…/i })).toBeDisabled()
    expect(screen.getByRole('button', { name: /^delete$/i })).toBeDisabled()
  })

  it('Cancel closes without mutating', async () => {
    render(<PIEventModal {...defaultProps} event={fakeEvent} />, { wrapper: makeWrapper() })
    await userEvent.click(screen.getByRole('button', { name: /cancel/i }))
    expect(onClose).toHaveBeenCalled()
    expect(updateMutateAsync).not.toHaveBeenCalled()
  })

  it('discards edits so a reopened modal shows the stored values again', async () => {
    const { rerender } = render(
      <PIEventModal {...defaultProps} event={fakeEvent} />, { wrapper: makeWrapper() },
    )

    await userEvent.clear(screen.getByLabelText(/name/i))
    await userEvent.type(screen.getByLabelText(/name/i), 'Scratch edit')
    await userEvent.click(screen.getByRole('button', { name: /cancel/i }))

    rerender(<PIEventModal {...defaultProps} open={false} event={fakeEvent} />)
    rerender(<PIEventModal {...defaultProps} open event={fakeEvent} />)

    expect(screen.getByLabelText(/name/i)).toHaveValue('Release v2.0')
  })

  it('re-syncs the fields when a different event is loaded into an open modal', () => {
    const { rerender } = render(
      <PIEventModal {...defaultProps} event={fakeEvent} />, { wrapper: makeWrapper() },
    )
    expect(screen.getByLabelText(/name/i)).toHaveValue('Release v2.0')

    const other: PIEvent = { ...fakeEvent, system_id: 'ev-2', name: 'Pilot start', color: 'purple', description: null }
    rerender(<PIEventModal {...defaultProps} event={other} />)

    expect(screen.getByLabelText(/name/i)).toHaveValue('Pilot start')
    expect(screen.getByRole('radio', { name: 'Purple' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByLabelText(/notes/i)).toHaveValue('')
  })
})
