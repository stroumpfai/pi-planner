import { vi } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { DndContext } from '@dnd-kit/core'
import { FeatureCard } from '../FeatureCard'
import { BoardEditScope } from '@/hooks/useCanEditBoard'
import { RowDimScope } from '@/hooks/useBoardFilterMatch'
import { useAuthStore } from '@/stores/authStore'
import { withRouter } from '@/test/router'
import { useFeature, useFeatures, useUpdateFeature, useSplitFeature, useCancelContinuation } from '@/hooks/useFeatures'
import { usePIs } from '@/hooks/usePIs'
import { usePBIs } from '@/hooks/usePBIs'
import { useSwimlinesForPI } from '@/hooks/useSwimlinesAndGroups'
import { useEffortUnit } from '@/hooks/useProjects'
import { OPEN_PRESS_MAX_MS } from '@/hooks/usePressToOpen'
import { NO_TEAM_STRIP, teamColor } from '@/utils/teamColors'
import type { Feature, ProjectTeam } from '@/types'

// The teams serving the project. None by default: the owner field draws nothing
// (ADR 0027) and every card carries the dashed no-team strip.
const teams = vi.hoisted(() => ({ list: [] as ProjectTeam[] }))
vi.mock('@/hooks/useProjectTeams', () => ({ useProjectTeams: () => ({ data: teams.list }) }))
vi.mock('@/hooks/useIncrementTerm', async () => {
  const { DEFAULT_TERM } = await import('@/utils/incrementTerm')
  return { useIncrementTerm: () => DEFAULT_TERM }
})
vi.mock('@/hooks/useFeatures')
vi.mock('@/hooks/usePIs')
vi.mock('@/hooks/usePBIs')
vi.mock('@/hooks/useSwimlinesAndGroups')
vi.mock('@/hooks/useProjects')
// The State dropdown inside the feature modal queries the project's State Lists;
// this file renders without a QueryClientProvider.
vi.mock('@/hooks/useStates', () => ({
  useStates: () => ({ data: [], isLoading: false }),
  useStatesForType: () => ({ states: [], isLoading: false }),
}))

const renderWithDnd = (ui: React.ReactElement) => render(withRouter(<DndContext>{ui}</DndContext>, '/projects/p-1/pis/pi-1'))

const baseFeature: Feature = {
  system_id: 'f-1',
  id: 101,
  title: 'Auth Feature',
  description: null,
  effort: 5,
  location: 'pi',
  pi_id: 'pi-1',
  swimlane_id: 'sw-1',
  continued_from_feature_id: null,
  project_id: 'p-1',
  created_at: '2026-01-01T00:00:00Z',
  modified_at: '2026-01-01T00:00:00Z',
}

const continuationFeature: Feature = {
  ...baseFeature,
  system_id: 'f-2',
  title: 'Auth Feature',
  pi_id: 'pi-2',
  swimlane_id: 'sw-2',
  continued_from_feature_id: 'f-1',
}

const PIS = [
  { system_id: 'pi-1', project_id: 'p-1', name: 'PI 1', description: null, state: 'in_progress', start_date: null, end_date: null, created_at: '', modified_at: '', total_effort: 0, total_available: 0 },
  { system_id: 'pi-2', project_id: 'p-1', name: 'PI 2', description: null, state: 'draft', start_date: null, end_date: null, created_at: '', modified_at: '', total_effort: 0, total_available: 0 },
  { system_id: 'pi-3', project_id: 'p-1', name: 'PI 3', description: null, state: 'draft', start_date: null, end_date: null, created_at: '', modified_at: '', total_effort: 0, total_available: 0 },
]

