import { vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CarryFeatureModal } from '../CarryFeatureModal'
import { usePIs } from '@/hooks/usePIs'
import { useSwimlinesForPI } from '@/hooks/useSwimlinesAndGroups'
import { useCarryFeature, useCarryPlan, useFeatures } from '@/hooks/useFeatures'
import type { CarryStory, Feature } from '@/types'

vi.mock('@/hooks/useIncrementTerm', async () => {
  const { DEFAULT_TERM } = await import('@/utils/incrementTerm')
  return { useIncrementTerm: () => DEFAULT_TERM }
})
vi.mock('@/hooks/usePIs')
vi.mock('@/hooks/useSwimlinesAndGroups')
vi.mock('@/hooks/useFeatures')

const mutateAsync = vi.fn()
const onClose = vi.fn()

const FEATURE = { system_id: 'f-1', id: 101, title: 'Checkout', pi_id: 'pi-1', swimlane_id: 'sw-1' } as Feature

const PIS = [
  { system_id: 'pi-1', name: 'Q2', state: 'in_progress', start_date: '2026-04-06' },
  { system_id: 'pi-2', name: 'Q3', state: 'draft', start_date: '2026-07-06' },
]
const LANES: Record<string, { system_id: string; pi_id: string; name: string }[]> = {
  'pi-1': [{ system_id: 'sw-1', pi_id: 'pi-1', name: 'Payments' }],
  'pi-2': [{ system_id: 'sw-9', pi_id: 'pi-2', name: 'Payments' }],
}

const story = (id: number, title: string, extra: Partial<CarryStory> = {}): CarryStory => ({
  system_id: `p-${id}`, id, title, item_type: 'story', state: 'New', done: false, planned: false,
  sprint_index: null, group_name: null, carry: true, ...extra,
})

const STORIES: CarryStory[] = [
  story(201, 'Payment summary', { planned: true, sprint_index: 0, carry: false }),
  story(202, 'Order review', { planned: true, sprint_index: 1, group_name: 'Review', carry: false }),
  story(204, 'Address autocomplete', { state: 'Closed', done: true, carry: false }),
  story(205, 'Card form validation'),
  story(311, 'Total rounds wrong', { item_type: 'bug' }),
]

function renderModal(stories: CarryStory[] = STORIES) {
  vi.mocked(useCarryPlan).mockReturnValue({
    data: { feature_system_id: 'f-1', pi_id: 'pi-1', stories }, isLoading: false,
  } as unknown as ReturnType<typeof useCarryPlan>)
  render(<CarryFeatureModal feature={FEATURE} projectId="proj-1" onClose={onClose} />)
  return within(screen.getByRole('dialog'))
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(usePIs).mockReturnValue({ data: PIS } as unknown as ReturnType<typeof usePIs>)
  vi.mocked(useSwimlinesForPI).mockImplementation(
    (piId: string) => ({ data: LANES[piId] ?? [], isSuccess: true }) as unknown as ReturnType<typeof useSwimlinesForPI>,
  )
  vi.mocked(useFeatures).mockReturnValue({ data: [] } as unknown as ReturnType<typeof useFeatures>)
  vi.mocked(useCarryFeature).mockReturnValue({ mutateAsync, isPending: false } as unknown as ReturnType<typeof useCarryFeature>)
})

