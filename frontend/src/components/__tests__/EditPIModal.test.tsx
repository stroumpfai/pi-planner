import { vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { EditPIModal } from '../EditPIModal'
import { useUpdatePI } from '@/hooks/usePIs'
import { useProject } from '@/hooks/useProjects'
import { useAddSprint, useSprints } from '@/hooks/useSprints'
import { useTeamCapacityStatus } from '@/hooks/useTeamPush'
import * as pisService from '@/services/pis'
import * as sprintsService from '@/services/sprints'
import type { PI, ProjectPushStatus, Sprint } from '@/types'

vi.mock('@/hooks/usePIs')
vi.mock('@/hooks/useProjects', () => ({ useProject: vi.fn() }))
vi.mock('@/hooks/useSprints')
vi.mock('@/hooks/useTeamPush', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/useTeamPush')>()),
  useTeamCapacityStatus: vi.fn(),
}))
vi.mock('../RemoveLastSprintDialog', () => ({
  RemoveLastSprintDialog: () => <div role="dialog" aria-label="remove sprint dialog" />,
}))
vi.mock('@/services/pis', () => ({
  pisApi: { setIterationPaths: vi.fn() },
}))
vi.mock('@/services/sprints', () => ({
  sprintsApi: { update: vi.fn(), list: vi.fn() },
}))

const makeWrapper = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  )
}

const updateMutateAsync = vi.fn()
const addSprintMutate = vi.fn()

const fakePI: PI = {
  system_id: 'pi-1',
  project_id: 'p-1',
  name: 'Q1-2026',
  description: null,
  state: 'draft',
  start_date: null,
  end_date: null,
  total_effort: 0,
  total_available: 0,
  created_at: '2026-01-01T00:00:00Z',
  modified_at: '2026-01-01T00:00:00Z',
}

const fakeSprint: Sprint = {
  system_id: 's-1',
  pi_id: 'pi-1',
  sprint_index: 0,
  available: 10,
  start_date: null,
  end_date: null,
  effort: 0,
  created_at: '2026-01-01T00:00:00Z',
  modified_at: '2026-01-01T00:00:00Z',
}

const derivedStatus = (over: Partial<ProjectPushStatus> = {}): ProjectPushStatus => ({
  project_id: 'p-1',
  project_name: 'ISK Portal',
  team_id: 't-1',
  team_name: 'Platform',
  share_pct: 70,
  available_source: 'factor',
  stale_sprints: 0,
  last_pushed_at: '2026-04-20T09:30:00Z',
  ...over,
})

/** No team serves this project unless a test says one does. */
const mockPushStatus = (statuses: ProjectPushStatus[] | undefined) =>
  vi.mocked(useTeamCapacityStatus).mockReturnValue({
    data: statuses,
  } as ReturnType<typeof useTeamCapacityStatus>)

const defaultProps = {
  open: true,
  pi: fakePI,
  projectId: 'p-1',
  onClose: vi.fn(),
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(useUpdatePI).mockReturnValue({
    mutateAsync: updateMutateAsync,
    isPending: false,
  } as unknown as ReturnType<typeof useUpdatePI>)
  vi.mocked(useSprints).mockReturnValue({
    data: [fakeSprint],
    isLoading: false,
  } as ReturnType<typeof useSprints>)
  vi.mocked(useAddSprint).mockReturnValue({
    mutate: addSprintMutate,
    isPending: false,
  } as unknown as ReturnType<typeof useAddSprint>)
  vi.mocked(sprintsService.sprintsApi.update).mockResolvedValue(fakeSprint)
  vi.mocked(pisService.pisApi.setIterationPaths).mockResolvedValue({ iteration_path: null, sprints: [] })
  mockPushStatus([])
  mockSprintLength(null)
})

const mockSprintLength = (weeks: number | null) =>
  vi.mocked(useProject).mockReturnValue({
    data: { sprint_length_weeks: weeks },
  } as unknown as ReturnType<typeof useProject>)

