import { vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { DeleteFeatureDialog } from '../DeleteFeatureDialog'
import { useDeletionPreview } from '@/hooks/useFeatures'
import type { Feature, FeatureDeletionPreview, FeatureStory } from '@/types'

vi.mock('@/hooks/useIncrementTerm', async () => {
  const { DEFAULT_TERM } = await import('@/utils/incrementTerm')
  return { useIncrementTerm: () => DEFAULT_TERM }
})
vi.mock('@/hooks/useFeatures')

const FEATURE = { system_id: 'f-1', id: 101, title: 'Checkout' } as Feature
const onConfirm = vi.fn()
const onCancel = vi.fn()

const story = (id: number, title: string, extra: Partial<FeatureStory> = {}): FeatureStory => ({
  system_id: `p-${id}`, id, title, item_type: 'story', state: null, done: false, planned: false,
  sprint_index: null, group_name: null, ...extra,
})

const PREVIEW: FeatureDeletionPreview = {
  features: [
    {
      system_id: 'f-1', id: 101, title: 'Checkout', pi_id: 'pi-1', pi_name: 'Q2', is_continuation: false,
      stories: [
        story(201, 'Payment summary', { planned: true, sprint_index: 0 }),
        story(202, 'Order review', { planned: true, sprint_index: 1, group_name: 'Review' }),
        story(311, 'Total rounds wrong', { item_type: 'bug' }),
      ],
    },
    {
      system_id: 'f-2', id: null, title: 'Checkout', pi_id: 'pi-2', pi_name: 'Q3', is_continuation: true,
      stories: [story(207, 'Wallet payments')],
    },
  ],
  story_count: 4,
  group_count: 2,
}

function renderDialog(preview: FeatureDeletionPreview | null = PREVIEW, state = { isLoading: false, isError: false }) {
  vi.mocked(useDeletionPreview).mockReturnValue({ data: preview ?? undefined, ...state } as unknown as ReturnType<typeof useDeletionPreview>)
  render(<DeleteFeatureDialog feature={FEATURE} onConfirm={onConfirm} onCancel={onCancel} />)
  return within(screen.getByRole('dialog'))
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('DeleteFeatureDialog', () => {
  it("names the feature's stories and where they are planned", () => {
    const dialog = renderDialog()
    expect(dialog.getByText('Delete [101] Checkout and its 4 stories?')).toBeInTheDocument()
    expect(dialog.getByText('In Q2')).toBeInTheDocument()
    expect(dialog.getByText('[201] Payment summary · Sprint 1')).toBeInTheDocument()
    expect(dialog.getByText('[202] Order review · card "Review", Sprint 2')).toBeInTheDocument()
    expect(dialog.getByText('Bug [311] Total rounds wrong')).toBeInTheDocument()
  })

  it('warns that the continuation goes too, naming its stories', () => {
    const dialog = renderDialog()
    const warning = dialog.getByRole('alert')
    expect(within(warning).getByText('It continues in Q3, which goes too')).toBeInTheDocument()
    expect(within(warning).getByText('[207] Wallet payments')).toBeInTheDocument()
  })

  it('has no warning without a continuation', () => {
    const dialog = renderDialog({ ...PREVIEW, features: [PREVIEW.features[0]], story_count: 3 })
    expect(dialog.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('starts on Cancel, and deletes only on the red button', async () => {
    const dialog = renderDialog()
    expect(dialog.getByRole('button', { name: 'Cancel' })).toHaveFocus()
    await userEvent.click(dialog.getByRole('button', { name: 'Delete feature and 4 stories' }))
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it('cannot delete before it knows what goes', () => {
    const dialog = renderDialog(null, { isLoading: true, isError: false })
    expect(dialog.getByText('Working out what goes with it…')).toBeInTheDocument()
    expect(dialog.getByRole('button', { name: 'Delete feature' })).toBeDisabled()
  })

  it('says so when the preview fails, and still cannot delete', () => {
    const dialog = renderDialog(null, { isLoading: false, isError: true })
    expect(dialog.getByText(/Could not work out what goes with it/)).toBeInTheDocument()
    expect(dialog.getByRole('button', { name: 'Delete feature' })).toBeDisabled()
  })
})