function mockCommonHooks(allFeatures: Feature[]) {
  vi.mocked(useFeatures).mockReturnValue({ data: allFeatures } as ReturnType<typeof useFeatures>)
  vi.mocked(usePIs).mockReturnValue({ data: PIS } as ReturnType<typeof usePIs>)
  vi.mocked(usePBIs).mockReturnValue({ data: [] } as unknown as ReturnType<typeof usePBIs>)
  vi.mocked(useSwimlinesForPI).mockReturnValue({ data: [] } as unknown as ReturnType<typeof useSwimlinesForPI>)
  vi.mocked(useEffortUnit).mockReturnValue('pts')
  vi.mocked(useUpdateFeature).mockReturnValue({
    mutate: vi.fn(),
    mutateAsync: vi.fn().mockResolvedValue(undefined),
    isPending: false,
  } as unknown as ReturnType<typeof useUpdateFeature>)
  vi.mocked(useSplitFeature).mockReturnValue({
    mutateAsync: vi.fn(),
    isPending: false,
  } as unknown as ReturnType<typeof useSplitFeature>)
  vi.mocked(useCancelContinuation).mockReturnValue({
    mutate: cancelMutate,
    isPending: false,
  } as unknown as ReturnType<typeof useCancelContinuation>)
}

let cancelMutate = vi.fn()

const BOREALIS: ProjectTeam = { team_id: 't-b', name: 'Borealis', color: 'teal', available_source: 'manual' }
const CASSINI: ProjectTeam = { team_id: 't-c', name: 'Cassini', color: 'orange', available_source: 'manual', is_default: true }

beforeEach(() => {
  vi.clearAllMocks()
  teams.list = []
  cancelMutate = vi.fn()
  useAuthStore.setState({ user: null, isEditing: false })
})

describe('FeatureCard continuation badges', () => {
  it('shows no badge when the feature has no continuation link', () => {
    mockCommonHooks([baseFeature])
    renderWithDnd(<FeatureCard feature={baseFeature} projectId="p-1" />)
    expect(screen.queryByText(/also in/i)).not.toBeInTheDocument()
  })

  it('lists the predecessor PI on the continuation feature', () => {
    mockCommonHooks([baseFeature, continuationFeature])
    renderWithDnd(<FeatureCard feature={continuationFeature} projectId="p-1" />)
    expect(screen.getByText(/also in/i)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'PI 1' })).toBeInTheDocument()
  })

  it('lists the successor PI on the original feature', () => {
    mockCommonHooks([baseFeature, continuationFeature])
    renderWithDnd(<FeatureCard feature={baseFeature} projectId="p-1" />)
    expect(screen.getByText(/also in/i)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'PI 2' })).toBeInTheDocument()
  })

  it('jumps to the linked PI when a PI is clicked', async () => {
    mockCommonHooks([baseFeature, continuationFeature])
    renderWithDnd(<FeatureCard feature={baseFeature} projectId="p-1" />)
    fireEvent.click(screen.getByRole('link', { name: 'PI 2' }))
    expect(screen.getByTestId('location')).toHaveTextContent('/projects/p-1/pis/pi-2')
  })

  it('lists each continuation PI as its own link', () => {
    const secondContinuation: Feature = { ...continuationFeature, system_id: 'f-3', pi_id: 'pi-3' }
    mockCommonHooks([baseFeature, continuationFeature, secondContinuation])
    renderWithDnd(<FeatureCard feature={baseFeature} projectId="p-1" />)
    expect(screen.getByRole('link', { name: 'PI 2' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'PI 3' })).toBeInTheDocument()
  })

  it('lists the whole chain (both directions) except the PI being viewed', () => {
    // A(pi-1) → B(pi-2) → C(pi-3); rendering the middle feature B.
    const chainEnd: Feature = { ...baseFeature, system_id: 'f-3', pi_id: 'pi-3', continued_from_feature_id: 'f-2' }
    mockCommonHooks([baseFeature, continuationFeature, chainEnd])
    renderWithDnd(<FeatureCard feature={continuationFeature} projectId="p-1" />)
    expect(screen.getByRole('link', { name: 'PI 1' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'PI 3' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'PI 2' })).not.toBeInTheDocument()
  })
})

