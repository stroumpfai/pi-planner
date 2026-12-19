import { vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { CreatePIModal } from '../CreatePIModal'
import { useCreatePI } from '@/hooks/usePIs'
import { useProject } from '@/hooks/useProjects'

vi.mock('@/hooks/usePIs')
vi.mock('@/hooks/useProjects')

function projectWithSprints(sprints_per_increment: number, sprint_length_weeks: number | null = null) {
  vi.mocked(useProject).mockReturnValue({
    data: { system_id: 'p-1', sprints_per_increment, sprint_length_weeks },
  } as unknown as ReturnType<typeof useProject>)
}

const makeWrapper = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  )
}

const mutateAsync = vi.fn()
const onClose = vi.fn()
const defaultProps = { open: true, projectId: 'p-1', onClose }

beforeEach(() => {
  vi.clearAllMocks()
  mutateAsync.mockResolvedValue(undefined)
  vi.mocked(useCreatePI).mockReturnValue({
    mutateAsync, isPending: false,
  } as unknown as ReturnType<typeof useCreatePI>)
  projectWithSprints(5)
})

describe('CreatePIModal', () => {
  it('renders the New PI title and an empty form', () => {
    render(<CreatePIModal {...defaultProps} />, { wrapper: makeWrapper() })
    expect(screen.getByText('New PI')).toBeInTheDocument()
    expect(screen.getByLabelText(/name/i)).toHaveValue('')
    expect(screen.getByLabelText(/start date/i)).toHaveValue('')
    expect(screen.getByLabelText(/end date/i)).toHaveValue('')
  })

  it('requires a name', async () => {
    render(<CreatePIModal {...defaultProps} />, { wrapper: makeWrapper() })
    await userEvent.click(screen.getByRole('button', { name: /create pi/i }))
    expect(await screen.findByText('Name is required')).toBeInTheDocument()
    expect(mutateAsync).not.toHaveBeenCalled()
  })

  it('sends blank optional fields as null', async () => {
    render(<CreatePIModal {...defaultProps} />, { wrapper: makeWrapper() })
    await userEvent.type(screen.getByLabelText(/name/i), 'Q2-2026')
    await userEvent.click(screen.getByRole('button', { name: /create pi/i }))

    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({
        name: 'Q2-2026',
        description: null,
        start_date: null,
        end_date: null,
        sprint_count: 5,
        generate_sprint_dates: true,
      }),
    )
    expect(onClose).toHaveBeenCalled()
  })

  it('converts both dd.mm.yyyy dates to ISO', async () => {
    render(<CreatePIModal {...defaultProps} />, { wrapper: makeWrapper() })

    await userEvent.type(screen.getByLabelText(/name/i), 'Q2-2026')
    await userEvent.type(screen.getByLabelText(/description/i), 'Second increment')
    await userEvent.type(screen.getByLabelText(/start date/i), '01.04.2026')
    await userEvent.type(screen.getByLabelText(/end date/i), '30.06.2026')
    await userEvent.tab()   // DateInput emits on blur
    await userEvent.click(screen.getByRole('button', { name: /create pi/i }))

    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({
        name: 'Q2-2026',
        description: 'Second increment',
        start_date: '2026-04-01',
        end_date: '2026-06-30',
        sprint_count: 5,
        generate_sprint_dates: true,
      }),
    )
  })

  it('shows the single-in-progress message on ACTIVE_PI_EXISTS and stays open', async () => {
    mutateAsync.mockRejectedValue({
      response: { data: { detail: { error: 'ACTIVE_PI_EXISTS' } } },
    })
    render(<CreatePIModal {...defaultProps} />, { wrapper: makeWrapper() })

    await userEvent.type(screen.getByLabelText(/name/i), 'Q2-2026')
    await userEvent.click(screen.getByRole('button', { name: /create pi/i }))

    expect(await screen.findByText(/close the current in progress pi/i)).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('swallows an unrecognised error without closing or showing the PI-state message', async () => {
    mutateAsync.mockRejectedValue({ response: { status: 500, data: {} } })
    render(<CreatePIModal {...defaultProps} />, { wrapper: makeWrapper() })

    await userEvent.type(screen.getByLabelText(/name/i), 'Q2-2026')
    await userEvent.click(screen.getByRole('button', { name: /create pi/i }))

    await waitFor(() => expect(mutateAsync).toHaveBeenCalled())
    expect(screen.queryByText(/close the current in progress pi/i)).not.toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('Cancel closes without creating', async () => {
    render(<CreatePIModal {...defaultProps} />, { wrapper: makeWrapper() })
    await userEvent.type(screen.getByLabelText(/name/i), 'Q2-2026')
    await userEvent.click(screen.getByRole('button', { name: /cancel/i }))
    await userEvent.click(screen.getByRole('button', { name: 'Discard' }))
    expect(onClose).toHaveBeenCalled()
    expect(mutateAsync).not.toHaveBeenCalled()
  })

  it('clears the form so a reopened modal starts blank', async () => {
    const { rerender } = render(<CreatePIModal {...defaultProps} />, { wrapper: makeWrapper() })
    await userEvent.type(screen.getByLabelText(/name/i), 'Scratch')
    await userEvent.click(screen.getByRole('button', { name: /cancel/i }))
    await userEvent.click(screen.getByRole('button', { name: 'Discard' }))

    rerender(<CreatePIModal {...defaultProps} open={false} />)
    rerender(<CreatePIModal {...defaultProps} open />)

    expect(screen.getByLabelText(/name/i)).toHaveValue('')
  })
})

describe('CreatePIModal sprint count', () => {
  it('is prefilled from the project and sent with the PI', async () => {
    projectWithSprints(6)
    render(<CreatePIModal {...defaultProps} />, { wrapper: makeWrapper() })
    expect(screen.getByLabelText(/^sprints$/i)).toHaveValue(6)
    expect(screen.getByText(/project’s default is 6/i)).toBeInTheDocument()

    await userEvent.type(screen.getByLabelText(/name/i), 'Q3')
    await userEvent.click(screen.getByRole('button', { name: /create pi/i }))
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ sprint_count: 6 })))
  })

  it('can be changed for this PI', async () => {
    render(<CreatePIModal {...defaultProps} />, { wrapper: makeWrapper() })
    await userEvent.type(screen.getByLabelText(/name/i), 'Semester')
    await userEvent.clear(screen.getByLabelText(/^sprints$/i))
    await userEvent.type(screen.getByLabelText(/^sprints$/i), '13')
    await userEvent.click(screen.getByRole('button', { name: /create pi/i }))
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ sprint_count: 13 })))
  })

  it('refuses a count outside 1 to 26', async () => {
    render(<CreatePIModal {...defaultProps} />, { wrapper: makeWrapper() })
    await userEvent.type(screen.getByLabelText(/name/i), 'Too long')
    await userEvent.clear(screen.getByLabelText(/^sprints$/i))
    await userEvent.type(screen.getByLabelText(/^sprints$/i), '27')
    await userEvent.click(screen.getByRole('button', { name: /create pi/i }))
    expect(await screen.findByText('A PI has 1 to 26 sprints')).toBeInTheDocument()
    expect(mutateAsync).not.toHaveBeenCalled()
  })
})

