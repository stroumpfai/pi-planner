import { vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { SplitFeatureModal, earlierParts, moveTargets } from '../SplitFeatureModal'
import type { Feature } from '@/types'
import { usePIs } from '@/hooks/usePIs'
import { useSwimlinesForPI } from '@/hooks/useSwimlinesAndGroups'
import { useFeatures, useSplitFeature } from '@/hooks/useFeatures'

vi.mock('@/hooks/usePIs')
vi.mock('@/hooks/useSwimlinesAndGroups')
vi.mock('@/hooks/useFeatures')

const makeWrapper = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  )
}

const mutateAsync = vi.fn()

const defaultProps = {
  open: true,
  projectId: 'p-1',
  featureId: 'f-1',
  currentPiId: 'pi-1',
  pbiIds: ['pbi-1', 'pbi-2'],
  onClose: vi.fn(),
}

const PIS = [
  { system_id: 'pi-1', project_id: 'p-1', name: 'PI 1', description: null, state: 'in_progress', start_date: null, end_date: null, created_at: '', modified_at: '', total_effort: 0, total_available: 0 },
  { system_id: 'pi-2', project_id: 'p-1', name: 'PI 2', description: null, state: 'draft', start_date: null, end_date: null, created_at: '', modified_at: '', total_effort: 0, total_available: 0 },
]

const SWIMLINES = [
  { system_id: 'sw-2a', pi_id: 'pi-2', name: 'Team Alpha', order_index: 0, created_at: '', modified_at: '', effort: 0, available: 0 },
  { system_id: 'sw-2b', pi_id: 'pi-2', name: 'Team Beta', order_index: 1, created_at: '', modified_at: '', effort: 0, available: 0 },
]

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(usePIs).mockReturnValue({ data: PIS } as ReturnType<typeof usePIs>)
  vi.mocked(useSwimlinesForPI).mockReturnValue({ data: SWIMLINES, isSuccess: true } as ReturnType<typeof useSwimlinesForPI>)
  vi.mocked(useFeatures).mockReturnValue({ data: [] } as unknown as ReturnType<typeof useFeatures>)
  vi.mocked(useSplitFeature).mockReturnValue({
    mutateAsync,
    isPending: false,
  } as unknown as ReturnType<typeof useSplitFeature>)
})

describe('SplitFeatureModal', () => {
  it('renders the Move to PI title and PBI count when open', () => {
    render(<SplitFeatureModal {...defaultProps} />, { wrapper: makeWrapper() })
    expect(screen.getByText('Move to PI')).toBeInTheDocument()
    expect(screen.getByText(/2 PBIs will move/i)).toBeInTheDocument()
  })

  it('excludes the current PI from the target PI dropdown', () => {
    render(<SplitFeatureModal {...defaultProps} />, { wrapper: makeWrapper() })
    const options = screen.getAllByRole('option').map((o) => o.textContent)
    expect(options).not.toContain('PI 1')
    expect(options).toContain('PI 2')
  })

  it('submit button is disabled until both PI and swimlane are chosen', async () => {
    render(<SplitFeatureModal {...defaultProps} />, { wrapper: makeWrapper() })
    expect(screen.getByRole('button', { name: /move 2 pbis/i })).toBeDisabled()

    await userEvent.selectOptions(screen.getByLabelText(/target pi/i), 'pi-2')
    expect(screen.getByRole('button', { name: /move 2 pbis/i })).toBeDisabled()

    await userEvent.selectOptions(screen.getByLabelText(/target swimline/i), 'sw-2b')
    expect(screen.getByRole('button', { name: /move 2 pbis/i })).not.toBeDisabled()
  })

  it('submitting calls the split mutation with the chosen target and pbiIds', async () => {
    mutateAsync.mockResolvedValue({})
    render(<SplitFeatureModal {...defaultProps} />, { wrapper: makeWrapper() })

    await userEvent.selectOptions(screen.getByLabelText(/target pi/i), 'pi-2')
    await userEvent.selectOptions(screen.getByLabelText(/target swimline/i), 'sw-2b')
    await userEvent.click(screen.getByRole('button', { name: /move 2 pbis/i }))

    expect(mutateAsync).toHaveBeenCalledWith({
      featureId: 'f-1',
      body: { target_pi_id: 'pi-2', target_swimline_id: 'sw-2b', pbi_ids: ['pbi-1', 'pbi-2'] },
    })
  })

  it('can move into a new swimline, named in the dialog', async () => {
    mutateAsync.mockResolvedValue({})
    render(<SplitFeatureModal {...defaultProps} />, { wrapper: makeWrapper() })

    await userEvent.selectOptions(screen.getByLabelText(/target pi/i), 'pi-2')
    await userEvent.selectOptions(screen.getByLabelText(/target swimline/i), '+ New swimline…')
    expect(screen.getByRole('button', { name: /move 2 pbis/i })).toBeDisabled()
    await userEvent.type(screen.getByLabelText(/new swimline name/i), 'Team Gamma')
    await userEvent.click(screen.getByRole('button', { name: /move 2 pbis/i }))

    expect(mutateAsync).toHaveBeenCalledWith({
      featureId: 'f-1',
      body: { target_pi_id: 'pi-2', new_swimline_name: 'Team Gamma', pbi_ids: ['pbi-1', 'pbi-2'] },
    })
  })

  it("never offers a PI holding an earlier part of the feature, and points at the cancel", () => {
    // f-1 continues f-0, which sits in PI 2: the stories cannot go back there.
    vi.mocked(useFeatures).mockReturnValue({
      data: [
        { system_id: 'f-0', location: 'pi', pi_id: 'pi-2', continued_from_feature_id: null },
        { system_id: 'f-1', location: 'pi', pi_id: 'pi-1', continued_from_feature_id: 'f-0' },
      ],
    } as unknown as ReturnType<typeof useFeatures>)
    render(<SplitFeatureModal {...defaultProps} />, { wrapper: makeWrapper() })
    const options = screen.getAllByRole('option').map((o) => o.textContent)
    expect(options).not.toContain('PI 2')
    expect(screen.getByText('To bring these stories back to PI 2, cancel the continuation instead.')).toBeInTheDocument()
  })

  it('says nothing about cancelling for a feature that continues nothing', () => {
    render(<SplitFeatureModal {...defaultProps} />, { wrapper: makeWrapper() })
    expect(screen.queryByText(/cancel the continuation/)).not.toBeInTheDocument()
  })

  it('shows error message on mutation failure', async () => {
    mutateAsync.mockRejectedValue({
      response: { data: { detail: { message: 'Swimline does not belong to target PI' } } },
    })
    render(<SplitFeatureModal {...defaultProps} />, { wrapper: makeWrapper() })

    await userEvent.selectOptions(screen.getByLabelText(/target pi/i), 'pi-2')
    await userEvent.selectOptions(screen.getByLabelText(/target swimline/i), 'sw-2b')
    await userEvent.click(screen.getByRole('button', { name: /move 2 pbis/i }))

    await waitFor(() =>
      expect(screen.getByText('Swimline does not belong to target PI')).toBeInTheDocument(),
    )
  })
})