describe('FeatureCard cancel-continuation action', () => {
  const grandchild: Feature = { ...continuationFeature, system_id: 'f-3', pi_id: 'pi-2', continued_from_feature_id: 'f-2' }

  it('offers cancel on a leaf continuation while editing', () => {
    mockCommonHooks([baseFeature, continuationFeature])
    useAuthStore.setState({ user: null, isEditing: true })
    renderWithDnd(<FeatureCard feature={continuationFeature} projectId="p-1" />)
    expect(screen.getByText('✕ cancel')).toBeInTheDocument()
  })

  it('hides cancel when not editing', () => {
    mockCommonHooks([baseFeature, continuationFeature])
    renderWithDnd(<FeatureCard feature={continuationFeature} projectId="p-1" />)
    expect(screen.queryByText('✕ cancel')).not.toBeInTheDocument()
  })

  it('hides cancel on a non-leaf continuation (split further downstream)', () => {
    mockCommonHooks([baseFeature, continuationFeature, grandchild])
    useAuthStore.setState({ user: null, isEditing: true })
    renderWithDnd(<FeatureCard feature={continuationFeature} projectId="p-1" />)
    expect(screen.queryByText('✕ cancel')).not.toBeInTheDocument()
  })

  it('confirming calls the cancel mutation with the feature id', () => {
    mockCommonHooks([baseFeature, continuationFeature])
    useAuthStore.setState({ user: null, isEditing: true })
    renderWithDnd(<FeatureCard feature={continuationFeature} projectId="p-1" />)
    fireEvent.click(screen.getByText('✕ cancel'))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel continuation' }))
    expect(cancelMutate).toHaveBeenCalledWith('f-2', expect.anything())
  })
})

