import { vi } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { DragEndEvent, DragStartEvent } from '@dnd-kit/core'
import type * as dndCore from '@dnd-kit/core'
import { PIBoardPage } from '../PIBoardPage'
import { useAuthStore } from '@/stores/authStore'
import { groupsApi } from '@/services/groups'
import { pbisApi } from '@/services/pbis'
import { boardCollision } from '@/utils/boardDrop'

const stamps = { created_at: '2026-01-01T00:00:00Z', last_login_at: null, password_changed_at: null }

// dnd-kit produces the drag events; this spec is about what the board does with
// them. Stubbing DndContext hands us the real handlers to call with synthetic
// payloads — no browser, and it still proves the handlers are wired up.
const captured: {
  onDragStart?: (e: DragStartEvent) => void
  onDragEnd?: (e: DragEndEvent) => void
  autoScroll?: { threshold?: { x: number; y: number } }
  collisionDetection?: unknown
} = {}

// No team serves these projects, so there is no push status to show.
vi.mock('@/services/teamPush', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/teamPush')>()
  return { ...actual, teamPushApi: { ...actual.teamPushApi, status: vi.fn().mockResolvedValue([]) } }
})

vi.mock('@dnd-kit/core', async (importOriginal) => {
  const actual = await importOriginal<typeof dndCore>()
  return {
    ...actual,
    DndContext: (props: {
      children: React.ReactNode
      onDragStart?: (e: DragStartEvent) => void
      onDragEnd?: (e: DragEndEvent) => void
      autoScroll?: { threshold?: { x: number; y: number } }
      collisionDetection?: unknown
    }) => {
      captured.onDragStart = props.onDragStart
      captured.onDragEnd = props.onDragEnd
      captured.autoScroll = props.autoScroll
      captured.collisionDetection = props.collisionDetection
      return <div>{props.children}</div>
    },
    // The testid is on the stub, not on production markup: it is the only way to
    // read the overlay's label without matching text elsewhere on the board.
    DragOverlay: ({ children }: { children?: React.ReactNode }) => (
      <div data-testid="drag-overlay">{children}</div>
    ),
  }
})

// Children that mount their own droppables or fetch on render.
vi.mock('@/components/SwimlaneRow', () => ({ SwimlaneRow: () => <div>swimlane row</div> }))
vi.mock('@/components/BacklogPanel', () => ({ BacklogPanel: () => <div>backlog</div> }))
vi.mock('@/components/PITimelineRow', () => ({ PITimelineRow: () => <div>events</div> }))
vi.mock('@/components/BoardTimeOverlay', () => ({ BoardTimeOverlay: () => null }))
// Listens to dnd-kit's monitor, which the stubbed DndContext doesn't provide; its own spec covers it.
vi.mock('@/components/ActionTray', () => ({ ActionTray: () => <div>action tray</div> }))
vi.mock('@/components/BoardScrollSurface', () => ({
  BoardScrollSurface: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
}))

vi.mock('@/services/groups', () => ({ groupsApi: { update: vi.fn() } }))
vi.mock('@/services/pbis', () => ({ pbisApi: { place: vi.fn() } }))

const hooks = vi.hoisted(() => ({
  moveFeature: vi.fn(),
  moveGroup: vi.fn(),
  placeStory: vi.fn(),
  reorderSwimlanes: vi.fn(),
  returnCard: vi.fn(),
  deleteCard: vi.fn(),
  deleteFeature: vi.fn(),
  deletePBI: vi.fn(),
}))

// The drops' cache patching, rollback and error toasts are useBoardDrops' own spec;
// this one checks which drop each gesture asks for.
vi.mock('@/hooks/useBoardDrops', () => ({
  useMoveFeature: () => ({ mutate: hooks.moveFeature }),
  useMoveGroup: () => ({ mutate: hooks.moveGroup }),
  usePlaceStory: () => ({ mutate: hooks.placeStory }),
  useReorderSwimlanes: () => ({ mutate: hooks.reorderSwimlanes }),
  useReturnCard: () => ({ mutate: hooks.returnCard }),
  useDeleteCard: () => ({ mutate: hooks.deleteCard }),
  isOptimisticGroup: () => false,
}))

