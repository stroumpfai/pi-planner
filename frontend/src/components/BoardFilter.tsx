import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useBoardFilterBoard } from '@/hooks/useBoardFilterMatch'
import { useIncrementTerm } from '@/hooks/useIncrementTerm'
import { useBoardFilterStore } from '@/stores/boardFilterStore'
import {
  NO_STATE,
  NO_TEAM,
  PLACEMENT_FILTER_VALUES,
  STATE_FILTER_VALUES,
  TYPE_FILTER_VALUES,
  activeCount,
  type BoardFilter as Selection,
  type FilterGroup,
  type MatchCount,
  type PlacementFilterValue,
  type StateFilterValue,
  type TypeFilterValue,
} from '@/utils/boardFilter'
import type { IncrementTerm } from '@/utils/incrementTerm'
import { ownerMark } from '@/utils/ownership'
import type { ProjectTeam } from '@/types'

const STATE_LABELS: Record<StateFilterValue, string> = {
  not_started: 'Not started',
  in_progress: 'In progress',
  done: 'Done',
  [NO_STATE]: 'No state',
}
const TYPE_LABELS: Record<TypeFilterValue, string> = { story: 'PBI', bug: 'Bug' }
const PLACEMENT_LABELS: Record<PlacementFilterValue, string> = { to_place: 'To place', placed: 'All placed' }

/** One value of a group, as the menu, a chip and the "Active" list all show it. */
interface Option {
  readonly key: string
  readonly label: string
  /** The team's colour, as a dot beside its name. Colour never stands alone: the name is there. */
  readonly dot?: string
  readonly checked: boolean
  readonly toggle: () => void
}

interface Group {
  readonly group: FilterGroup
  readonly title: string
  readonly options: readonly Option[]
  /** A group of one switch: its chip is its title ("At risk"), with no value after it. */
  readonly single: boolean
}

type Actions = Pick<
  ReturnType<typeof useBoardFilterStore.getState>,
  'toggle' | 'setCommitted' | 'toggleAtRisk' | 'toggleCarriedOver'
>

/** The menu's groups, in order, with what is ticked. The Team group only on a project teams serve. */
function filterGroups(
  piId: string,
  filter: Selection,
  teams: readonly ProjectTeam[],
  term: IncrementTerm,
  actions: Actions,
): Group[] {
  const teamOption = (id: string, label: string, dot: string): Option => ({
    key: id,
    label,
    dot,
    checked: filter.teams.includes(id),
    toggle: () => actions.toggle(piId, 'teams', id),
  })
  const committed = (value: boolean, label: string): Option => ({
    key: String(value),
    label,
    checked: filter.committed === value,
    // One or neither: ticking the other moves the tick, ticking the ticked one clears it.
    toggle: () => actions.setCommitted(piId, filter.committed === value ? null : value),
  })
  const groups: Group[] = [
    {
      group: 'states',
      title: 'State',
      single: false,
      options: STATE_FILTER_VALUES.map((value) => ({
        key: value,
        label: STATE_LABELS[value],
        checked: filter.states.includes(value),
        toggle: () => actions.toggle(piId, 'states', value),
      })),
    },
    { group: 'committed', title: 'Committed', single: false, options: [committed(true, 'Yes'), committed(false, 'No')] },
    {
      group: 'types',
      title: 'Type',
      single: false,
      options: TYPE_FILTER_VALUES.map((value) => ({
        key: value,
        label: TYPE_LABELS[value],
        checked: filter.types.includes(value),
        toggle: () => actions.toggle(piId, 'types', value),
      })),
    },
    {
      group: 'atRisk',
      title: 'At risk',
      single: true,
      options: [{ key: 'at_risk', label: `Not done, sprint or ${term.one} ended`, checked: filter.atRisk, toggle: () => actions.toggleAtRisk(piId) }],
    },
    {
      group: 'placement',
      title: 'Placement',
      single: false,
      options: PLACEMENT_FILTER_VALUES.map((value) => ({
        key: value,
        label: PLACEMENT_LABELS[value],
        checked: filter.placement.includes(value),
        toggle: () => actions.toggle(piId, 'placement', value),
      })),
    },
    {
      group: 'carriedOver',
      title: 'Carried over',
      single: true,
      options: [{
        key: 'carried_over',
        label: `From an earlier ${term.one}`,
        checked: filter.carriedOver,
        toggle: () => actions.toggleCarriedOver(piId),
      }],
    },
  ]
  if (teams.length > 0) {
    groups.unshift({
      group: 'teams',
      title: 'Team',
      single: false,
      options: [
        ...teams.map((team) => teamOption(team.team_id, team.name, ownerMark(team).dot)),
        teamOption(NO_TEAM, 'No team', ownerMark(null).dot),
      ],
    })
  }
  return groups
}