describe('FeatureCard opens on a press, like a story card', () => {
  const face = () => screen.getByRole('button', { name: 'Auth Feature — open' })

  it('opens an editable form when holding the lock', async () => {
    mockCommonHooks([baseFeature])
    useAuthStore.setState({ user: null, isEditing: true })
    renderWithDnd(<FeatureCard feature={baseFeature} projectId="p-1" />)

    fireEvent.pointerDown(face())
    fireEvent.click(face())

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByLabelText(/title/i)).toHaveValue('Auth Feature')
    expect(within(dialog).getByLabelText(/title/i)).toBeEnabled()
    expect(within(dialog).getByRole('button', { name: /save/i })).toBeInTheDocument()
  })

  it('opens a read-only form when not holding the lock', async () => {
    mockCommonHooks([baseFeature])
    renderWithDnd(<FeatureCard feature={baseFeature} projectId="p-1" />)

    fireEvent.click(face())

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByLabelText(/title/i)).toBeDisabled()
    expect(within(dialog).queryByRole('button', { name: /save/i })).not.toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: /close/i })).toBeInTheDocument()
  })

  it('opens on Enter', async () => {
    mockCommonHooks([baseFeature])
    renderWithDnd(<FeatureCard feature={baseFeature} projectId="p-1" />)
    fireEvent.keyDown(face(), { key: 'Enter' })
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
  })

  it('does not open after a long hold (a drag the user abandoned)', () => {
    mockCommonHooks([baseFeature])
    useAuthStore.setState({ user: null, isEditing: true })
    renderWithDnd(<FeatureCard feature={baseFeature} projectId="p-1" />)
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000)
    fireEvent.pointerDown(face())
    now.mockReturnValue(1_000 + OPEN_PRESS_MAX_MS + 1)
    fireEvent.click(face())
    now.mockRestore()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('has no separate Edit / View-details button', () => {
    mockCommonHooks([baseFeature])
    useAuthStore.setState({ user: null, isEditing: true })
    renderWithDnd(<FeatureCard feature={baseFeature} projectId="p-1" />)
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'View details' })).not.toBeInTheDocument()
  })

  it('does not open from the PBI toggle or the Backlog action', () => {
    mockCommonHooks([baseFeature])
    useAuthStore.setState({ user: null, isEditing: true })
    renderWithDnd(<FeatureCard feature={baseFeature} projectId="p-1" />)
    fireEvent.click(screen.getByTitle('Select PBIs to group'))
    fireEvent.click(screen.getByRole('button', { name: '← Backlog' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})

describe('FeatureCard grouping', () => {
  it('offers no empty group: nothing to create until a PBI is ticked', () => {
    mockCommonHooks([baseFeature])
    vi.mocked(usePBIs).mockReturnValue({
      data: [{ system_id: 'p-1', id: 1, title: 'Login', group_id: null, parent_feature_system_id: 'f-1', item_type: 'story', effort: null }],
      isLoading: false,
    } as unknown as ReturnType<typeof usePBIs>)
    vi.mocked(useFeature).mockReturnValue({ data: undefined } as unknown as ReturnType<typeof useFeature>)
    useAuthStore.setState({ user: null, isEditing: true })
    renderWithDnd(<FeatureCard feature={baseFeature} projectId="p-1" />)
    fireEvent.click(screen.getByTitle('Select PBIs to group'))
    expect(screen.queryByRole('button', { name: /new group/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /\+ group/i })).not.toBeInTheDocument()
  })
})

describe('FeatureCard move-to-PI action', () => {
  it('is hidden until PBIs are selected, even with the PBI panel expanded', () => {
    mockCommonHooks([baseFeature])
    useAuthStore.setState({ user: null, isEditing: true })
    renderWithDnd(<FeatureCard feature={baseFeature} projectId="p-1" />)
    fireEvent.click(screen.getByTitle('Select PBIs to group'))
    expect(screen.queryByText(/move .* pbi.* to pi/i)).not.toBeInTheDocument()
  })

  it('is not offered for a backlog feature even when editing', () => {
    mockCommonHooks([{ ...baseFeature, location: 'backlog', pi_id: null, swimlane_id: null }])
    useAuthStore.setState({ user: null, isEditing: true })
    renderWithDnd(<FeatureCard feature={{ ...baseFeature, location: 'backlog', pi_id: null, swimlane_id: null }} projectId="p-1" />)
    fireEvent.click(screen.getByTitle('Select PBIs to group'))
    expect(screen.queryByText(/move .* pbi.* to pi/i)).not.toBeInTheDocument()
  })
})

describe('FeatureCard dragging', () => {
  const handle = (container: HTMLElement) => container.querySelector('[aria-roledescription="draggable"]')
  const storyCard = () => screen.getByRole('button', { name: 'Login — open' })

  /** One unplaced story, so the expanded panel has a row that could be dragged to a sprint. */
  function withOneStory() {
    vi.mocked(usePBIs).mockReturnValue({
      data: [{ system_id: 'p-1', id: 1, title: 'Login', group_id: null, parent_feature_system_id: 'f-1', item_type: 'story', effort: null }],
      isLoading: false,
    } as unknown as ReturnType<typeof usePBIs>)
    vi.mocked(useFeature).mockReturnValue({ data: undefined } as unknown as ReturnType<typeof useFeature>)
  }

  it('drags in edit mode, and offers its stories to drag to a sprint', () => {
    mockCommonHooks([baseFeature])
    withOneStory()
    useAuthStore.setState({ user: null, isEditing: true })
    const { container } = renderWithDnd(<FeatureCard feature={baseFeature} projectId="p-1" />)
    expect(handle(container)).toHaveAttribute('aria-disabled', 'false')
    fireEvent.click(screen.getByTitle('Select PBIs to group'))
    expect(storyCard()).toHaveAttribute('aria-disabled', 'false')
  })

  it('does not drag for a reader', () => {
    mockCommonHooks([baseFeature])
    const { container } = renderWithDnd(<FeatureCard feature={baseFeature} projectId="p-1" />)
    expect(handle(container)).toHaveAttribute('aria-disabled', 'true')
  })

  it('does not drag on a closed PI, nor offer its stories to drag to a sprint', () => {
    mockCommonHooks([baseFeature])
    withOneStory()
    useAuthStore.setState({ user: null, isEditing: true })
    const { container } = renderWithDnd(<BoardEditScope piClosed><FeatureCard feature={baseFeature} projectId="p-1" /></BoardEditScope>)
    expect(handle(container)).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(screen.getByTitle('Select PBIs to group'))
    expect(storyCard()).toHaveAttribute('aria-disabled', 'true')
  })
})

describe('FeatureCard stories to place', () => {
  const story = (id: string, groupId: string | null) => ({
    system_id: id, id: null, title: `Story ${id}`, group_id: groupId, parent_feature_system_id: 'f-1', item_type: 'story', effort: 2,
  })
  const withStories = (...stories: ReturnType<typeof story>[]) =>
    vi.mocked(usePBIs).mockReturnValue({ data: stories, isLoading: false } as unknown as ReturnType<typeof usePBIs>)

  beforeEach(() => {
    vi.mocked(useFeature).mockReturnValue({ data: undefined } as unknown as ReturnType<typeof useFeature>)
  })

  it('counts the stories still to place on the collapsed card', () => {
    mockCommonHooks([baseFeature])
    withStories(story('a', null), story('b', 'g-1'), story('c', null))
    renderWithDnd(<FeatureCard feature={baseFeature} projectId="p-1" />)
    expect(screen.getByTitle('Select PBIs to group')).toHaveTextContent(/^2 to place$/)
    expect(screen.queryByTitle('All PBIs assigned to sprints')).not.toBeInTheDocument()
  })

  it('keeps the feature effort and shows ✓ once every story is placed', () => {
    mockCommonHooks([baseFeature])
    withStories(story('a', 'g-1'), story('b', 'g-2'))
    renderWithDnd(<FeatureCard feature={baseFeature} projectId="p-1" />)
    expect(screen.getByTitle('Select PBIs to group')).toHaveTextContent(/^All placed$/)
    expect(screen.getByText('5pts')).toBeInTheDocument()
    expect(screen.getByTitle('All PBIs assigned to sprints')).toBeInTheDocument()
  })

  it('says so when the feature has no stories', () => {
    mockCommonHooks([baseFeature])
    withStories()
    renderWithDnd(<FeatureCard feature={baseFeature} projectId="p-1" />)
    expect(screen.getByTitle('Select PBIs to group')).toHaveTextContent(/^No PBIs$/)
  })

  it('leaves a ticked story out of "+ Group" once it is placed', () => {
    mockCommonHooks([baseFeature])
    withStories(story('a', null), story('b', null))
    useAuthStore.setState({ user: null, isEditing: true })
    const { rerender } = renderWithDnd(<FeatureCard feature={baseFeature} projectId="p-1" />)
    fireEvent.click(screen.getByTitle('Select PBIs to group'))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Story a' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Story b' }))
    expect(screen.getByRole('button', { name: '+ Group 2 PBIs' })).toBeInTheDocument()

    withStories(story('a', 'g-1'), story('b', null))
    rerender(withRouter(<DndContext><FeatureCard feature={baseFeature} projectId="p-1" /></DndContext>, '/projects/p-1/pis/pi-1'))
    expect(screen.getByRole('button', { name: '+ Group 1 PBI' })).toBeInTheDocument()
  })
})