const fakePi = { system_id: 'pi-1', name: 'Q1', state: 'in_progress', project_id: 'proj-1' }
const piState = { current: fakePi as { system_id: string; name: string; state: string; project_id: string } }

const swimlaneA = { system_id: 'sw-1', pi_id: 'pi-1', name: 'Team A', position: 0 }
const swimlaneB = { system_id: 'sw-2', pi_id: 'pi-1', name: 'Team B', position: 1 }
const swimlaneC = { system_id: 'sw-3', pi_id: 'pi-1', name: 'Team C', position: 2 }

vi.mock('@/hooks/usePIs', () => ({ usePIs: () => ({ data: [piState.current] }) }))
vi.mock('@/hooks/useSwimlinesAndGroups', () => ({
  useSwimlinesForPI: () => ({ data: [swimlaneA, swimlaneB, swimlaneC] }),
  useCreateSwimline: () => ({ mutate: vi.fn() }),
  useUpdateSwimline: () => ({ mutate: vi.fn() }),
  useDeleteSwimline: () => ({ mutate: vi.fn() }),
  useGroupsForSwimline: () => ({ data: [] }),
  useCreateGroup: () => ({ mutate: vi.fn() }),
  useUpdateGroup: () => ({ mutate: vi.fn() }),
  useDeleteGroup: () => ({ mutate: vi.fn() }),
}))
vi.mock('@/hooks/useSprints', () => ({ useSprints: () => ({ data: [], isLoading: false }) }))
vi.mock('@/hooks/useHolidays', () => ({ usePIHolidays: () => ({ data: undefined }) }))
vi.mock('@/hooks/useFeatures', () => ({
  useFeatures: () => ({ data: [{ system_id: 'f-1', id: 101, title: 'Auth', location: 'pi', pi_id: 'pi-1', swimlane_id: 'sw-1' }] }),
  useSplitFeature: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCarryFeature: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCarryPlan: () => ({ data: { feature_system_id: 'f-1', pi_id: 'pi-1', stories: [] }, isLoading: false }),
  useDeleteFeature: () => ({ mutate: hooks.deleteFeature, isPending: false }),
  useDeletionPreview: () => ({
    data: { features: [{ system_id: 'f-1', id: 101, title: 'Auth', pi_id: 'pi-1', pi_name: 'Q1', is_continuation: false, stories: [] }], story_count: 0, group_count: 0 },
    isLoading: false,
    isError: false,
  }),
}))
vi.mock('@/hooks/usePBIs', () => ({ useDeletePBI: () => ({ mutate: hooks.deletePBI }) }))
vi.mock('@/hooks/useProjects', () => ({
  useEffortUnit: () => 'pts',
  useProject: () => ({ data: { name: 'Demo' } }),
}))
vi.mock('@/hooks/useMaxTextWidth', () => ({ useMaxTextWidth: () => 120 }))
// The board's filter reads the whole project; nothing is filtered here, and its own tests cover it.
vi.mock('@/hooks/useBoardFilterContext', async () => {
  const { EMPTY_FILTER } = await import('@/utils/boardFilter')
  const idle = { projectId: 'proj-1', piId: 'pi-1', filter: EMPTY_FILTER, teams: [], matches: null, count: null }
  return { useBoardFilterContext: () => idle }
})

// ── Drag payload factories ───────────────────────────────────────────────────

/** Fire a drag start and let the overlay render. */
function startDrag(data: Record<string, unknown>) {
  act(() => captured.onDragStart!({ active: { data: { current: data } } } as unknown as DragStartEvent))
}

const overlay = () => within(screen.getByTestId('drag-overlay'))

type Data = Record<string, unknown>
const drag = (activeData: Data, overData?: Data, ids = { active: 'a', over: 'o' }) =>
  ({
    active: { id: ids.active, data: { current: activeData } },
    over: overData === undefined ? null : { id: ids.over, data: { current: overData } },
  }) as unknown as DragEndEvent

