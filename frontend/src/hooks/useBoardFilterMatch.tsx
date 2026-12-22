import { createContext, useContext, useMemo, type ReactNode } from 'react'
import type { BoardFilter, MatchCount, RowMatch } from '@/utils/boardFilter'
import type { ProjectTeam } from '@/types'

/**
 * What the PI board's filter says, worked out once per board
 * (`useBoardFilterContext`) and handed down by context: the toolbar's filter
 * reads the selection and the count, every card looks its answer up.
 */
export interface BoardFilterBoard {
  readonly projectId: string
  readonly piId: string
  /** The selection in force: the stored one, minus teams that no longer serve the project. */
  readonly filter: BoardFilter
  /** The teams serving the project, for the Team group; empty when none does, or while they load. */
  readonly teams: readonly ProjectTeam[]
  /**
   * Feature id → what is lit in its row, for the PI's features and the backlog
   * column's. Null while nothing is filtered (or the board is still loading):
   * everything is lit.
   */
  readonly matches: ReadonlyMap<string, RowMatch> | null
  /** Stories and bugs lit over the board's rows — not the backlog column's. Null as `matches` is. */
  readonly count: MatchCount | null
}

const BoardFilterBoardContext = createContext<BoardFilterBoard | null>(null)

interface ProviderProps {
  readonly value: BoardFilterBoard
  readonly children: ReactNode
}

/** Set by the PI board around its toolbar, its backlog column and its lanes. */
export function BoardFilterProvider({ value, children }: ProviderProps) {
  return <BoardFilterBoardContext.Provider value={value}>{children}</BoardFilterBoardContext.Provider>
}

/** The board's filter, or null outside a PI board. */
export function useBoardFilterBoard(): BoardFilterBoard | null {
  return useContext(BoardFilterBoardContext)
}

/** A feature's row under the filter: null when nothing is filtered, so everything is lit. */
export function useRowMatch(featureId: string): RowMatch | null {
  const matches = useContext(BoardFilterBoardContext)?.matches
  if (!matches) return null
  // A feature the board has not counted yet (created a moment ago) is not dimmed.
  return matches.get(featureId) ?? null
}

/**
 * What the cards of one row dim by themselves. The row's container dims an
 * unlit row whole, at one level; inside a lit row each card answers for itself.
 * So no opacity is ever applied twice over the same card.
 */
interface RowDim {
  /** The feature card steps half back: its row is lit only through its stories. */
  readonly featureHalf: boolean
  /** The lit stories. Null: no story dims on its own — nothing is filtered, or the row is dimmed whole. */
  readonly litStoryIds: ReadonlySet<string> | null
}

const NO_DIM: RowDim = { featureHalf: false, litStoryIds: null }
const RowDimContext = createContext<RowDim>(NO_DIM)

interface ScopeProps {
  /** The row under the filter (`useRowMatch`). */
  readonly match: RowMatch | null
  /** Whether the row's container leaves it lit — after the filter and whatever else dims it (the find). */
  readonly lit: boolean
  readonly children: ReactNode
}

/** Around one feature's row or backlog card: tells the cards inside what to dim. */
export function RowDimScope({ match, lit, children }: ScopeProps) {
  const value = useMemo<RowDim>(
    () => (match && lit ? { featureHalf: !match.featureMatches, litStoryIds: match.storyIds } : NO_DIM),
    [match, lit],
  )
  return <RowDimContext.Provider value={value}>{children}</RowDimContext.Provider>
}

/** Whether the feature card of this row is half-dimmed. */
export function useFeatureHalfDimmed(): boolean {
  return useContext(RowDimContext).featureHalf
}

/** The row's lit stories, or null when no story dims on its own. */
export function useLitStoryIds(): ReadonlySet<string> | null {
  return useContext(RowDimContext).litStoryIds
}

/** Whether this story's card dims on its own. An id not known yet never does. */
export function useStoryDimmed(storyId: string | null | undefined): boolean {
  const lit = useContext(RowDimContext).litStoryIds
  return lit !== null && storyId != null && !lit.has(storyId)
}

/** A card or row the filter (or the find) does not light. One class, one level. */
export const DIMMED = 'opacity-30'
/**
 * A feature card whose row is lit only through its stories: its own parts step
 * half back, its story list (`data-stories`) does not — the stories in it dim
 * or not by themselves, so the two opacities never multiply.
 */
export const HALF_DIMMED = '[&>:not([data-stories])]:opacity-60'