describe('EditPIModal', () => {
  it('renders the Edit PI title when open', () => {
    render(<EditPIModal {...defaultProps} />, { wrapper: makeWrapper() })
    expect(screen.getByText('Edit PI')).toBeInTheDocument()
  })

  it('pre-fills the name field with the current PI name', () => {
    render(<EditPIModal {...defaultProps} />, { wrapper: makeWrapper() })
    expect(screen.getByRole('textbox', { name: /name/i })).toHaveValue('Q1-2026')
  })

  it('renders sprint rows when sprints data is available', async () => {
    render(<EditPIModal {...defaultProps} />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getByText('Sprint 1')).toBeInTheDocument())
  })

  it('Save calls updatePI.mutateAsync with the modified name', async () => {
    updateMutateAsync.mockResolvedValue(fakePI)
    render(<EditPIModal {...defaultProps} />, { wrapper: makeWrapper() })
    const nameInput = screen.getByRole('textbox', { name: /name/i })
    await userEvent.clear(nameInput)
    await userEvent.type(nameInput, 'Q2-2026')
    await userEvent.click(screen.getByRole('button', { name: /save/i }))
    await waitFor(() =>
      expect(updateMutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({ piId: 'pi-1', body: expect.objectContaining({ name: 'Q2-2026' }) }),
      ),
    )
  })

  it('Save calls sprintsApi.update for each sprint', async () => {
    updateMutateAsync.mockResolvedValue(fakePI)
    render(<EditPIModal {...defaultProps} />, { wrapper: makeWrapper() })
    await waitFor(() => screen.getByText('Sprint 1'))
    await userEvent.click(screen.getByRole('button', { name: /save/i }))
    await waitFor(() =>
      expect(sprintsService.sprintsApi.update).toHaveBeenCalledWith(
        's-1',
        expect.objectContaining({ available: 10 }),
      ),
    )
  })

  it('Cancel button calls onClose', async () => {
    const onClose = vi.fn()
    render(<EditPIModal {...defaultProps} onClose={onClose} />, { wrapper: makeWrapper() })
    await userEvent.click(screen.getByRole('button', { name: /cancel/i }))
    expect(onClose).toHaveBeenCalled()
  })

  describe('when a team derives the project’s Available (§6.4)', () => {
    it('saves the dates without sending Available, which the API refuses', async () => {
      mockPushStatus([derivedStatus()])
      updateMutateAsync.mockResolvedValue(fakePI)
      render(<EditPIModal {...defaultProps} />, { wrapper: makeWrapper() })
      await waitFor(() => screen.getByText('Sprint 1'))

      await userEvent.click(screen.getByRole('button', { name: /save/i }))

      await waitFor(() => expect(sprintsService.sprintsApi.update).toHaveBeenCalled())
      const body = vi.mocked(sprintsService.sprintsApi.update).mock.calls[0][1]
      expect(body).not.toHaveProperty('available')
      expect(body).toMatchObject({ start_date: null, end_date: null })
    })

    it('shows Available read-only, and says which team owns it', async () => {
      mockPushStatus([derivedStatus()])
      render(<EditPIModal {...defaultProps} />, { wrapper: makeWrapper() })
      await waitFor(() => screen.getByText('Sprint 1'))

      expect(screen.getByRole('spinbutton')).toHaveAttribute('readonly')
      expect(screen.getByText(/derived from team Platform/i)).toBeInTheDocument()
    })

    it('still sends Available when the project is manual', async () => {
      mockPushStatus([derivedStatus({ available_source: 'manual' })])
      updateMutateAsync.mockResolvedValue(fakePI)
      render(<EditPIModal {...defaultProps} />, { wrapper: makeWrapper() })
      await waitFor(() => screen.getByText('Sprint 1'))

      await userEvent.click(screen.getByRole('button', { name: /save/i }))

      await waitFor(() =>
        expect(sprintsService.sprintsApi.update).toHaveBeenCalledWith(
          's-1',
          expect.objectContaining({ available: 10 }),
        ),
      )
    })
  })

  it('reports a failed sprint write instead of closing over a half-applied edit', async () => {
    updateMutateAsync.mockResolvedValue(fakePI)
    vi.mocked(sprintsService.sprintsApi.update).mockRejectedValue(new Error('409'))
    const onClose = vi.fn()
    render(<EditPIModal {...defaultProps} onClose={onClose} />, { wrapper: makeWrapper() })
    await waitFor(() => screen.getByText('Sprint 1'))

    await userEvent.click(screen.getByRole('button', { name: /save/i }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/could not save every change/i)
    expect(onClose).not.toHaveBeenCalled()
  })

  // ── Iteration paths (CSV import placement) ───────────────────────────────────

  it('saves the PI and sprint iteration paths together, and a blank as null', async () => {
    updateMutateAsync.mockResolvedValue(fakePI)
    render(<EditPIModal {...defaultProps} />, { wrapper: makeWrapper() })
    await waitFor(() => screen.getByText('Sprint 1'))

    await userEvent.type(screen.getByRole('textbox', { name: /^iteration path$/i }), 'Planner\\PI 08')
    await userEvent.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() =>
      expect(pisService.pisApi.setIterationPaths).toHaveBeenCalledWith('pi-1', {
        iteration_path: 'Planner\\PI 08',
        sprints: [{ system_id: 's-1', iteration_path: null }],
      }),
    )
    // Paths travel only in the combined call, never row by row.
    await waitFor(() => expect(updateMutateAsync).toHaveBeenCalled())
    expect(updateMutateAsync.mock.calls[0][0].body).not.toHaveProperty('iteration_path')
    expect(vi.mocked(sprintsService.sprintsApi.update).mock.calls[0][1]).not.toHaveProperty('iteration_path')
  })

  it('pre-fills a sprint iteration path and sends it back', async () => {
    updateMutateAsync.mockResolvedValue(fakePI)
    vi.mocked(useSprints).mockReturnValue({
      data: [{ ...fakeSprint, iteration_path: 'Planner\\PI 08\\Sprint 1' }],
      isLoading: false,
    } as ReturnType<typeof useSprints>)
    render(<EditPIModal {...defaultProps} />, { wrapper: makeWrapper() })
    const input = await screen.findByRole('textbox', { name: /sprint 1 iteration path/i })
    expect(input).toHaveValue('Planner\\PI 08\\Sprint 1')

    await userEvent.click(screen.getByRole('button', { name: /save/i }))
    await waitFor(() =>
      expect(pisService.pisApi.setIterationPaths).toHaveBeenCalledWith('pi-1', expect.objectContaining({
        sprints: [{ system_id: 's-1', iteration_path: 'Planner\\PI 08\\Sprint 1' }],
      })),
    )
  })

  it('shows the server reason when an iteration path is taken, and writes nothing else', async () => {
    vi.mocked(pisService.pisApi.setIterationPaths).mockRejectedValue({
      response: { data: { detail: {
        error: 'ITERATION_PATH_TAKEN',
        message: 'Another PI or sprint in this project already has iteration path "Planner\\PI 08"',
      } } },
    })
    render(<EditPIModal {...defaultProps} />, { wrapper: makeWrapper() })
    await userEvent.click(screen.getByRole('button', { name: /save/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/already has iteration path/i)
    expect(updateMutateAsync).not.toHaveBeenCalled()
    expect(sprintsService.sprintsApi.update).not.toHaveBeenCalled()
  })
})

describe('EditPIModal — adding and removing sprints', () => {
  const twoSprints = [fakeSprint, { ...fakeSprint, system_id: 's-2', sprint_index: 1 }]
  const withSprints = (list: Sprint[]) =>
    vi.mocked(useSprints).mockReturnValue({ data: list, isLoading: false } as ReturnType<typeof useSprints>)

  it('adds a sprint at once', async () => {
    render(<EditPIModal {...defaultProps} />, { wrapper: makeWrapper() })
    await userEvent.click(screen.getByRole('button', { name: /add sprint/i }))
    expect(addSprintMutate).toHaveBeenCalled()
  })

  it('offers to remove the last sprint of a draft, behind its preview', async () => {
    withSprints(twoSprints)
    render(<EditPIModal {...defaultProps} />, { wrapper: makeWrapper() })
    await userEvent.click(screen.getByRole('button', { name: /remove last sprint/i }))
    // The stand-in is not portaled, so Edit PI's modality hides it from the a11y tree.
    expect(screen.getByRole('dialog', { name: 'remove sprint dialog', hidden: true })).toBeInTheDocument()
  })

  it('keeps a draft’s only sprint', () => {
    render(<EditPIModal {...defaultProps} />, { wrapper: makeWrapper() })
    expect(screen.queryByRole('button', { name: /remove last sprint/i })).not.toBeInTheDocument()
  })

  it('lets a running PI grow but not shrink, and says how to shrink it', () => {
    withSprints(twoSprints)
    render(<EditPIModal {...defaultProps} pi={{ ...fakePI, state: 'in_progress' }} />, { wrapper: makeWrapper() })
    expect(screen.getByRole('button', { name: /add sprint/i })).toBeEnabled()
    expect(screen.queryByRole('button', { name: /remove last sprint/i })).not.toBeInTheDocument()
    expect(screen.getByText(/move the PI back to Draft/i)).toBeInTheDocument()
  })

  it('offers neither on a closed PI', () => {
    withSprints(twoSprints)
    render(<EditPIModal {...defaultProps} pi={{ ...fakePI, state: 'closed' }} />, { wrapper: makeWrapper() })
    expect(screen.queryByRole('button', { name: /add sprint/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /remove last sprint/i })).not.toBeInTheDocument()
  })

  it('stops adding at 26 sprints', () => {
    withSprints(Array.from({ length: 26 }, (_, i) => ({ ...fakeSprint, system_id: `s-${i}`, sprint_index: i })))
    render(<EditPIModal {...defaultProps} />, { wrapper: makeWrapper() })
    expect(screen.getByRole('button', { name: /add sprint/i })).toBeDisabled()
  })

  it('keeps unsaved dates on the other rows when a sprint arrives', async () => {
    const { rerender } = render(<EditPIModal {...defaultProps} />, { wrapper: makeWrapper() })
    const path = screen.getByLabelText('Sprint 1 iteration path')
    await userEvent.type(path, 'Proj\\S1')
    withSprints(twoSprints)
    rerender(<EditPIModal {...defaultProps} />)
    expect(screen.getByLabelText('Sprint 1 iteration path')).toHaveValue('Proj\\S1')
    expect(screen.getByLabelText('Sprint 2 iteration path')).toHaveValue('')
  })

  it('closes without asking after a sprint was added, which is already saved', async () => {
    const onClose = vi.fn()
    const { rerender } = render(<EditPIModal {...defaultProps} onClose={onClose} />, { wrapper: makeWrapper() })
    await userEvent.click(screen.getByRole('button', { name: /add sprint/i }))
    withSprints(twoSprints)
    rerender(<EditPIModal {...defaultProps} onClose={onClose} />)
    await userEvent.click(screen.getByRole('button', { name: /^cancel$/i }))
    expect(onClose).toHaveBeenCalled()
    expect(screen.queryByText(/discard your changes/i)).not.toBeInTheDocument()
  })

  it('lets an untouched row follow the server, so a refetch is no edit', async () => {
    const onClose = vi.fn()
    withSprints(twoSprints)
    const { rerender } = render(<EditPIModal {...defaultProps} onClose={onClose} />, { wrapper: makeWrapper() })
    withSprints([twoSprints[0], { ...twoSprints[1], iteration_path: 'Proj\\Moved' }])
    rerender(<EditPIModal {...defaultProps} onClose={onClose} />)
    expect(screen.getByLabelText('Sprint 2 iteration path')).toHaveValue('Proj\\Moved')
    await userEvent.click(screen.getByRole('button', { name: /^cancel$/i }))
    expect(onClose).toHaveBeenCalled()
  })

  it('still asks before closing over a typed sprint edit', async () => {
    const onClose = vi.fn()
    render(<EditPIModal {...defaultProps} onClose={onClose} />, { wrapper: makeWrapper() })
    await userEvent.type(screen.getByLabelText('Sprint 1 iteration path'), 'Proj\\S1')
    await userEvent.click(screen.getByRole('button', { name: /^cancel$/i }))
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByText(/discard your changes/i)).toBeInTheDocument()
  })

  describe('Fill sprint dates (D5)', () => {
    const fill = () => screen.queryByRole('button', { name: /fill sprint dates/i })

    it('is not offered without a project sprint length', () => {
      render(<EditPIModal {...defaultProps} />, { wrapper: makeWrapper() })
      expect(fill()).not.toBeInTheDocument()
    })

    it('waits for a start date', () => {
      mockSprintLength(2)
      render(<EditPIModal {...defaultProps} />, { wrapper: makeWrapper() })
      expect(fill()).toBeDisabled()
    })

    it('rewrites the rows from the start date, and saves them only with Save', async () => {
      mockSprintLength(2)
      withSprints(twoSprints)
      updateMutateAsync.mockResolvedValue(fakePI)
      render(<EditPIModal {...defaultProps} pi={{ ...fakePI, start_date: '2027-01-04' }} />, { wrapper: makeWrapper() })
      await userEvent.click(fill()!)
      expect(sprintsService.sprintsApi.update).not.toHaveBeenCalled()

      await userEvent.click(screen.getByRole('button', { name: /^save$/i }))
      await waitFor(() => expect(sprintsService.sprintsApi.update).toHaveBeenCalledTimes(2))
      const calls = vi.mocked(sprintsService.sprintsApi.update).mock.calls
      expect(calls.map(([id, body]) => [id, body.start_date, body.end_date])).toEqual([
        [twoSprints[0].system_id, '2027-01-04', '2027-01-17'],
        [twoSprints[1].system_id, '2027-01-18', '2027-01-31'],
      ])
    })

    it('dates a sprint just added along with the others (plan-test-cadence.md F5)', async () => {
      mockSprintLength(2)
      withSprints(twoSprints)
      updateMutateAsync.mockResolvedValue(fakePI)
      const props = { ...defaultProps, pi: { ...fakePI, start_date: '2027-01-04' } }
      const { rerender } = render(<EditPIModal {...props} />, { wrapper: makeWrapper() })
      await userEvent.click(screen.getByRole('button', { name: /add sprint/i }))
      expect(addSprintMutate).toHaveBeenCalled()
      // The added sprint arrives undated, as the server makes it.
      const added = { ...fakeSprint, system_id: 's-3', sprint_index: 2, start_date: null, end_date: null }
      withSprints([...twoSprints, added])
      rerender(<EditPIModal {...props} />)

      await userEvent.click(fill()!)
      await userEvent.click(screen.getByRole('button', { name: /^save$/i }))
      await waitFor(() => expect(sprintsService.sprintsApi.update).toHaveBeenCalledTimes(3))
      const calls = vi.mocked(sprintsService.sprintsApi.update).mock.calls
      expect(calls.map(([id, body]) => [id, body.start_date, body.end_date])).toEqual([
        [twoSprints[0].system_id, '2027-01-04', '2027-01-17'],
        [twoSprints[1].system_id, '2027-01-18', '2027-01-31'],
        ['s-3', '2027-02-01', '2027-02-14'],
      ])
    })

    it('is not offered on a closed PI', () => {
      mockSprintLength(2)
      render(<EditPIModal {...defaultProps} pi={{ ...fakePI, state: 'closed', start_date: '2027-01-04' }} />, { wrapper: makeWrapper() })
      expect(fill()).not.toBeInTheDocument()
    })
  })
})