const feature = (over: Data | undefined, from: Data = { fromLocation: 'pi', fromSwimlaneId: 'sw-1' }) =>
  drag({ type: 'feature', featureId: 'f-1', ...from }, over)

const featurezone = (swimlaneId: string) => ({ type: 'featurezone', swimlaneId, piId: 'pi-1' })
const sprintcell = (swimlaneId: string, sprintIndex?: number, featureId = 'f-1') =>
  ({ type: 'sprintcell', swimlaneId, featureId, sprintIndex })

let queryClient: QueryClient

function renderBoard({ editing = true, piStateValue = 'in_progress' } = {}) {
  piState.current = { ...fakePi, state: piStateValue }
  useAuthStore.setState({
    user: { username: 'u', role: 'admin', display_name: 'U', ...stamps },
    isEditing: editing,
  })
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
  render(<PIBoardPage projectId="proj-1" piId="pi-1" />, { wrapper })
}

describe('PIBoardPage drag handling', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(groupsApi.update).mockResolvedValue(undefined as never)
    vi.mocked(pbisApi.place).mockResolvedValue(undefined as never)
  })

  // ── handleDragStart: the overlay label ─────────────────────────────────────

  it('labels a dragged feature with its user ID and title', () => {
    renderBoard()
    startDrag({ type: 'feature', featureId: 'f-1' })
    expect(overlay().getByText('[101] Auth')).toBeInTheDocument()
  })

  it('falls back to "Feature" for a feature it cannot find', () => {
    renderBoard()
    startDrag({ type: 'feature', featureId: 'gone' })
    expect(overlay().getByText('Feature')).toBeInTheDocument()
  })

  it('labels a dragged swimlane with its name', () => {
    renderBoard()
    startDrag({ type: 'swimlane', swimlaneId: 'sw-2' })
    expect(overlay().getByText('Team B')).toBeInTheDocument()
  })

  it('falls back to "Swimlane" for a swimlane it cannot find', () => {
    renderBoard()
    startDrag({ type: 'swimlane', swimlaneId: 'gone' })
    expect(overlay().getByText('Swimlane')).toBeInTheDocument()
  })

  it('labels a dragged group and a dragged PBI', () => {
    renderBoard()
    startDrag({ type: 'group', groupId: 'g-7-uuid', label: 'Group 7' })
    expect(overlay().getByText('Group 7')).toBeInTheDocument()
    // The overlay names the group; its system_id never reaches the UI.
    expect(overlay().queryByText('g-7-uuid')).not.toBeInTheDocument()

    startDrag({ type: 'pbi', pbiLabel: '[7] Login form' })
    expect(overlay().getByText('[7] Login form')).toBeInTheDocument()
  })

  it('clears the overlay when the drag ends', () => {
    renderBoard()
    startDrag({ type: 'feature', featureId: 'f-1' })
    act(() => captured.onDragEnd!(feature(undefined)))
    expect(overlay().queryByText('[101] Auth')).not.toBeInTheDocument()
  })

  it('resolves drops with the board collision, which only offers targets a drag can take', () => {
    renderBoard()
    expect(captured.collisionDetection).toBe(boardCollision)
  })

  // ── handleDragEnd: guards ──────────────────────────────────────────────────

  it('does nothing when the drag ends outside any drop zone', () => {
    renderBoard()
    captured.onDragEnd!(feature(undefined))
    expect(hooks.moveFeature).not.toHaveBeenCalled()
  })

  it('does nothing when the user does not hold the edit lock', () => {
    renderBoard({ editing: false })
    captured.onDragEnd!(feature(featurezone('sw-2')))
    expect(hooks.moveFeature).not.toHaveBeenCalled()
  })

  it('does nothing on a closed PI even while editing', () => {
    renderBoard({ piStateValue: 'closed' })
    captured.onDragEnd!(feature(featurezone('sw-2')))
    expect(hooks.moveFeature).not.toHaveBeenCalled()
  })

  // ── Feature drops ──────────────────────────────────────────────────────────

  it('moves a feature to the swimlane it was dropped on', () => {
    renderBoard()
    captured.onDragEnd!(feature(featurezone('sw-2')))
    expect(hooks.moveFeature).toHaveBeenCalledWith({ featureId: 'f-1', to: 'swimlane', swimlaneId: 'sw-2', piId: 'pi-1' })
  })

  it('ignores a feature dropped back on its own swimlane', () => {
    renderBoard()
    captured.onDragEnd!(feature(featurezone('sw-1')))
    expect(hooks.moveFeature).not.toHaveBeenCalled()
  })

  it('returns a feature to the backlog', () => {
    renderBoard()
    captured.onDragEnd!(feature({ type: 'backlog' }))
    expect(hooks.moveFeature).toHaveBeenCalledWith({ featureId: 'f-1', to: 'backlog' })
  })

  it('ignores a backlog feature dropped on the backlog', () => {
    renderBoard()
    captured.onDragEnd!(feature({ type: 'backlog' }, { fromLocation: 'backlog', fromSwimlaneId: null }))
    expect(hooks.moveFeature).not.toHaveBeenCalled()
  })

  it("moves a feature dropped on a feature column in another lane to that lane", () => {
    renderBoard()
    captured.onDragEnd!(feature({ type: 'storyhome', featureId: 'f-9', swimlaneId: 'sw-2' }))
    expect(hooks.moveFeature).toHaveBeenCalledWith({ featureId: 'f-1', to: 'swimlane', swimlaneId: 'sw-2', piId: 'pi-1' })
  })

  it("moves a feature dropped on a lane's header, collapsed or not", () => {
    renderBoard()
    captured.onDragEnd!(feature({ type: 'lanehead', swimlaneId: 'sw-3', piId: 'pi-1' }))
    expect(hooks.moveFeature).toHaveBeenCalledWith({ featureId: 'f-1', to: 'swimlane', swimlaneId: 'sw-3', piId: 'pi-1' })
  })

  it('ignores a feature dropped on a sprint cell', () => {
    renderBoard()
    captured.onDragEnd!(feature(sprintcell('sw-2', 1, 'f-9')))
    expect(hooks.moveFeature).not.toHaveBeenCalled()
  })

  // Going to the backlog deletes the feature's groups and takes its stories off
  // their sprints — no undo, so a feature with anything placed asks first.
  const placedStories = (n: number) =>
    queryClient.setQueryData(['pbis', 'proj-1', 'f-1'], [
      ...Array.from({ length: n }, (_, i) => ({ system_id: `p-${i}`, group_id: `g-${i}` })),
      { system_id: 'p-free', group_id: null },
    ])

  it.each([
    ['the backlog', { type: 'backlog' }],
    ['Backlog on the tray', { type: 'tray', action: 'backlog' }],
  ])('asks before sending a feature with placed stories to %s, then moves it on confirm', async (_, over) => {
    renderBoard()
    placedStories(2)
    act(() => captured.onDragEnd!(feature(over)))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Move "Auth" to the backlog?')).toBeInTheDocument()
    expect(within(dialog).getByText(/2 of its stories are placed in sprints/)).toBeInTheDocument()
    expect(hooks.moveFeature).not.toHaveBeenCalled()

    act(() => within(dialog).getByRole('button', { name: 'Move to backlog' }).click())
    expect(hooks.moveFeature).toHaveBeenCalledWith({ featureId: 'f-1', to: 'backlog' })
  })

  it('cancelling keeps the feature on the board', async () => {
    renderBoard()
    placedStories(1)
    act(() => captured.onDragEnd!(feature({ type: 'backlog' })))
    act(() => within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }).click())
    expect(hooks.moveFeature).not.toHaveBeenCalled()
  })

  it('sends a feature with nothing placed to the backlog without asking', () => {
    renderBoard()
    placedStories(0)
    captured.onDragEnd!(feature({ type: 'backlog' }))
    expect(hooks.moveFeature).toHaveBeenCalledWith({ featureId: 'f-1', to: 'backlog' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  // ── PBI → sprint cell ──────────────────────────────────────────────────────

  const pbiDrag = (over: Data, swimlaneId = 'sw-1') =>
    drag({ type: 'pbi', pbiId: 'pbi-1', pbiLabel: '[7] Login', featureId: 'f-1', swimlaneId }, over)

  it('places a PBI in the sprint cell it was dropped on', () => {
    renderBoard()
    captured.onDragEnd!(pbiDrag(sprintcell('sw-1', 2)))
    expect(hooks.placeStory).toHaveBeenCalledWith({ pbiId: 'pbi-1', swimlaneId: 'sw-1', featureId: 'f-1', sprintIndex: 2 })
  })

  it('refuses to place a PBI in another swimlane', () => {
    renderBoard()
    captured.onDragEnd!(pbiDrag(sprintcell('sw-2', 2)))
    expect(hooks.placeStory).not.toHaveBeenCalled()
  })

  it('treats a cell with no index as sprint 0', () => {
    renderBoard()
    captured.onDragEnd!(pbiDrag(sprintcell('sw-1')))
    expect(hooks.placeStory).toHaveBeenCalledWith(expect.objectContaining({ pbiId: 'pbi-1', sprintIndex: 0 }))
  })

  // ── Group → sprint cell ────────────────────────────────────────────────────

  const groupDrag = (over: Data, fromSprintIndex: number | null = 0) =>
    drag({ type: 'group', groupId: 'g-1', swimlaneId: 'sw-1', featureId: 'f-1', fromSprintIndex }, over)

  it('moves a group to the sprint it was dropped on', () => {
    renderBoard()
    captured.onDragEnd!(groupDrag(sprintcell('sw-1', 2)))
    expect(hooks.moveGroup).toHaveBeenCalledWith({ groupId: 'g-1', swimlaneId: 'sw-1', sprintIndex: 2 })
  })

  it('ignores a group dropped on a cell in another lane', () => {
    renderBoard()
    captured.onDragEnd!(groupDrag(sprintcell('sw-2', 2)))
    expect(hooks.moveGroup).not.toHaveBeenCalled()
  })

  it("ignores a group dropped on another feature's row", () => {
    renderBoard()
    captured.onDragEnd!(groupDrag(sprintcell('sw-1', 2, 'f-2')))
    expect(hooks.moveGroup).not.toHaveBeenCalled()
  })

  it("refuses to place a PBI in another feature's row", () => {
    renderBoard()
    captured.onDragEnd!(pbiDrag(sprintcell('sw-1', 2, 'f-2')))
    expect(hooks.placeStory).not.toHaveBeenCalled()
  })

  it('ignores a group dropped back on the sprint it came from', () => {
    renderBoard()
    captured.onDragEnd!(groupDrag(sprintcell('sw-1', 3), 3))
    expect(hooks.moveGroup).not.toHaveBeenCalled()
  })

  it('unassigns a group dropped on a cell with no index', () => {
    renderBoard()
    captured.onDragEnd!(groupDrag(sprintcell('sw-1'), 1))
    expect(hooks.moveGroup).toHaveBeenCalledWith({ groupId: 'g-1', swimlaneId: 'sw-1', sprintIndex: null })
  })

  // ── Story / group → its feature zone ──────────────────────────────────────

  const home = (featureId = 'f-1') => ({ type: 'storyhome', featureId, swimlaneId: 'sw-1' })
  const card = (extra: Data) =>
    ({ type: 'group', groupId: 'g-1', swimlaneId: 'sw-1', fromSprintIndex: 1, featureId: 'f-1', ...extra })

  it('unplaces a lone implicit story dropped on its feature zone', async () => {
    renderBoard()
    await act(async () => captured.onDragEnd!(drag(card({ storyId: 'pbi-1', isImplicit: true, label: 'Login', storyCount: 1 }), home())))
    expect(hooks.returnCard).toHaveBeenCalledWith({ groupId: 'g-1', swimlaneId: 'sw-1', unplacePbiId: 'pbi-1' })
  })

  it('ungroups straight away a group renamed to its only story', async () => {
    renderBoard()
    await act(async () => captured.onDragEnd!(drag(card({ storyId: 'pbi-1', isImplicit: false, label: 'Login', storyCount: 1 }), home())))
    expect(hooks.returnCard).toHaveBeenCalledWith({ groupId: 'g-1', swimlaneId: 'sw-1', unplacePbiId: null })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('asks before ungrouping a named group, then ungroups on confirm', async () => {
    renderBoard()
    act(() => captured.onDragEnd!(drag(card({ storyId: null, isImplicit: false, label: 'Reporting v2', storyCount: 2 }), home())))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Ungroup "Reporting v2"?')).toBeInTheDocument()
    expect(within(dialog).getByText(/Its 2 stories return to the feature zone/)).toBeInTheDocument()
    expect(hooks.returnCard).not.toHaveBeenCalled()

    act(() => within(dialog).getByRole('button', { name: 'Ungroup' }).click())
    expect(hooks.returnCard).toHaveBeenCalledWith({ groupId: 'g-1', swimlaneId: 'sw-1', unplacePbiId: null })
  })

  it('cancelling the confirmation keeps the group', async () => {
    renderBoard()
    act(() => captured.onDragEnd!(drag(card({ storyId: null, isImplicit: false, label: 'Reporting v2', storyCount: 2 }), home())))
    const dialog = await screen.findByRole('dialog')
    act(() => within(dialog).getByRole('button', { name: 'Cancel' }).click())
    expect(hooks.returnCard).not.toHaveBeenCalled()
  })

  it("ignores a card dropped on another feature's zone", () => {
    renderBoard()
    captured.onDragEnd!(drag(card({ storyId: 'pbi-1', isImplicit: true, label: 'Login', storyCount: 1 }), home('f-2')))
        expect(hooks.returnCard).not.toHaveBeenCalled()
  })

  // ── Story / group → the action tray ────────────────────────────────────────

  const tray = (action: string) => ({ type: 'tray', action })
  const twoStories = card({
    storyId: null, isImplicit: false, label: 'Reporting v2', storyCount: 2,
    stories: [{ id: 'p-2', label: '[2] Export' }, { id: 'p-3', label: '[3] Filter' }],
  })

  it('Return on the tray sends a lone story back, like the feature zone does', async () => {
    renderBoard()
    await act(async () => captured.onDragEnd!(drag(card({ storyId: 'pbi-1', isImplicit: true, label: 'Login', storyCount: 1 }), tray('return'))))
    expect(hooks.returnCard).toHaveBeenCalledWith({ groupId: 'g-1', swimlaneId: 'sw-1', unplacePbiId: 'pbi-1' })
  })

  it('Next PI opens the Move to PI modal for every story on the card', async () => {
    renderBoard()
    act(() => captured.onDragEnd!(drag(twoStories, tray('nextpi'))))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Move to PI')).toBeInTheDocument()
    expect(within(dialog).getByText(/2 PBIs will move/)).toBeInTheDocument()
  })

  it('Delete asks first, listing the stories, then deletes the group with them', async () => {
    renderBoard()
    act(() => captured.onDragEnd!(drag(twoStories, tray('delete'))))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Delete "Reporting v2" and its 2 stories?')).toBeInTheDocument()
    expect(hooks.deleteCard).not.toHaveBeenCalled()

    await act(async () => within(dialog).getByRole('button', { name: 'Delete 2 stories' }).click())
    expect(hooks.deleteCard).toHaveBeenCalledWith({ groupId: 'g-1', swimlaneId: 'sw-1' })
  })

  it('Delete on a lone story names the story', async () => {
    renderBoard()
    act(() => captured.onDragEnd!(drag(card({
      storyId: 'pbi-1', isImplicit: true, label: 'Login', storyCount: 1, stories: [{ id: 'pbi-1', label: '[9] Login' }],
    }), tray('delete'))))
    expect(within(await screen.findByRole('dialog')).getByText('Delete [9] Login?')).toBeInTheDocument()
  })

  // ── Feature card / feature-zone PBI → the action tray (ADR 0021) ────────────

  it('Backlog on the tray sends a board feature back to the backlog', () => {
    renderBoard()
    captured.onDragEnd!(feature(tray('backlog')))
    expect(hooks.moveFeature).toHaveBeenCalledWith({ featureId: 'f-1', to: 'backlog' })
  })

  it('Next PI on a feature opens the carry dialog', async () => {
    renderBoard()
    act(() => captured.onDragEnd!(feature(tray('nextpi'))))
    expect(within(await screen.findByRole('dialog')).getByText('Carry [101] Auth to a later PI')).toBeInTheDocument()
  })

  it('Delete on a feature asks first, then deletes it', async () => {
    renderBoard()
    act(() => captured.onDragEnd!(feature(tray('delete'))))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Delete [101] Auth and its 0 stories?')).toBeInTheDocument()
    expect(hooks.deleteFeature).not.toHaveBeenCalled()

    await act(async () => within(dialog).getByRole('button', { name: 'Delete feature' }).click())
    expect(hooks.deleteFeature).toHaveBeenCalledWith('f-1')
  })

  it('a backlog feature never reaches the tray', () => {
    renderBoard()
    captured.onDragEnd!(feature(tray('delete'), { fromLocation: 'backlog' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  const zonePbi = { type: 'pbi', pbiId: 'pbi-7', pbiLabel: 'Login', featureId: 'f-1', swimlaneId: 'sw-1' }

  it('Next PI on a PBI from the feature zone moves just that PBI', async () => {
    renderBoard()
    act(() => captured.onDragEnd!(drag(zonePbi, tray('nextpi'))))
    expect(within(await screen.findByRole('dialog')).getByText(/1 PBI will move/)).toBeInTheDocument()
  })

  it('Delete on a PBI from the feature zone asks first, then deletes it', async () => {
    renderBoard()
    act(() => captured.onDragEnd!(drag(zonePbi, tray('delete'))))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Delete Login?')).toBeInTheDocument()
    expect(hooks.deletePBI).not.toHaveBeenCalled()

    await act(async () => within(dialog).getByRole('button', { name: 'Delete story' }).click())
    expect(hooks.deletePBI).toHaveBeenCalledWith('pbi-7')
  })

  // ── Auto-scroll ────────────────────────────────────────────────────────────

  it('stops vertical auto-scroll while a story or group is dragged, and restores it after', () => {
    renderBoard()
    expect(captured.autoScroll?.threshold?.y).toBeGreaterThan(0)

    startDrag(card({ storyId: 'pbi-1', isImplicit: true, label: 'Login', storyCount: 1 }))
    expect(captured.autoScroll?.threshold).toEqual({ x: 0.2, y: 0 })

    act(() => captured.onDragEnd!(drag(card({}), undefined)))
    expect(captured.autoScroll?.threshold?.y).toBeGreaterThan(0)
  })

  it('keeps vertical auto-scroll for a feature drag', () => {
    renderBoard()
    startDrag({ type: 'feature', featureId: 'f-1' })
    expect(captured.autoScroll?.threshold?.y).toBeGreaterThan(0)
  })

  // ── Swimlane reorder ───────────────────────────────────────────────────────

  const swimlaneDrag = (activeId: string, overId: string) =>
    drag({ type: 'swimlane' }, { type: 'swimlane' }, { active: activeId, over: overId })

  it('reorders swimlanes, sending the moved lane and the new order', () => {
    renderBoard()
    captured.onDragEnd!(swimlaneDrag('swimlane:sw-1', 'swimlane:sw-3'))

    expect(hooks.reorderSwimlanes).toHaveBeenCalledWith({
      swimlineId: 'sw-1',
      order: ['sw-2', 'sw-3', 'sw-1'],
    })
  })

  it('ignores a swimlane dropped on itself', () => {
    renderBoard()
    captured.onDragEnd!(swimlaneDrag('swimlane:sw-1', 'swimlane:sw-1'))
    expect(hooks.reorderSwimlanes).not.toHaveBeenCalled()
  })

  it('ignores a reorder referencing a swimlane that is gone', () => {
    renderBoard()
    captured.onDragEnd!(swimlaneDrag('swimlane:sw-1', 'swimlane:gone'))
    expect(hooks.reorderSwimlanes).not.toHaveBeenCalled()
  })
})
