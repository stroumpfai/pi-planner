import { useEffect, useMemo } from 'react'
import { useBoardFindStore } from '@/stores/boardFindStore'
import { useSwimlaneCollapseStore } from '@/stores/swimlaneCollapseStore'
import { boardFindMatches } from '@/utils/featureSearch'
import type { Feature } from '@/types'

/**
 * The board's find (UX backlog #8): the matches in board order, which one is
 * current, and stepping between them.
 *
 * - Typing makes the first match current; a match that stays a match stays current.
 * - The current match's lane is opened if it was collapsed — that is the case
 *   the browser's own find misses. Other lanes keep the state the user gave them;
 *   their headers say how many matches they hold.
 * - Closing the box, or leaving the PI, empties it, so nothing stays dimmed
 *   behind a box that isn't showing.
 */
export function useBoardFind(piId: string, swimlaneIds: readonly string[], features: readonly Feature[] | undefined) {
  const { open, query, activeId, setOpen, setQuery, setActiveId, clear } = useBoardFindStore()
  const setLanesCollapsed = useSwimlaneCollapseStore((s) => s.setAll)
  const isCollapsed = useSwimlaneCollapseStore((s) => s.isCollapsed)

  const matches = useMemo(
    () => boardFindMatches(swimlaneIds, features ?? [], piId, query),
    [swimlaneIds, features, piId, query],
  )
  const activeIndex = matches.findIndex((f) => f.system_id === activeId)

  useEffect(() => {
    const first = matches[0]?.system_id ?? null
    if (activeIndex === -1 && activeId !== first) setActiveId(first)
  }, [activeIndex, activeId, matches, setActiveId])

  const activeLane = activeIndex === -1 ? null : matches[activeIndex].swimlane_id
  useEffect(() => {
    if (activeLane && isCollapsed(piId, activeLane)) setLanesCollapsed(piId, [activeLane], false)
  }, [activeLane, piId, isCollapsed, setLanesCollapsed])

  useEffect(() => clear, [piId, clear])

  // Reads the current match from the store, not from this render: two quick Enters
  // can both arrive before React re-renders, and each must move one match on.
  const step = (direction: 1 | -1) => {
    if (matches.length === 0) return
    const current = useBoardFindStore.getState().activeId
    const at = matches.findIndex((f) => f.system_id === current)
    const from = at === -1 ? (direction === 1 ? -1 : 0) : at
    setActiveId(matches[(from + direction + matches.length) % matches.length].system_id)
  }

  return { open, setOpen, close: clear, query, setQuery, matchCount: matches.length, activeIndex, step }
}
