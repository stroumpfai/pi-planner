import { vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { act } from '@testing-library/react'
import { FeatureSubRow } from '../FeatureSubRow'
import { useBoardFindStore } from '@/stores/boardFindStore'
import { BoardFilterProvider } from '@/hooks/useBoardFilterMatch'
import { EMPTY_FILTER, type RowMatch } from '@/utils/boardFilter'
import type { Feature, Group, Sprint } from '@/types'

// The children are covered by their own specs; this one tests only the wiring.
// The stubs say what the row tells its cards to dim (RowDimScope), as the real ones read it.
vi.mock('../FeatureCard', async () => {
  const { useFeatureHalfDimmed } = await import('@/hooks/useBoardFilterMatch')
  return {
    FeatureCard: ({ feature, onCreateGroup }: {
      feature: Feature
      onCreateGroup: (featureId: string, pbiIds: string[]) => void
    }) => (
      <button
        type="button"
        data-half={useFeatureHalfDimmed() || undefined}
        onClick={() => onCreateGroup(feature.system_id, ['pbi-1', 'pbi-2'])}
      >
        card:{feature.title}
      </button>
    ),
  }
})

vi.mock('../SprintCell', () => ({
  SprintCell: ({ sprintIndex, swimlaneId, featureId, featureTitle, column, currentColumn }: {
    sprintIndex: number
    swimlaneId: string
    featureId: string
    featureTitle: string
    column: number
    currentColumn?: number | null
  }) => (
    <div data-testid="sprint-cell" data-sprint={sprintIndex} data-swimlane={swimlaneId}
         data-feature={featureId} data-feature-title={featureTitle}
         data-column={column} data-current={column === currentColumn ? '' : undefined} />
  ),
}))

vi.mock('../GroupCard', async () => {
  const { useLitStoryIds } = await import('@/hooks/useBoardFilterMatch')
  return {
    GroupCard: ({ group }: { group: Group }) => {
      const lit = useLitStoryIds()
      return <div data-testid="group-card" data-lit={lit ? [...lit].join(',') : 'all'}>{group.name}</div>
    },
  }
})

vi.mock('../CreateGroupModal', () => ({
  CreateGroupModal: ({ featureId, pbiIds, swimlaneId, onClose }: {
    featureId: string
    pbiIds: string[]
    swimlaneId: string
    onClose: () => void
  }) => (
    <div role="dialog">
      <span>group modal {featureId} / {swimlaneId} / {pbiIds.join(',')}</span>
      <button type="button" onClick={onClose}>close modal</button>
    </div>
  ),
}))

const feature: Feature = {
  system_id: 'f-1',
  id: 101,
  title: 'Authentication',
  description: null,
  effort: 0,
  location: 'pi',
  pi_id: 'pi-1',
  swimlane_id: 'sw-1',
  continued_from_feature_id: null,
  state_id: null,
  project_id: 'p-1',
  created_at: '2026-01-01T00:00:00Z',
  modified_at: '2026-01-01T00:00:00Z',
}

const makeSprint = (index: number): Sprint => ({
  system_id: `s-${index}`,
  pi_id: 'pi-1',
  sprint_index: index,
  available: 10,
  start_date: null,
  end_date: null,
  effort: 0,
  created_at: '2026-01-01T00:00:00Z',
  modified_at: '2026-01-01T00:00:00Z',
})

const groups: Group[] = []

const defaultProps = {
  feature,
  sprints: [makeSprint(0), makeSprint(1), makeSprint(2)],
  groups,
  projectId: 'p-1',
  swimlaneId: 'sw-1',
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('FeatureSubRow', () => {
  it('renders the feature card', () => {
    render(<FeatureSubRow {...defaultProps} />)
    expect(screen.getByText('card:Authentication')).toBeInTheDocument()
  })

  it('renders one sprint cell per sprint, in sprint-index order', () => {
    render(<FeatureSubRow {...defaultProps} />)
    const cells = screen.getAllByTestId('sprint-cell')
    expect(cells).toHaveLength(3)
    expect(cells.map((c) => c.dataset.sprint)).toEqual(['0', '1', '2'])
  })

  it('passes the swimlane and feature identity down to each cell', () => {
    render(<FeatureSubRow {...defaultProps} />)
    for (const cell of screen.getAllByTestId('sprint-cell')) {
      expect(cell.dataset.swimlane).toBe('sw-1')
      expect(cell.dataset.feature).toBe('f-1')
      expect(cell.dataset.featureTitle).toBe('Authentication')
    }
  })

  // The cell draws its own column and tint (SprintCell.test); the row tells it which.
  it('tells each cell its column, and which one holds today', () => {
    const { rerender } = render(<FeatureSubRow {...defaultProps} currentColumn={1} />)
    const cells = screen.getAllByTestId('sprint-cell')
    expect(cells.map((c) => c.dataset.column)).toEqual(['0', '1', '2'])
    expect(cells.map((c) => c.hasAttribute('data-current'))).toEqual([false, true, false])

    rerender(<FeatureSubRow {...defaultProps} currentColumn={null} />)
    expect(screen.getAllByTestId('sprint-cell').some((c) => c.hasAttribute('data-current'))).toBe(false)
  })

  it('falls back to sprint index 0 when a sprint has none', () => {
    const sprints = [{ ...makeSprint(0), sprint_index: null } as unknown as Sprint]
    render(<FeatureSubRow {...defaultProps} sprints={sprints} />)
    expect(screen.getByTestId('sprint-cell').dataset.sprint).toBe('0')
  })

  it('renders no sprint cells for a PI with no sprints', () => {
    render(<FeatureSubRow {...defaultProps} sprints={[]} />)
    expect(screen.queryByTestId('sprint-cell')).not.toBeInTheDocument()
  })

  it('opens no group modal until the card asks for one', () => {
    render(<FeatureSubRow {...defaultProps} />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('opens the group modal with the feature and PBIs the card supplied', async () => {
    render(<FeatureSubRow {...defaultProps} />)
    await userEvent.click(screen.getByText('card:Authentication'))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByText('group modal f-1 / sw-1 / pbi-1,pbi-2')).toBeInTheDocument()
  })

  it('closing the group modal clears the pending group', async () => {
    render(<FeatureSubRow {...defaultProps} />)
    await userEvent.click(screen.getByText('card:Authentication'))
    await userEvent.click(screen.getByRole('button', { name: 'close modal' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})

describe('FeatureSubRow — groups not in a sprint', () => {
  const group = (name: string, sprintIndex: number | null): Group => ({
    system_id: `g-${name}`,
    swimline_id: 'sw-1',
    feature_system_id: 'f-1',
    name,
    sprint_index: sprintIndex,
    order_index: null,
    is_implicit: false,
    story_system_id: null,
    created_at: '2026-01-01T00:00:00Z',
    modified_at: '2026-01-01T00:00:00Z',
  })

  it('shows nothing extra when every group has a sprint', () => {
    render(<FeatureSubRow {...defaultProps} groups={[group('Login', 1)]} />)
    expect(screen.queryByRole('region', { name: 'Not in a sprint' })).not.toBeInTheDocument()
  })

  it('lists the unscheduled groups under the feature card, and only those', () => {
    render(<FeatureSubRow {...defaultProps} groups={[group('Login', 1), group('Audit', null)]} />)
    const region = screen.getByRole('region', { name: 'Not in a sprint' })
    expect(region).toHaveTextContent('drag onto one')
    expect(screen.getAllByTestId('group-card').map((c) => c.textContent)).toEqual(['Audit'])
  })
})

describe('FeatureSubRow — the board find', () => {
  afterEach(() => {
    act(() => useBoardFindStore.getState().clear())
  })
  const row = () => screen.getByRole('button', { name: 'card:Authentication' }).closest('[class*="min-h-16"]')!

  it('steps back when the feature is not a match', () => {
    act(() => useBoardFindStore.setState({ query: 'billing', activeId: null }))
    render(<FeatureSubRow {...defaultProps} />)
    expect(row()).toHaveClass('opacity-30')
  })

  it('rings a match, and scrolls to it when it is the current one', () => {
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    act(() => useBoardFindStore.setState({ query: '101', activeId: 'f-1' }))
    render(<FeatureSubRow {...defaultProps} />)
    expect(row()).not.toHaveClass('opacity-30')
    expect(row()).toHaveAttribute('data-find-current', 'true')
    expect(scrollIntoView).toHaveBeenCalledOnce()
  })
})

describe('FeatureSubRow — the board filter', () => {
  afterEach(() => {
    act(() => useBoardFindStore.getState().clear())
  })
  const card = () => screen.getByRole('button', { name: 'card:Authentication' })
  const row = () => card().closest('[class*="min-h-16"]')!
  const unscheduled: Group = {
    system_id: 'g-1', swimline_id: 'sw-1', feature_system_id: 'f-1', name: 'Audit', sprint_index: null,
    order_index: null, is_implicit: false, story_system_id: null,
    created_at: '2026-01-01T00:00:00Z', modified_at: '2026-01-01T00:00:00Z',
  }

  /** The row on a board whose filter gives its feature this answer; null: nothing is filtered. */
  function renderFiltered(match: RowMatch | null) {
    const matches = match ? new Map([['f-1', match]]) : null
    return render(
      <BoardFilterProvider value={{ projectId: 'p-1', piId: 'pi-1', filter: EMPTY_FILTER, teams: [], matches, count: null }}>
        <FeatureSubRow {...defaultProps} groups={[unscheduled]} />
      </BoardFilterProvider>,
    )
  }
  const LIT: RowMatch = { lit: true, featureMatches: true, storyIds: new Set(['s-1']) }
  const THROUGH_STORIES: RowMatch = { lit: true, featureMatches: false, storyIds: new Set(['s-1', 's-2']) }
  const UNLIT: RowMatch = { lit: false, featureMatches: false, storyIds: new Set() }

  it('dims nothing while nothing is filtered', () => {
    renderFiltered(null)
    expect(row()).not.toHaveClass('opacity-30')
    expect(card()).not.toHaveAttribute('data-half')
    expect(screen.getByTestId('group-card')).toHaveAttribute('data-lit', 'all')
  })

  it('dims a row the filter does not light whole, and only there: its cards add nothing', () => {
    renderFiltered(UNLIT)
    expect(row()).toHaveClass('opacity-30')
    expect(row()).toHaveAttribute('data-filter-dim', 'true')
    // One level: neither the feature card nor a story dims again inside the dimmed row.
    expect(card()).not.toHaveAttribute('data-half')
    expect(screen.getByTestId('group-card')).toHaveAttribute('data-lit', 'all')
  })

  it('leaves a lit row lit and tells its cards which stories are', () => {
    renderFiltered(LIT)
    expect(row()).not.toHaveClass('opacity-30')
    expect(row()).not.toHaveAttribute('data-filter-dim')
    expect(card()).not.toHaveAttribute('data-half')
    expect(screen.getByTestId('group-card')).toHaveAttribute('data-lit', 's-1')
  })

  it('half-dims the feature card of a row lit only through its stories', () => {
    renderFiltered(THROUGH_STORIES)
    expect(row()).not.toHaveClass('opacity-30')
    expect(card()).toHaveAttribute('data-half', 'true')
    expect(screen.getByTestId('group-card')).toHaveAttribute('data-lit', 's-1,s-2')
  })

  it('does not dim a feature the board has not counted yet', () => {
    render(
      <BoardFilterProvider value={{ projectId: 'p-1', piId: 'pi-1', filter: EMPTY_FILTER, teams: [], matches: new Map(), count: null }}>
        <FeatureSubRow {...defaultProps} />
      </BoardFilterProvider>,
    )
    expect(row()).not.toHaveClass('opacity-30')
  })

  describe('with the find', () => {
    it('lights a row that passes both', () => {
      act(() => useBoardFindStore.setState({ query: '101', activeId: null }))
      renderFiltered(THROUGH_STORIES)
      expect(row()).not.toHaveClass('opacity-30')
      expect(card()).toHaveAttribute('data-half', 'true')
      expect(screen.getByTestId('group-card')).toHaveAttribute('data-lit', 's-1,s-2')
    })

    it('dims a row the filter lights and the find does not — once, at the row', () => {
      act(() => useBoardFindStore.setState({ query: 'billing', activeId: null }))
      renderFiltered(THROUGH_STORIES)
      expect(row()).toHaveClass('opacity-30')
      // The filter did light it: the mark says which of the two dimmed it.
      expect(row()).not.toHaveAttribute('data-filter-dim')
      expect(card()).not.toHaveAttribute('data-half')
      expect(screen.getByTestId('group-card')).toHaveAttribute('data-lit', 'all')
    })

    it('dims a row the find matches and the filter does not, and keeps its find ring', () => {
      act(() => useBoardFindStore.setState({ query: '101', activeId: null }))
      renderFiltered(UNLIT)
      expect(row()).toHaveClass('opacity-30')
      expect(card().parentElement).toHaveClass('ring-2')
    })
  })
})
