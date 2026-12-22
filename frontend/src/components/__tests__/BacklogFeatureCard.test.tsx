import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { DndContext } from '@dnd-kit/core'
import { BacklogFeatureCard } from '../BacklogFeatureCard'
import { FeatureCard } from '../FeatureCard'
import { withRouter } from '@/test/router'
import { useAuthStore } from '@/stores/authStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { useCancelContinuation, useFeatures, useSplitFeature, useUpdateFeature } from '@/hooks/useFeatures'
import { usePIs } from '@/hooks/usePIs'
import { usePBIs } from '@/hooks/usePBIs'
import { useSwimlinesForPI } from '@/hooks/useSwimlinesAndGroups'
import { useEffortUnit } from '@/hooks/useProjects'
import type { Feature, PBI, ProjectTeam } from '@/types'

/*
 * The backlog column's card has the feature column card's frame, grid, type
 * size and strip (plan-team-colours-filters.md, C8). Both are rendered for the
 * same feature and compared, so a change to one that leaves the other behind fails here.
 */

const BOREALIS: ProjectTeam = { team_id: 't-b', name: 'Borealis', color: 'teal', available_source: 'manual' }
vi.mock('@/hooks/useProjectTeams', () => ({
  useProjectTeams: () => ({ data: [{ team_id: 't-b', name: 'Borealis', color: 'teal', available_source: 'manual' }] }),
}))
vi.mock('@/hooks/useIncrementTerm', async () => {
  const { DEFAULT_TERM } = await import('@/utils/incrementTerm')
  return { useIncrementTerm: () => DEFAULT_TERM }
})
vi.mock('@/hooks/useFeatures')
vi.mock('@/hooks/usePIs')
vi.mock('@/hooks/usePBIs')
vi.mock('@/hooks/useSwimlinesAndGroups')
vi.mock('@/hooks/useProjects')
vi.mock('@/hooks/useStates', () => ({
  useStates: () => ({ data: [], isLoading: false }),
  useStatesForType: () => ({ states: [], isLoading: false }),
}))

const feature = (overrides: Partial<Feature> = {}): Feature => ({
  system_id: 'f-1',
  id: 101,
  title: 'Auth Feature',
  description: null,
  effort: 5,
  location: 'backlog',
  pi_id: null,
  swimlane_id: null,
  continued_from_feature_id: null,
  project_id: 'p-1',
  team_id: BOREALIS.team_id,
  created_at: '2026-01-01T00:00:00Z',
  modified_at: '2026-01-01T00:00:00Z',
  ...overrides,
})

const story = (overrides: Partial<PBI> = {}): PBI => ({
  system_id: 's-1', id: null, title: 'Login', item_type: 'story', effort: 3, group_id: null,
  parent_feature_system_id: 'f-1', project_id: 'p-1',
  ...overrides,
} as PBI)

const renderCard = (ui: React.ReactElement) => render(withRouter(<DndContext>{ui}</DndContext>, '/projects/p-1/pis/pi-1'))
const face = () => screen.getByRole('button', { name: 'Auth Feature — open' })

/** What the layout is made of: the classes of the frame, the face, and each cell of the face's grid. */
function layout() {
  return {
    frame: face().parentElement!.className,
    face: face().className,
    cells: [...face().children].map((cell) => cell.className),
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  useAuthStore.setState({ user: null, isEditing: false })
  useSettingsStore.setState({ showIds: true })
  vi.mocked(useFeatures).mockReturnValue({ data: [] } as unknown as ReturnType<typeof useFeatures>)
  vi.mocked(usePIs).mockReturnValue({ data: [] } as unknown as ReturnType<typeof usePIs>)
  vi.mocked(usePBIs).mockReturnValue({ data: [] } as unknown as ReturnType<typeof usePBIs>)
  vi.mocked(useSwimlinesForPI).mockReturnValue({ data: [] } as unknown as ReturnType<typeof useSwimlinesForPI>)
  vi.mocked(useEffortUnit).mockReturnValue('pts')
  const mutation = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }
  vi.mocked(useUpdateFeature).mockReturnValue(mutation as unknown as ReturnType<typeof useUpdateFeature>)
  vi.mocked(useSplitFeature).mockReturnValue(mutation as unknown as ReturnType<typeof useSplitFeature>)
  vi.mocked(useCancelContinuation).mockReturnValue(mutation as unknown as ReturnType<typeof useCancelContinuation>)
})

describe('BacklogFeatureCard', () => {
  it("has the feature column card's frame, grid, type size and strip", () => {
    const board = renderCard(<FeatureCard feature={feature({ location: 'pi', pi_id: 'pi-1', swimlane_id: 'sw-1' })} projectId="p-1" />)
    const onBoard = layout()
    board.unmount()

    renderCard(<BacklogFeatureCard feature={feature()} projectId="p-1" stories={[]} />)
    expect(layout()).toEqual(onBoard)
    expect(layout().frame).toContain('border-l-team-teal')
    expect(layout().face).toContain('grid-cols-[minmax(0,1fr)_36px_auto]')
    expect(layout().cells[0]).toContain('text-sm')
  })

  it('shows the ID, the title and the effort on its face, as the board card does', () => {
    renderCard(<BacklogFeatureCard feature={feature()} projectId="p-1" stories={[]} />)
    expect(face()).toHaveTextContent('[101] Auth Feature')
    expect(face()).toHaveTextContent('5pts')
  })

  it('keeps its own action row: the story count, no "← Backlog", no group or split actions', () => {
    renderCard(<BacklogFeatureCard feature={feature()} projectId="p-1" stories={[story(), story({ system_id: 's-2', item_type: 'bug' })]} />)
    expect(screen.getByRole('button', { name: '1 PBI · 1 bug' })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('button', { name: /backlog/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /group|move/i })).not.toBeInTheDocument()
    expect(screen.queryByTitle('All PBIs assigned to sprints')).not.toBeInTheDocument()
  })
})
