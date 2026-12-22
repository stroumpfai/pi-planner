import { create } from 'zustand'
import {
  EMPTY_FILTER,
  PLACEMENT_FILTER_VALUES,
  STATE_FILTER_VALUES,
  TYPE_FILTER_VALUES,
  isFiltering,
  type BoardFilter,
  type FilterGroup,
  type MultiFilterGroup,
} from '@/utils/boardFilter'

const STORAGE_KEY = 'pi-planner:board-filters'

/**
 * The PI board's filter selection, one per PI, kept in this browser
 * (plan-team-colours-filters.md, A1). UI state only: which values are ticked.
 * What they match is derived from the queries wherever it is needed.
 *
 * A PI with nothing selected has no entry, so `filters` holds only real selections.
 */
type Filters = Readonly<Record<string, BoardFilter>>

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The values of a stored list that are still allowed, without repeats. */
function readList<T extends string>(value: unknown, allowed?: readonly T[]): T[] {
  if (!Array.isArray(value)) return []
  const kept = value.filter(
    (v): v is T => typeof v === 'string' && (allowed === undefined || (allowed as readonly string[]).includes(v)),
  )
  return [...new Set(kept)]
}

/** A stored filter, whatever an older build or a hand edit left there. */
function readFilter(value: unknown): BoardFilter {
  if (!isRecord(value)) return EMPTY_FILTER
  return {
    teams: readList<string>(value.teams),
    states: readList(value.states, STATE_FILTER_VALUES),
    types: readList(value.types, TYPE_FILTER_VALUES),
    placement: readList(value.placement, PLACEMENT_FILTER_VALUES),
    committed: typeof value.committed === 'boolean' ? value.committed : null,
    atRisk: value.atRisk === true,
    carriedOver: value.carriedOver === true,
  }
}

function loadFilters(): Filters {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
    if (!isRecord(parsed)) return {}
    const filters: Record<string, BoardFilter> = {}
    for (const [piId, stored] of Object.entries(parsed)) {
      const filter = readFilter(stored)
      if (isFiltering(filter)) filters[piId] = filter
    }
    return filters
  } catch {
    return {}
  }
}

function saveFilters(filters: Filters): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(filters))
}

interface BoardFilterState {
  /** PI id → its selection. Read one with `selectBoardFilter` or `useBoardFilter`. */
  filters: Filters
  /** Tick or untick one value of a multi-select group. */
  toggle: <G extends MultiFilterGroup>(piId: string, group: G, value: BoardFilter[G][number]) => void
  /** `true` committed only, `false` not committed only, `null` either. */
  setCommitted: (piId: string, committed: boolean | null) => void
  toggleAtRisk: (piId: string) => void
  toggleCarriedOver: (piId: string) => void
  /** Empty one group: the × on its chip. */
  clearGroup: (piId: string, group: FilterGroup) => void
  /** Empty every group of one PI. */
  clear: (piId: string) => void
}

/** The PI's selection out of the store's state; the same `EMPTY_FILTER` object when it has none. */
export const selectBoardFilter = (piId: string) => (state: Pick<BoardFilterState, 'filters'>): BoardFilter =>
  state.filters[piId] ?? EMPTY_FILTER

export const useBoardFilterStore = create<BoardFilterState>((set, get) => {
  /** Change one PI's filter, store it and publish it. An empty filter drops the PI's entry. */
  const update = (piId: string, change: (filter: BoardFilter) => BoardFilter) => {
    const { [piId]: current, ...others } = get().filters
    const next = change(current ?? EMPTY_FILTER)
    const filters: Filters = isFiltering(next) ? { ...others, [piId]: next } : others
    saveFilters(filters)
    set({ filters })
  }
  return {
    filters: loadFilters(),
    toggle: (piId, group, value) =>
      update(piId, (filter) => {
        const values: readonly string[] = filter[group]
        const next = values.includes(value) ? values.filter((v) => v !== value) : [...values, value]
        return { ...filter, [group]: next }
      }),
    setCommitted: (piId, committed) => update(piId, (filter) => ({ ...filter, committed })),
    toggleAtRisk: (piId) => update(piId, (filter) => ({ ...filter, atRisk: !filter.atRisk })),
    toggleCarriedOver: (piId) => update(piId, (filter) => ({ ...filter, carriedOver: !filter.carriedOver })),
    clearGroup: (piId, group) => update(piId, (filter) => ({ ...filter, [group]: EMPTY_FILTER[group] })),
    clear: (piId) => update(piId, () => EMPTY_FILTER),
  }
})

/** The PI's selection, stable between renders while it does not change. */
export const useBoardFilter = (piId: string): BoardFilter => useBoardFilterStore(selectBoardFilter(piId))