const selected = (group: Group) => group.options.filter((option) => option.checked)

/** "Team: Borealis +3", "State: In progress", "At risk". */
function chipText(group: Group): string {
  if (group.single) return group.title
  const [first, ...rest] = selected(group)
  return `${group.title}: ${first.label}${rest.length > 0 ? ` +${rest.length}` : ''}`
}

/** One selected value in full: "Team: Borealis", "At risk". */
const valueText = (group: Group, option: Option) => (group.single ? group.title : `${group.title}: ${option.label}`)

function countText(count: MatchCount): string {
  return count.total === 1
    ? `${count.matching} of 1 story matches`
    : `${count.matching} of ${count.total} stories match`
}

/** The space between the Filter button, the chips and what follows them (`gap-2`). */
const GAP = 8

interface Fit {
  /** The chips' own width, laid out on one line. */
  readonly chips: number
  /** The width of the match count and Clear. */
  readonly tail: number
  /** The width the row leaves free after the Filter button. */
  readonly spare: number
}

const sameFit = (a: Fit, b: Fit) => a.chips === b.chips && a.tail === b.tail && a.spare === b.spare

/** What the row has room for beside the Filter button. */
type Room = 'chips' | 'count' | 'button'

/**
 * Chips, count and Clear when all fit; else the count and Clear; else the
 * button alone. Nothing measured (no layout — jsdom — or nothing to show): all of it.
 */
function roomFor({ chips, tail, spare }: Fit): Room {
  if (chips === 0 && tail === 0 && spare === 0) return 'chips'
  if (chips + (chips > 0 && tail > 0 ? GAP : 0) + tail <= spare) return 'chips'
  return tail <= spare ? 'count' : 'button'
}

const width = (ref: RefObject<HTMLElement | null>, round: (n: number) => number) =>
  round(ref.current?.getBoundingClientRect().width ?? 0)

/**
 * Measures what fits, without ever laying it out in the row: *chips* and *tail*
 * are out of the flow (absolutely placed, each at its own width) and *spare* is
 * the filler that takes whatever the row leaves. None of the three depends on
 * what is shown, so the answer cannot flip back and forth.
 *
 * Measured after every render — a chip added or renamed is measured before the
 * browser paints it — and whenever one of them resizes (the window, the backlog
 * column, a wrapped toolbar). All `0` where there is no layout (jsdom).
 */
function useFit(
  chips: RefObject<HTMLElement | null>,
  tail: RefObject<HTMLElement | null>,
  spare: RefObject<HTMLElement | null>,
): Fit {
  const [fit, setFit] = useState<Fit>({ chips: 0, tail: 0, spare: 0 })
  const measure = useCallback(() => {
    const next: Fit = { chips: width(chips, Math.ceil), tail: width(tail, Math.ceil), spare: width(spare, Math.floor) }
    setFit((current) => (sameFit(current, next) ? current : next))
  }, [chips, tail, spare])
  // No dependency list: it reads the DOM, and sets state only when a width moved.
  useLayoutEffect(measure)
  useLayoutEffect(() => {
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    for (const ref of [chips, tail, spare]) if (ref.current) observer.observe(ref.current)
    return () => observer.disconnect()
  }, [chips, tail, spare, measure])
  return fit
}

const BUTTON =
  'inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium border bg-white dark:bg-gray-800 ' +
  'focus:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-400'
const BUTTON_IDLE =
  'border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:border-gray-300 dark:hover:border-gray-600'
const BUTTON_ACTIVE = 'border-blue-300 dark:border-blue-700 text-blue-700 dark:text-blue-300'
const MENU = 'z-50 rounded-lg bg-white dark:bg-gray-800 shadow-xl border border-gray-100 dark:border-gray-700 text-sm'
const MENU_LABEL = 'px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500'
const MENU_ITEM =
  'flex items-center gap-2 px-2 py-1 rounded-md outline-hidden cursor-pointer select-none whitespace-nowrap ' +
  'text-gray-700 dark:text-gray-200 data-highlighted:bg-gray-100 dark:data-highlighted:bg-gray-700'
const REMOVE = 'ml-auto pl-3 text-gray-400'

function Dot({ className }: { readonly className: string | undefined }) {
  if (!className) return null
  return <span aria-hidden="true" className={`shrink-0 size-2 rounded-full ${className}`} />
}

