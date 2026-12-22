import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { BoardFilter } from '../BoardFilter'
import { BoardFilterProvider } from '@/hooks/useBoardFilterMatch'
import { useBoardFilter, useBoardFilterStore } from '@/stores/boardFilterStore'
import { EMPTY_FILTER, NO_STATE, NO_TEAM, type MatchCount } from '@/utils/boardFilter'
import { teamColor } from '@/utils/teamColors'
import type { ProjectTeam } from '@/types'

// The project calls its increments Quarters: no user-facing text may say "PI".
vi.mock('@/hooks/useIncrementTerm', () => ({
  useIncrementTerm: () => ({ One: 'Quarter', Many: 'Quarters', one: 'quarter', many: 'quarters', aOne: 'a quarter', AOne: 'A quarter' }),
}))

const BOREALIS: ProjectTeam = { team_id: 't-b', name: 'Borealis', color: 'teal', available_source: 'manual' }
const CASSINI: ProjectTeam = { team_id: 't-c', name: 'Cassini', color: 'orange', available_source: 'manual', is_default: true }

interface BoardProps {
  readonly teams?: readonly ProjectTeam[]
  readonly count?: MatchCount | null
}

/** The board around the filter: the stored selection, as `useBoardFilterContext` hands it on. */
function Board({ teams = [BOREALIS, CASSINI], count = { matching: 7, total: 14 } }: BoardProps) {
  const filter = useBoardFilter('pi-1')
  return (
    <BoardFilterProvider value={{ projectId: 'p-1', piId: 'pi-1', filter, teams, matches: null, count }}>
      <BoardFilter />
    </BoardFilterProvider>
  )
}

const store = () => useBoardFilterStore.getState()
const selection = () => store().filters['pi-1'] ?? EMPTY_FILTER
const filterButton = () => screen.getByRole('button', { name: /^Filter/ })
const openMenu = async () => {
  await userEvent.click(filterButton())
  return screen.findByRole('menu')
}
const box = (name: string) => screen.getByRole('menuitemcheckbox', { name })
const chips = () => screen.queryByRole('group', { name: 'Active filters' })
const shownCount = () => document.querySelector('[data-match-count]')
const chipNames = () => (chips() ? within(chips()!).queryAllByRole('button').filter((b) => !b.getAttribute('aria-label')).map((b) => b.textContent) : [])

/* Layout, which jsdom has none of: the chips' own width, the count and Clear's, and the room the row leaves. */
const layout: Record<string, number> = { chips: 0, tail: 0, spare: 0 }
const observers = new Set<ResizeObserverCallback>()
const resize = () => act(() => observers.forEach((notify) => notify([], {} as ResizeObserver)))