describe('moveTargets', () => {
  const pi = (system_id: string, state: string, start_date: string | null) => ({ system_id, state, start_date })

  it('leaves out the current PI, closed PIs and PIs starting before the current one', () => {
    const pis = [
      pi('now', 'in_progress', '2026-04-01'),
      pi('old', 'draft', '2026-01-01'),
      pi('closed', 'closed', '2026-07-01'),
      pi('next', 'draft', '2026-07-01'),
    ]
    expect(moveTargets(pis, 'now').candidates.map((p) => p.system_id)).toEqual(['next'])
  })

  it('orders by start date, undated last, and preselects the soonest', () => {
    const pis = [
      pi('now', 'in_progress', '2026-04-01'),
      pi('undated', 'draft', null),
      pi('later', 'draft', '2026-10-01'),
      pi('next', 'draft', '2026-07-01'),
    ]
    const { candidates, defaultPiId } = moveTargets(pis, 'now')
    expect(candidates.map((p) => p.system_id)).toEqual(['next', 'later', 'undated'])
    expect(defaultPiId).toBe('next')
  })

  it('cannot call anything "earlier" when the current PI has no start date', () => {
    const pis = [pi('now', 'draft', null), pi('a', 'draft', '2025-01-01')]
    expect(moveTargets(pis, 'now').candidates.map((p) => p.system_id)).toEqual(['a'])
  })

  it('has no default when nothing qualifies', () => {
    expect(moveTargets([pi('now', 'draft', null)], 'now').defaultPiId).toBe('')
  })
})

describe('SplitFeatureModal defaults', () => {
  it('preselects the next PI', () => {
    render(<SplitFeatureModal {...defaultProps} />, { wrapper: makeWrapper() })
    expect(screen.getByLabelText(/target pi/i)).toHaveValue('pi-2')
  })

  it('preselects the swimline named like the one the stories leave', async () => {
    const current = [{ ...SWIMLINES[0], system_id: 'sw-1x', pi_id: 'pi-1', name: ' team beta ' }]
    vi.mocked(useSwimlinesForPI).mockImplementation(
      (piId: string) => ({ data: piId === 'pi-1' ? current : SWIMLINES, isSuccess: true }) as ReturnType<typeof useSwimlinesForPI>,
    )
    render(<SplitFeatureModal {...defaultProps} currentSwimlaneId="sw-1x" />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getByLabelText(/target swimline/i)).toHaveValue('sw-2b'))
    expect(screen.getByRole('button', { name: /move 2 pbis/i })).not.toBeDisabled()
  })

  it('leaves the swimline to the user when no name matches', () => {
    render(<SplitFeatureModal {...defaultProps} currentSwimlaneId="nowhere" />, { wrapper: makeWrapper() })
    expect(screen.getByLabelText(/target swimline/i)).toHaveValue('')
  })
})

describe('earlierParts', () => {
  const f = (id: string, from: string | null) => ({ system_id: id, continued_from_feature_id: from }) as Feature

  it('walks back to the root, nearest first, and stops on a cycle', () => {
    expect(earlierParts('c', [f('a', null), f('b', 'a'), f('c', 'b')]).map((x) => x.system_id)).toEqual(['b', 'a'])
    expect(earlierParts('a', [f('a', 'b'), f('b', 'a')]).map((x) => x.system_id)).toEqual(['b'])
    expect(earlierParts(null, [f('a', null)])).toEqual([])
  })
})