/** A chip: its name opens its values, each removable; its × empties the group. */
function Chip({ group, onClear }: { readonly group: Group; readonly onClear: () => void }) {
  return (
    <span className="inline-flex items-center shrink-0 rounded-full border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-900/30 text-xs font-medium text-blue-800 dark:text-blue-200 whitespace-nowrap">
      <DropdownMenu.Root>
        <DropdownMenu.Trigger
          title={`Show the ${group.title} filter's values`}
          className="pl-2.5 pr-1 py-0.5 rounded-l-full hover:underline focus:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-400"
        >
          {chipText(group)}
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content align="start" sideOffset={4} className={`${MENU} min-w-40 p-1.5`}>
            <DropdownMenu.Label className={`${MENU_LABEL} pt-1`}>{group.title}</DropdownMenu.Label>
            {selected(group).map((option) => (
              <DropdownMenu.Item
                key={option.key}
                className={MENU_ITEM}
                aria-label={`Remove ${option.label}`}
                onSelect={option.toggle}
              >
                <Dot className={option.dot} />
                {option.label}
                <span aria-hidden="true" className={REMOVE}>×</span>
              </DropdownMenu.Item>
            ))}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <button
        type="button"
        onClick={onClear}
        aria-label={`Remove ${group.title} filter`}
        title={`Remove ${group.title} filter`}
        className="pl-1 pr-2 py-0.5 rounded-r-full text-blue-500 hover:text-blue-800 dark:hover:text-blue-100 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-400"
      >
        <span aria-hidden="true">×</span>
      </button>
    </span>
  )
}


/** Out of the flow and out of reach: clipped to nothing, hidden, yet still laid out so it can be measured. */
const AWAY = 'w-0 overflow-hidden invisible'

/**
 * The PI board's filter, in its header row (plan-team-colours-filters.md, F1–F2):
 * the Filter button and its menu, one chip per group that narrows something, how
 * many stories are lit, and Clear. Any role may filter: it changes what is lit
 * in this browser, never the plan.
 *
 * It takes the room the toolbar's spacer had, and its own width in the row is
 * the Filter button's alone — the chips, the count and Clear are out of the
 * flow. So filtering can never push the controls on the right to a second line:
 * what does not fit the room left goes, the chips first and all together, and
 * the menu lists what is active instead.
 *
 * Outside a PI board (no `BoardFilterProvider`) it is only the spacer.
 */
export function BoardFilter() {
  const board = useBoardFilterBoard()
  if (!board) return <div className="flex-1" />
  return <BoardFilterBar {...board} />
}

type BarProps = NonNullable<ReturnType<typeof useBoardFilterBoard>>

