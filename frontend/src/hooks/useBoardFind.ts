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
 * - Leaving the PI clears the box, so another board doesn't open half-filtered.
 */
export function useBoardFind(piId: string, swimlaneIds: readonly string[], features: readonly Feature[] | undefined) {
  const { query, activeId, setQuery, setActiveId, clear } = useBoardFindStore()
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

  const step = (direction: 1 | -1) => {
    if (matches.length === 0) return
    const from = activeIndex === -1 ? (direction === 1 ? -1 : 0) : activeIndex
    setActiveId(matches[(from + direction + matches.length) % matches.length].system_id)
  }

  return { query, setQuery, matchCount: matches.length, activeIndex, step }
}