beforeEach(() => {
  localStorage.clear()
  useBoardFilterStore.setState({ filters: {} })
  Object.assign(layout, { chips: 0, tail: 0, spare: 0 })
  observers.clear()
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const width = layout[this.dataset.fit ?? ''] ?? 0
    return { width, height: 0, top: 0, left: 0, right: width, bottom: 0, x: 0, y: 0, toJSON: () => ({}) }
  })
  vi.stubGlobal('ResizeObserver', class {
    private readonly notify: ResizeObserverCallback
    constructor(notify: ResizeObserverCallback) { this.notify = notify }
    observe() { observers.add(this.notify) }
    unobserve() {}
    disconnect() { observers.delete(this.notify) }
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('BoardFilter — the button and its menu', () => {
  it('is a button that says nothing is active, and opens a menu', async () => {
    render(<Board />)
    expect(filterButton()).toHaveAccessibleName('Filter')
    expect(filterButton()).toHaveAttribute('aria-expanded', 'false')
    await openMenu()
    // The open menu hides the page behind it, the button's name with it: found by its text.
    expect(screen.getByText('Filter').closest('button')).toHaveAttribute('aria-expanded', 'true')
  })

  it('has one column per group, in order, with the project’s own word for a PI', async () => {
    render(<Board />)
    const menu = await openMenu()
    const groups = within(menu).getAllByRole('group')
    expect(groups.map((g) => within(g).getAllByRole('menuitemcheckbox').map((i) => i.textContent))).toEqual([
      ['Borealis', 'Cassini', 'No team'],
      ['Not started', 'In progress', 'Done', 'No state'],
      ['Yes', 'No'],
      ['PBI', 'Bug'],
      ['Not done, sprint or quarter ended'],
      ['To place', 'All placed'],
      ['From an earlier quarter'],
    ])
    for (const title of ['Team', 'State', 'Committed', 'Type', 'At risk', 'Placement', 'Carried over']) {
      expect(within(menu).getByText(title)).toBeInTheDocument()
    }
    expect(menu).not.toHaveTextContent(/\bPI\b/)
  })

  it('shows each team with its colour dot, and No team dashed', async () => {
    render(<Board />)
    await openMenu()
    expect(box('Borealis').querySelector(`.${teamColor('teal').solid.split(' ')[0]}`)).not.toBeNull()
    expect(box('Cassini').querySelector(`.${teamColor('orange').solid.split(' ')[0]}`)).not.toBeNull()
    expect(box('No team').querySelector('.border-dashed')).not.toBeNull()
  })

  it('offers no Team group on a project no team serves', async () => {
    render(<Board teams={[]} />)
    const menu = await openMenu()
    expect(within(menu).queryByText('Team')).not.toBeInTheDocument()
    expect(within(menu).queryByRole('menuitemcheckbox', { name: 'No team' })).not.toBeInTheDocument()
    expect(within(menu).getAllByRole('group')).toHaveLength(6)
  })

  it('ticks and unticks a value, and stays open', async () => {
    render(<Board />)
    await openMenu()
    await userEvent.click(box('Borealis'))
    await userEvent.click(box('No team'))
    expect(selection().teams).toEqual(['t-b', NO_TEAM])
    expect(box('Borealis')).toBeChecked()
    expect(box('Cassini')).not.toBeChecked()

    await userEvent.click(box('Borealis'))
    expect(selection().teams).toEqual([NO_TEAM])
    expect(screen.getByRole('menu')).toBeInTheDocument()
  })

  it('selects in every group', async () => {
    render(<Board />)
    await openMenu()
    for (const name of ['In progress', 'No state', 'Bug', 'PBI', 'Not done, sprint or quarter ended', 'To place', 'All placed', 'From an earlier quarter']) {
      await userEvent.click(box(name))
    }
    expect(selection()).toEqual({
      ...EMPTY_FILTER,
      states: ['in_progress', NO_STATE],
      types: ['bug', 'story'],
      atRisk: true,
      placement: ['to_place', 'placed'],
      carriedOver: true,
    })
  })

  it('Committed takes Yes or No, never both; the ticked one again clears it', async () => {
    render(<Board />)
    await openMenu()
    await userEvent.click(box('Yes'))
    expect(selection().committed).toBe(true)
    await userEvent.click(box('No'))
    expect(selection().committed).toBe(false)
    expect(box('Yes')).not.toBeChecked()
    expect(box('No')).toBeChecked()
    await userEvent.click(box('No'))
    expect(selection().committed).toBeNull()
  })

  it('works from the keyboard', async () => {
    render(<Board />)
    filterButton().focus()
    await userEvent.keyboard('{Enter}')
    await screen.findByRole('menu')
    // Opened from the keyboard, the first box has the focus.
    await userEvent.keyboard('{Enter}')
    expect(selection().teams).toEqual(['t-b'])
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}')
    expect(selection().teams).toEqual(['t-b', NO_TEAM])
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('counts every selected value on the button', () => {
    act(() => {
      store().toggle('pi-1', 'teams', 't-b')
      store().toggle('pi-1', 'teams', 't-c')
      store().toggleAtRisk('pi-1')
    })
    render(<Board />)
    expect(filterButton()).toHaveAccessibleName('Filter, 3 active')
    expect(filterButton()).toHaveTextContent('Filter3')
  })
})

describe('BoardFilter — chips, count and Clear', () => {
  it('shows none of them while nothing is filtered', () => {
    render(<Board />)
    expect(chipNames()).toEqual([])
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
    expect(screen.queryByRole('button', { name: 'Clear' })).not.toBeInTheDocument()
  })

  it('has one chip per active group, in menu order', () => {
    act(() => {
      store().toggleCarriedOver('pi-1')
      store().toggle('pi-1', 'placement', 'placed')
      store().toggleAtRisk('pi-1')
      store().toggle('pi-1', 'types', 'bug')
      store().setCommitted('pi-1', false)
      store().toggle('pi-1', 'states', 'in_progress')
      for (const id of [NO_TEAM, 't-c', 't-b']) store().toggle('pi-1', 'teams', id)
    })
    render(<Board />)
    expect(chipNames()).toEqual([
      'Team: Borealis +2',
      'State: In progress',
      'Committed: No',
      'Type: Bug',
      'At risk',
      'Placement: All placed',
      'Carried over',
    ])
  })

  it('a chip’s × empties its group and leaves the others', async () => {
    act(() => {
      store().toggle('pi-1', 'teams', 't-b')
      store().toggle('pi-1', 'teams', 't-c')
      store().toggle('pi-1', 'states', 'done')
    })
    render(<Board />)
    await userEvent.click(screen.getByRole('button', { name: 'Remove Team filter' }))
    expect(selection()).toEqual({ ...EMPTY_FILTER, states: ['done'] })
    expect(chipNames()).toEqual(['State: Done'])
  })

  it('a chip’s name opens its values, each removable', async () => {
    act(() => {
      store().toggle('pi-1', 'teams', 't-b')
      store().toggle('pi-1', 'teams', NO_TEAM)
    })
    render(<Board />)
    const name = screen.getByRole('button', { name: 'Team: Borealis +1' })
    expect(name).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(name)
    const menu = await screen.findByRole('menu')
    expect(within(menu).getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Borealis×', 'No team×'])

    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Remove Borealis' }))
    expect(selection().teams).toEqual([NO_TEAM])
    expect(chipNames()).toEqual(['Team: No team'])
  })

  it('a one-switch chip lists what it means, and removing it removes the chip', async () => {
    act(() => store().toggleAtRisk('pi-1'))
    render(<Board />)
    await userEvent.click(screen.getByRole('button', { name: 'At risk' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Remove Not done, sprint or quarter ended' }))
    expect(selection().atRisk).toBe(false)
    expect(chipNames()).toEqual([])
  })

  it('says how many stories match, in a live region', () => {
    act(() => store().toggle('pi-1', 'types', 'bug'))
    const { rerender } = render(<Board />)
    expect(screen.getByRole('status')).toHaveTextContent('7 of 14 stories match')
    expect(screen.getByRole('status')).toHaveAttribute('aria-live', 'polite')
    // Shown too, once: the visible copy is not read out a second time.
    expect(shownCount()).toHaveTextContent('7 of 14 stories match')
    expect(shownCount()).toHaveAttribute('aria-hidden', 'true')
    rerender(<Board count={{ matching: 0, total: 1 }} />)
    expect(screen.getByRole('status')).toHaveTextContent('0 of 1 story matches')
  })

  it('Clear empties every group', async () => {
    act(() => {
      store().toggle('pi-1', 'types', 'bug')
      store().setCommitted('pi-1', true)
    })
    render(<Board />)
    await userEvent.click(screen.getByRole('button', { name: 'Clear' }))
    expect(store().filters['pi-1']).toBeUndefined()
    expect(chipNames()).toEqual([])
    expect(filterButton()).toHaveAccessibleName('Filter')
    expect(screen.queryByRole('button', { name: 'Clear' })).not.toBeInTheDocument()
  })

  it('lists no Active section in the menu while the chips show', async () => {
    act(() => store().toggle('pi-1', 'types', 'bug'))
    render(<Board />)
    const menu = await openMenu()
    expect(within(menu).queryByText('Active')).not.toBeInTheDocument()
  })
})

describe('BoardFilter — the fallback when the row has no room', () => {
  const bar = () => document.querySelector('[data-board-filter]') as HTMLElement
  const tail = () => document.querySelector('[data-fit="tail"]') as HTMLElement

  beforeEach(() => {
    act(() => {
      store().toggle('pi-1', 'teams', 't-b')
      store().toggle('pi-1', 'teams', 't-c')
      store().toggle('pi-1', 'states', 'done')
      store().toggleAtRisk('pi-1')
    })
    Object.assign(layout, { chips: 300, tail: 150 })
  })

  it('shows the chips, then the count and Clear, when the row has room for all of it', () => {
    layout.spare = 458
    render(<Board />)
    expect(bar()).toHaveAttribute('data-board-filter', 'chips')
    expect(chipNames()).toHaveLength(3)
    // The count and Clear follow the chips: all of it is out of the flow.
    expect(tail().parentElement).toHaveStyle({ left: '308px' })
    expect(screen.getByRole('button', { name: 'Clear' })).toBeInTheDocument()
  })

  it('takes every chip out of reach when one pixel is missing, and keeps the count on the button', () => {
    layout.spare = 457
    render(<Board />)
    expect(bar()).toHaveAttribute('data-board-filter', 'count')
    expect(chips()).not.toBeInTheDocument()
    const hidden = document.querySelector('[aria-label="Active filters"]')
    expect(hidden).toHaveAttribute('aria-hidden', 'true')
    expect(hidden).toHaveAttribute('inert')
    expect(hidden!.parentElement).toHaveClass('invisible', 'overflow-hidden', 'w-0')
    expect(filterButton()).toHaveAccessibleName('Filter, 4 active')
    // The count and Clear stay, right after the button.
    expect(shownCount()).toHaveTextContent('7 of 14 stories match')
    expect(tail().parentElement).toHaveStyle({ left: '0px' })
    expect(tail().parentElement).not.toHaveClass('invisible')
    expect(screen.getByRole('button', { name: 'Clear' })).toBeInTheDocument()
  })

  it('lists the active filters at the top of the menu instead, each removable, and stays open', async () => {
    layout.spare = 200
    render(<Board />)
    const menu = await openMenu()
    const active = within(menu).getAllByRole('group')[0]
    expect(within(active).getByText('Active')).toBeInTheDocument()
    expect(within(active).getAllByRole('menuitem').map((i) => i.textContent)).toEqual([
      'Team: Borealis×', 'Team: Cassini×', 'State: Done×', 'At risk×',
    ])

    await userEvent.click(within(active).getByRole('menuitem', { name: 'Remove Team: Cassini' }))
    expect(selection().teams).toEqual(['t-b'])
    await userEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Remove At risk' }))
    expect(selection().atRisk).toBe(false)
    expect(within(screen.getByRole('menu')).getAllByRole('menuitem')).toHaveLength(2)
  })

  it('leaves only the button when not even the count fits; the menu then has the count and Clear', async () => {
    layout.spare = 149
    render(<Board />)
    expect(bar()).toHaveAttribute('data-board-filter', 'button')
    expect(chips()).not.toBeInTheDocument()
    expect(tail()).toHaveAttribute('inert')
    expect(tail().parentElement).toHaveClass('invisible')
    expect(screen.queryByRole('button', { name: 'Clear' })).not.toBeInTheDocument()
    // Still read out, though not shown.
    expect(screen.getByRole('status')).toHaveTextContent('7 of 14 stories match')
    expect(filterButton()).toHaveAccessibleName('Filter, 4 active')

    const menu = await openMenu()
    const active = within(menu).getAllByRole('group')[0]
    expect(active).toHaveTextContent('7 of 14 stories match')
    await userEvent.click(within(active).getByRole('menuitem', { name: 'Clear all' }))
    expect(store().filters['pi-1']).toBeUndefined()
  })

  it('switches as the row resizes, both ways', async () => {
    layout.spare = 500
    render(<Board />)
    expect(bar()).toHaveAttribute('data-board-filter', 'chips')

    layout.spare = 160
    await resize()
    expect(bar()).toHaveAttribute('data-board-filter', 'count')
    expect(chips()).not.toBeInTheDocument()

    layout.spare = 20
    await resize()
    expect(bar()).toHaveAttribute('data-board-filter', 'button')

    layout.spare = 460
    await resize()
    expect(bar()).toHaveAttribute('data-board-filter', 'chips')
    expect(chipNames()).toHaveLength(3)
  })

  it('measures again when the chips change, without waiting for a resize', () => {
    layout.spare = 300
    render(<Board />)
    expect(bar()).toHaveAttribute('data-board-filter', 'count')
    // Two groups go: what is left is narrower.
    layout.chips = 90
    act(() => {
      store().clearGroup('pi-1', 'teams')
      store().clearGroup('pi-1', 'states')
    })
    expect(bar()).toHaveAttribute('data-board-filter', 'chips')
    expect(chipNames()).toEqual(['At risk'])
  })

  it('shows everything where nothing can be measured', () => {
    Object.assign(layout, { chips: 0, tail: 0, spare: 0 })
    render(<Board />)
    expect(bar()).toHaveAttribute('data-board-filter', 'chips')
    expect(chipNames()).toHaveLength(3)
    expect(screen.getByRole('button', { name: 'Clear' })).toBeInTheDocument()
  })
})

describe('BoardFilter — outside a PI board', () => {
  it('is only the toolbar’s spacer', () => {
    const { container } = render(<BoardFilter />)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(container.firstChild).toHaveClass('flex-1')
  })
})