function BoardFilterBar({ projectId, piId, filter, teams, count }: BarProps) {
  const term = useIncrementTerm(projectId)
  const toggle = useBoardFilterStore((s) => s.toggle)
  const setCommitted = useBoardFilterStore((s) => s.setCommitted)
  const toggleAtRisk = useBoardFilterStore((s) => s.toggleAtRisk)
  const toggleCarriedOver = useBoardFilterStore((s) => s.toggleCarriedOver)
  const clearGroup = useBoardFilterStore((s) => s.clearGroup)
  const clear = useBoardFilterStore((s) => s.clear)

  const groups = filterGroups(piId, filter, teams, term, { toggle, setCommitted, toggleAtRisk, toggleCarriedOver })
  const active = groups.filter((group) => group.options.some((option) => option.checked))
  const selectedCount = activeCount(filter)
  const filtering = selectedCount > 0
  const matchText = filtering && count ? countText(count) : ''

  const chipsRef = useRef<HTMLDivElement>(null)
  const tailRef = useRef<HTMLDivElement>(null)
  const spareRef = useRef<HTMLDivElement>(null)
  const fit = useFit(chipsRef, tailRef, spareRef)
  const room = roomFor(fit)
  const showChips = room === 'chips'
  const showTail = room !== 'button'

  return (
    <div className="flex flex-auto items-center gap-2" data-board-filter={room}>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger
          aria-label={filtering ? `Filter, ${selectedCount} active` : 'Filter'}
          title="Light the cards that match; the others dim"
          className={`${BUTTON} shrink-0 ${filtering ? BUTTON_ACTIVE : BUTTON_IDLE}`}
        >
          Filter
          {filtering && (
            <span className="min-w-4 px-1 rounded-full bg-blue-600 text-white text-[11px] leading-4 text-center tabular-nums">
              {selectedCount}
            </span>
          )}
          <span aria-hidden="true" className="text-gray-400">▾</span>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="start"
            sideOffset={4}
            collisionPadding={8}
            className={`${MENU} flex flex-wrap items-start gap-x-4 gap-y-3 p-3 max-w-[min(48rem,calc(100vw-1rem))] max-h-(--radix-dropdown-menu-content-available-height) overflow-y-auto`}
          >
            {/* The fallback: with no chips in the row, what is active is listed here, each
                removable — and with not even the count there, the count and Clear as well. */}
            {!showChips && active.length > 0 && (
              <DropdownMenu.Group className="basis-full pb-2 border-b border-gray-100 dark:border-gray-700">
                <DropdownMenu.Label className={`${MENU_LABEL} flex items-baseline gap-3`}>
                  Active
                  {!showTail && (
                    <span className="normal-case tracking-normal font-normal text-xs text-gray-500 dark:text-gray-400 tabular-nums">
                      {matchText}
                    </span>
                  )}
                </DropdownMenu.Label>
                <div className="flex flex-wrap gap-x-1">
                  {active.flatMap((group) => selected(group).map((option) => (
                    <DropdownMenu.Item
                      key={`${group.group}:${option.key}`}
                      className={MENU_ITEM}
                      aria-label={`Remove ${valueText(group, option)}`}
                      onSelect={(event) => {
                        // Stays open: several can be removed in a row.
                        event.preventDefault()
                        option.toggle()
                      }}
                    >
                      <Dot className={option.dot} />
                      {valueText(group, option)}
                      <span aria-hidden="true" className={REMOVE}>×</span>
                    </DropdownMenu.Item>
                  )))}
                  {!showTail && (
                    <DropdownMenu.Item
                      className={`${MENU_ITEM} font-medium text-blue-600 dark:text-blue-400`}
                      onSelect={() => clear(piId)}
                    >
                      Clear all
                    </DropdownMenu.Item>
                  )}
                </div>
              </DropdownMenu.Group>
            )}
            {groups.map((group) => (
              <DropdownMenu.Group key={group.group} className="min-w-32">
                <DropdownMenu.Label className={MENU_LABEL}>{group.title}</DropdownMenu.Label>
                {group.options.map((option) => (
                  <DropdownMenu.CheckboxItem
                    key={option.key}
                    className={MENU_ITEM}
                    checked={option.checked}
                    onCheckedChange={option.toggle}
                    // Stays open: a filter is usually several ticks.
                    onSelect={(event) => event.preventDefault()}
                  >
                    {/* Drawn, not written: the item's text stays its label. */}
                    <svg
                      aria-hidden="true"
                      viewBox="0 0 14 14"
                      className={`shrink-0 size-3.5 rounded-sm border ${
                        option.checked
                          ? 'bg-blue-600 border-blue-600 text-white'
                          : 'border-gray-300 dark:border-gray-600 text-transparent'
                      }`}
                    >
                      <path d="M3 7.5 6 10l5-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                    <Dot className={option.dot} />
                    {option.label}
                  </DropdownMenu.CheckboxItem>
                ))}
              </DropdownMenu.Group>
            ))}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>

      {/* Read out as it changes, like the find's count — whether or not the row has room to show it. */}
      <span role="status" aria-live="polite" className="sr-only">{matchText}</span>

      {/* The chips, then the count and Clear: out of the flow, on a zero-width
          anchor, so the row's width never counts them. Always laid out, so their
          widths can be measured; what does not fit is clipped away, hidden and inert. */}
      <div className="relative w-0 self-stretch shrink-0">
        <div className={`absolute inset-y-0 left-0 ${showChips ? '' : AWAY}`}>
          <div
            ref={chipsRef}
            data-fit="chips"
            role="group"
            aria-label="Active filters"
            aria-hidden={!showChips || undefined}
            inert={!showChips || undefined}
            className="flex h-full items-center gap-1.5 w-max"
          >
            {active.map((group) => (
              <Chip key={group.group} group={group} onClear={() => clearGroup(piId, group.group)} />
            ))}
          </div>
        </div>
        <div
          className={`absolute inset-y-0 ${showTail ? '' : AWAY}`}
          style={{ left: showChips && fit.chips > 0 ? fit.chips + GAP : 0 }}
        >
          <div
            ref={tailRef}
            data-fit="tail"
            aria-hidden={!showTail || undefined}
            inert={!showTail || undefined}
            className="flex h-full items-center gap-2 w-max"
          >
            {/* The live region above says it to a screen reader. */}
            {matchText && (
              <span aria-hidden="true" data-match-count className="text-xs tabular-nums whitespace-nowrap text-gray-500 dark:text-gray-400">
                {matchText}
              </span>
            )}
            {filtering && (
              <button
                type="button"
                onClick={() => clear(piId)}
                title="Clear every filter"
                className="text-xs font-medium text-blue-600 hover:text-blue-800 dark:text-blue-400 dark:hover:text-blue-200 hover:underline focus:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-400 rounded-sm"
              >
                Clear
              </button>
            )}
          </div>
        </div>
      </div>

      <div ref={spareRef} data-fit="spare" className="flex-1 min-w-0 self-stretch" />
    </div>
  )
}
