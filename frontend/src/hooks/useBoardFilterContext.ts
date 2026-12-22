import { useEffect, useMemo } from 'react'
import { useFeatures } from '@/hooks/useFeatures'
import { usePBIs } from '@/hooks/usePBIs'
import { useProjectTeams } from '@/hooks/useProjectTeams'
import { useSprints } from '@/hooks/useSprints'
import { useStates } from '@/hooks/useStates'
import { useGroupsForSwimlines, useSwimlinesForPI } from '@/hooks/useSwimlinesAndGroups'
import { useBoardFilter, useBoardFilterStore } from '@/stores/boardFilterStore'
import {
  NO_TEAM,
  backlogMatch,
  buildBoardFilterData,
  isFiltering,
  rowMatch,
  type BoardFilter,
  type BoardFilterContext,
  type RowMatch,
} from '@/utils/boardFilter'
import { defaultTeamIdOf } from '@/utils/ownership'
import { todayIso } from '@/utils/workingDays'
import type { PBI, ProjectTeam } from '@/types'
import type { BoardFilterBoard } from './useBoardFilterMatch'

const NO_TEAMS: readonly ProjectTeam[] = []
const NO_STORIES: readonly PBI[] = []
const NO_IDS: readonly string[] = []

/**
 * The stored selection without the teams that no longer serve the project —
 * and without "No team" on a project no team serves, where the Team group is
 * not offered. The same object when nothing goes, and while the teams load.
 */
export function withServingTeams(filter: BoardFilter, teams: readonly ProjectTeam[] | undefined): BoardFilter {
  if (!teams || filter.teams.length === 0) return filter
  const serving = new Set(teams.map((team) => team.team_id))
  if (serving.size > 0) serving.add(NO_TEAM)
  const kept = filter.teams.filter((id) => serving.has(id))
  return kept.length === filter.teams.length ? filter : { ...filter, teams: kept }
}

/**
 * The PI board's filter, worked out once for the whole board: the lookups the
 * rules need, then every row's answer. `PIBoardPage` provides the result
 * (`BoardFilterProvider`), so a card does one `Map.get`.
 *
 * Three memos, so each change redoes only what it must:
 * - the lookups (`buildBoardFilterData`) follow the server data — ticking a box does not rebuild them;
 * - the stories by feature follow the project's stories;
 * - the answers follow the lookups, the features and the selection, and are
 *   skipped altogether while nothing is selected.
 *
 * Every list comes from the query the board already makes: the project's
 * stories (the backlog column's list), the lanes' groups, the sprints, the
 * States — all three lists, whatever the "show progress icon" setting says.
 */
export function useBoardFilterContext(projectId: string, piId: string): BoardFilterBoard {
  const { data: teams } = useProjectTeams(projectId)
  const { data: states } = useStates(projectId)
  const { data: sprints } = useSprints(piId)
  const { data: features } = useFeatures(projectId)
  const { data: pbis } = usePBIs(projectId)
  const { data: swimlanes } = useSwimlinesForPI(piId)
  const swimlaneIds = useMemo(() => swimlanes?.map((lane) => lane.system_id) ?? NO_IDS, [swimlanes])
  const groups = useGroupsForSwimlines(swimlaneIds)
  // The viewer's own date, as everywhere on the board; a string, so the same until midnight.
  const today = todayIso()

  const stored = useBoardFilter(piId)
  const filter = useMemo(() => withServingTeams(stored, teams), [stored, teams])
  // What was dropped leaves the store too, so it cannot come back with a team that returns.
  useEffect(() => {
    if (filter === stored) return
    const { toggle } = useBoardFilterStore.getState()
    for (const id of stored.teams) if (!filter.teams.includes(id)) toggle(piId, 'teams', id)
  }, [filter, stored, piId])

  const data = useMemo(
    () => buildBoardFilterData({
      defaultTeamId: defaultTeamIdOf(teams),
      teamIds: teams?.map((team) => team.team_id),
      states,
      sprints,
      groups,
      pbis,
      today,
    }),
    [teams, states, sprints, groups, pbis, today],
  )

  const storiesByFeature = useMemo(() => {
    const byFeature = new Map<string, PBI[]>()
    for (const pbi of pbis ?? []) {
      const list = byFeature.get(pbi.parent_feature_system_id)
      if (list) list.push(pbi)
      else byFeature.set(pbi.parent_feature_system_id, [pbi])
    }
    return byFeature
  }, [pbis])

  const answers = useMemo(() => {
    // Until the board's own lists are in, nothing dims: no flash of a dark board on load.
    if (!isFiltering(filter) || !features || !pbis) return null
    const ctx: BoardFilterContext = { ...data, filter }
    const matches = new Map<string, RowMatch>()
    let matching = 0
    let total = 0
    for (const feature of features) {
      const stories = storiesByFeature.get(feature.system_id) ?? NO_STORIES
      if (feature.location === 'backlog') {
        matches.set(feature.system_id, backlogMatch(feature, stories, ctx))
      } else if (feature.location === 'pi' && feature.pi_id === piId) {
        const match = rowMatch(feature, stories, ctx)
        matches.set(feature.system_id, match)
        // Only what stands in a lane counts: the rows the board shows.
        if (feature.swimlane_id != null) {
          total += stories.length
          matching += match.storyIds.size
        }
      }
    }
    return { matches, count: { matching, total } }
  }, [data, filter, features, pbis, storiesByFeature, piId])

  return useMemo(
    () => ({
      projectId,
      piId,
      filter,
      teams: teams ?? NO_TEAMS,
      matches: answers?.matches ?? null,
      count: answers?.count ?? null,
    }),
    [projectId, piId, filter, teams, answers],
  )
}