describe('FeatureCard owner strip', () => {
  const face = () => screen.getByRole('button', { name: 'Auth Feature — open' })
  const card = () => face().parentElement!

  it("shows the feature's own team, in colour, in the tooltip and as the face's description", () => {
    teams.list = [BOREALIS, CASSINI]
    mockCommonHooks([{ ...baseFeature, team_id: 't-b' }])
    renderWithDnd(<FeatureCard feature={{ ...baseFeature, team_id: 't-b' }} projectId="p-1" />)
    expect(card()).toHaveClass(...teamColor('teal').strip.split(' '))
    expect(card()).toHaveAttribute('title', 'Team: Borealis')
    expect(screen.getByText('Auth Feature')).toHaveAttribute('title', 'Auth Feature\nTeam: Borealis')
    expect(face()).toHaveAccessibleDescription(/Team: Borealis$/)
  })

  it("follows the project's default team without a team of its own", () => {
    teams.list = [BOREALIS, CASSINI]
    mockCommonHooks([baseFeature])
    renderWithDnd(<FeatureCard feature={baseFeature} projectId="p-1" />)
    expect(card()).toHaveClass(...teamColor('orange').strip.split(' '))
    expect(face()).toHaveAccessibleDescription(/Team: Cassini$/)
  })

  it('is the same for a feature and its continuation: the lineage has no colour', () => {
    teams.list = [BOREALIS, CASSINI]
    mockCommonHooks([baseFeature, { ...continuationFeature, team_id: 't-b' }])
    renderWithDnd(<FeatureCard feature={{ ...continuationFeature, team_id: 't-b' }} projectId="p-1" />)
    expect(card()).toHaveClass(...teamColor('teal').strip.split(' '))
  })

  it('carries the dashed strip on a project no team serves', () => {
    mockCommonHooks([baseFeature])
    renderWithDnd(<FeatureCard feature={baseFeature} projectId="p-1" />)
    expect(card()).toHaveClass(...NO_TEAM_STRIP.split(' '))
    expect(card().className).not.toMatch(/team-/)
    expect(card()).toHaveAttribute('title', 'No team')
    expect(face()).toHaveAccessibleDescription(/No team$/)
  })
})

