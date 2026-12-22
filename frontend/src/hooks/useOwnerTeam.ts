import { useMemo } from 'react'
import { useFeatures } from '@/hooks/useFeatures'
import { useProjectTeams } from '@/hooks/useProjectTeams'
import { defaultTeamIdOf, effectiveTeamId } from '@/utils/ownership'
import type { Feature, ProjectTeam } from '@/types'

/** Anything that can have a team of its own: a feature, a story, a bug. */
interface Owned {
  readonly team_id?: string | null
}

/** Answers "which team owns this?" for one project (ADR 0027). */
export interface OwnerLookup {
  /**
   * The effective owner: the item's own team, else its feature's, else the
   * project's default team — as that project's `ProjectTeam`, or null when no
   * team owns it. Pass *featureId* for a story or bug, nothing for a feature.
   */
  readonly ownerOf: (item: Owned | null | undefined, featureId?: string | null) => ProjectTeam | null
}

/*
 * Every card on a board asks for its owner, and each needs the teams and the
 * features by id. React Query hands every card the same array until the data
 * changes, so the maps are built once per array and shared — a card's lookup is
 * two `Map.get`s, not a scan. Weak keys: a replaced array takes its map with it.
 */
const teamIndexes = new WeakMap<readonly ProjectTeam[], ReadonlyMap<string, ProjectTeam>>()
const featureIndexes = new WeakMap<readonly Feature[], ReadonlyMap<string, Feature>>()

function indexed<T extends object>(
  cache: WeakMap<readonly T[], ReadonlyMap<string, T>>,
  rows: readonly T[],
  idOf: (row: T) => string,
): ReadonlyMap<string, T> {
  let index = cache.get(rows)
  if (!index) {
    index = new Map(rows.map((row) => [idOf(row), row]))
    cache.set(rows, index)
  }
  return index
}

const NOTHING: ReadonlyMap<string, never> = new Map<string, never>()

/** The owner lookup of a project. Until its teams have loaded, nothing has an owner. */
export function useOwnerLookup(projectId: string): OwnerLookup {
  const { data: teams } = useProjectTeams(projectId)
  const { data: features } = useFeatures(projectId)
  return useMemo(() => {
    const teamById = teams ? indexed(teamIndexes, teams, (team) => team.team_id) : NOTHING
    const featureById = features ? indexed(featureIndexes, features, (feature) => feature.system_id) : NOTHING
    const defaultTeamId = defaultTeamIdOf(teams)
    return {
      ownerOf: (item, featureId) => {
        const feature = featureId ? featureById.get(featureId) : null
        const teamId = effectiveTeamId(item ?? {}, feature, defaultTeamId)
        // A team that no longer serves the project owns nothing here.
        return (teamId && teamById.get(teamId)) || null
      },
    }
  }, [teams, features])
}

/**
 * The team that owns one item, or null: what its card's strip shows.
 * *featureId* is the parent feature of a story or bug; a feature passes none.
 */
export function useOwnerTeam(projectId: string, item: Owned | null | undefined, featureId?: string | null): ProjectTeam | null {
  return useOwnerLookup(projectId).ownerOf(item, featureId)
}