describe('CreatePIModal sprint dates (D5)', () => {
  async function typeDates(start: string, end?: string) {
    await userEvent.type(screen.getByLabelText(/start date/i), start)
    if (end) await userEvent.type(screen.getByLabelText(/end date/i), end)
    await userEvent.tab()
  }

  it('offers nothing without a project sprint length', () => {
    render(<CreatePIModal {...defaultProps} />, { wrapper: makeWrapper() })
    expect(screen.queryByLabelText(/fill in sprint dates/i)).not.toBeInTheDocument()
  })

  it('previews the sprint dates and the end date they give', async () => {
    projectWithSprints(3, 2)
    render(<CreatePIModal {...defaultProps} />, { wrapper: makeWrapper() })
    expect(screen.getByLabelText(/fill in sprint dates \(2 weeks each\)/i)).toBeChecked()
    expect(screen.getByText(/give a start date/i)).toBeInTheDocument()

    await typeDates('04.01.2027')
    const rows = screen.getAllByRole('listitem').map((li) => li.textContent)
    expect(rows).toEqual([
      'Sprint 104.01.2027 – 17.01.2027',
      'Sprint 218.01.2027 – 31.01.2027',
      'Sprint 301.02.2027 – 14.02.2027',
    ])
    expect(screen.getByText('The PI will end on 14.02.2027, with its last sprint.')).toBeInTheDocument()
  })

  it('names a mismatched end date rather than changing it', async () => {
    projectWithSprints(2, 2)
    render(<CreatePIModal {...defaultProps} />, { wrapper: makeWrapper() })
    await typeDates('04.01.2027', '29.01.2027')
    expect(screen.getByRole('status')).toHaveTextContent(
      'The last sprint ends on 31.01.2027, not on the PI’s end date (29.01.2027).',
    )
  })

  it('follows a changed sprint count', async () => {
    projectWithSprints(2, 1)
    render(<CreatePIModal {...defaultProps} />, { wrapper: makeWrapper() })
    await typeDates('04.01.2027')
    await userEvent.clear(screen.getByLabelText(/^sprints$/i))
    await userEvent.type(screen.getByLabelText(/^sprints$/i), '4')
    expect(screen.getAllByRole('listitem')).toHaveLength(4)
  })

  it('can be turned off for this PI', async () => {
    projectWithSprints(2, 2)
    render(<CreatePIModal {...defaultProps} />, { wrapper: makeWrapper() })
    await userEvent.type(screen.getByLabelText(/name/i), 'Q1')
    await typeDates('04.01.2027')
    await userEvent.click(screen.getByLabelText(/fill in sprint dates/i))
    expect(screen.queryByRole('list', { name: 'Sprint dates' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /create pi/i }))
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ generate_sprint_dates: false })))
  })

  it('says how to get past a clash with another project of the team', async () => {
    projectWithSprints(2, 2)
    mutateAsync.mockRejectedValue({
      isAxiosError: true,
      response: { status: 409, data: { detail: { error: 'SPRINT_DATES_MISALIGNED', message: 'Sprint 1 of Q1 runs 04.01.–17.01.2027.' } } },
    })
    render(<CreatePIModal {...defaultProps} />, { wrapper: makeWrapper() })
    await userEvent.type(screen.getByLabelText(/name/i), 'Q1')
    await typeDates('04.01.2027')
    await userEvent.click(screen.getByRole('button', { name: /create pi/i }))
    expect(await screen.findByText(/Sprint 1 of Q1 runs .* Untick “Fill in sprint dates”/)).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })
})