describe('FeatureCard under the board filter', () => {
  const face = () => screen.getByRole('button', { name: 'Auth Feature — open' })
  const card = () => face().parentElement!
  const HALF = '[&>:not([data-stories])]:opacity-60'
  const stories = [
    { system_id: 'a', id: null, title: 'Story a', group_id: null, parent_feature_system_id: 'f-1', item_type: 'story', effort: 2 },
    { system_id: 'b', id: null, title: 'Story b', group_id: null, parent_feature_system_id: 'f-1', item_type: 'story', effort: 2 },
  ]

  beforeEach(() => {
    mockCommonHooks([baseFeature])
    vi.mocked(usePBIs).mockReturnValue({ data: stories, isLoading: false } as unknown as ReturnType<typeof usePBIs>)
    vi.mocked(useFeature).mockReturnValue({ data: undefined } as unknown as ReturnType<typeof useFeature>)
  })

  it('is not dimmed when it matches, or with no filter', () => {
    renderWithDnd(
      <RowDimScope match={{ lit: true, featureMatches: true, storyIds: new Set(['a']) }} lit>
        <FeatureCard feature={baseFeature} projectId="p-1" />
      </RowDimScope>,
    )
    expect(card()).not.toHaveClass(HALF)
    expect(card()).not.toHaveAttribute('data-filter-dim')
  })

  it('steps half back when its row is lit only through its stories — but not its story list', () => {
    renderWithDnd(
      <RowDimScope match={{ lit: true, featureMatches: false, storyIds: new Set(['a']) }} lit>
        <FeatureCard feature={baseFeature} projectId="p-1" />
      </RowDimScope>,
    )
    // Every part of the card but the story list: the stories in it dim, or not, by themselves.
    expect(card()).toHaveClass(HALF)
    expect(card()).toHaveAttribute('data-filter-dim', 'half')

    fireEvent.click(screen.getByTitle('Select PBIs to group'))
    const litStory = screen.getByRole('button', { name: 'Story a — open' }).parentElement!
    const dimStory = screen.getByRole('button', { name: 'Story b — open' }).parentElement!
    expect(litStory.closest('[data-stories]')).not.toBeNull()
    expect(litStory.closest('[data-stories]')!.parentElement).toBe(card())
    expect(litStory).not.toHaveClass('opacity-30')
    expect(dimStory).toHaveClass('opacity-30')
  })

  it('adds nothing inside a row that is dimmed whole', () => {
    renderWithDnd(
      <RowDimScope match={{ lit: false, featureMatches: false, storyIds: new Set() }} lit={false}>
        <FeatureCard feature={baseFeature} projectId="p-1" />
      </RowDimScope>,
    )
    expect(card()).not.toHaveClass(HALF)
  })
})