describe('CarryFeatureModal', () => {
  it('ticks the unfinished, unplanned stories and leaves a done one to pick', () => {
    const dialog = renderModal()
    expect(dialog.getByText('Carry [101] Checkout to a later PI')).toBeInTheDocument()
    expect(dialog.getByRole('checkbox', { name: /\[205\] Card form validation/ })).toBeChecked()
    expect(dialog.getByRole('checkbox', { name: /\[311\] Total rounds wrong/ })).toBeChecked()
    expect(dialog.getByRole('checkbox', { name: /\[204\] Address autocomplete/ })).not.toBeChecked()
  })

  it('lists planned stories as staying, where they are planned, and never lets them be ticked', () => {
    const dialog = renderModal()
    expect(dialog.getByText('Planned here: they stay in Q2')).toBeInTheDocument()
    const summary = dialog.getByRole('checkbox', { name: /\[201\] Payment summary/ })
    expect(summary).toBeDisabled()
    expect(summary).toHaveAccessibleDescription('Sprint 1')
    expect(dialog.getByRole('checkbox', { name: /\[202\] Order review/ })).toHaveAccessibleDescription('Sprint 2 · Review')
  })

  it('preselects the soonest later PI and its swimline of the same name', () => {
    const dialog = renderModal()
    expect(dialog.getByLabelText(/Target PI/)).toHaveValue('pi-2')
    expect(dialog.getByLabelText(/Target Swimline/)).toHaveValue('sw-9')
  })

  it('says what goes and what stays, and carries the ticked stories', async () => {
    const dialog = renderModal()
    expect(dialog.getByText('2 stories go to a continuation in Q3; 3 stories stay in Q2.')).toBeInTheDocument()

    await userEvent.click(dialog.getByRole('checkbox', { name: /\[204\] Address autocomplete/ }))
    expect(dialog.getByText('3 stories go to a continuation in Q3; 2 stories stay in Q2.')).toBeInTheDocument()

    mutateAsync.mockResolvedValue({})
    await userEvent.click(dialog.getByRole('button', { name: 'Carry 3 stories' }))
    expect(mutateAsync).toHaveBeenCalledWith({
      featureId: 'f-1',
      body: { target_pi_id: 'pi-2', target_swimline_id: 'sw-9', pbi_ids: expect.arrayContaining(['p-204', 'p-205', 'p-311']) },
    })
    expect(onClose).toHaveBeenCalled()
  })

  it('says the whole feature moves when nothing stays', () => {
    const dialog = renderModal([story(205, 'Card form validation'), story(206, '3-D Secure retry')])
    expect(dialog.getByText('The whole feature moves to Q3.')).toBeInTheDocument()
    expect(dialog.getByRole('button', { name: 'Move feature' })).toBeEnabled()
  })

  it('cannot carry nothing', async () => {
    const dialog = renderModal()
    await userEvent.click(dialog.getByRole('checkbox', { name: /\[205\]/ }))
    expect(dialog.getByText('1 story goes to a continuation in Q3; 4 stories stay in Q2.')).toBeInTheDocument()
    await userEvent.click(dialog.getByRole('checkbox', { name: /\[311\]/ }))
    expect(dialog.getByText('Tick the stories to carry.')).toBeInTheDocument()
    expect(dialog.getByRole('button', { name: /^Carry/ })).toBeDisabled()
  })

  it("shows the server's refusal and stays open", async () => {
    const dialog = renderModal()
    mutateAsync.mockRejectedValue({ response: { data: { detail: { message: 'Q3 is closed and takes no new work' } } } })
    await userEvent.click(dialog.getByRole('button', { name: 'Carry 2 stories' }))
    expect(await dialog.findByText('Q3 is closed and takes no new work')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('proposes a new swimline named like the feature\'s own when the target has none, and sends its name', async () => {
    vi.mocked(useSwimlinesForPI).mockImplementation(
      (piId: string) => ({ data: piId === 'pi-1' ? LANES['pi-1'] : [], isSuccess: true }) as unknown as ReturnType<typeof useSwimlinesForPI>,
    )
    const dialog = renderModal()
    expect(dialog.getByLabelText(/Target Swimline/)).toHaveValue('__new__')
    const name = dialog.getByLabelText(/New swimline name/)
    expect(name).toHaveValue('Payments')

    await userEvent.clear(name)
    expect(dialog.getByText('Name the new swimline.')).toBeInTheDocument()
    expect(dialog.getByRole('button', { name: 'Carry 2 stories' })).toBeDisabled()

    await userEvent.type(name, ' Checkout ')
    mutateAsync.mockResolvedValue({})
    await userEvent.click(dialog.getByRole('button', { name: 'Carry 2 stories' }))
    expect(mutateAsync).toHaveBeenCalledWith({
      featureId: 'f-1',
      body: { target_pi_id: 'pi-2', new_swimline_name: 'Checkout', pbi_ids: expect.arrayContaining(['p-205', 'p-311']) },
    })
  })

  it('offers a new swimline even where one of the same name exists, and refuses a twin', async () => {
    const dialog = renderModal()
    await userEvent.selectOptions(dialog.getByLabelText(/Target Swimline/), '+ New swimline…')
    await userEvent.type(dialog.getByLabelText(/New swimline name/), 'payments')
    expect(dialog.getByText('"Payments" already exists; pick it above.')).toBeInTheDocument()
    expect(dialog.getByRole('button', { name: 'Carry 2 stories' })).toBeDisabled()
  })
})
