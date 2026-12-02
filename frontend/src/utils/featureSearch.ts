import type { Feature } from '@/types'

/** Haystack matched by backlog search: "[101] Auth service". */
export function featureSearchLabel(feature: Pick<Feature, 'id' | 'title'>): string {
  return `${feature.id == null ? '' : `[${feature.id}] `}${feature.title}`
}

/**
 * Case-insensitive substring match over the feature's user ID and title.
 * An empty or whitespace-only query matches everything. Matching is independent
 * of the `showIds` setting — the ID stays searchable even when IDs are hidden.
 */
export function matchesFeatureQuery(feature: Pick<Feature, 'id' | 'title'>, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  return featureSearchLabel(feature).toLowerCase().includes(q)
}

/**
 * The features on a PI board that match `query`, in the order the board shows
 * them: swimlane by swimlane, and within a lane in the order `features` lists them
 * (the order SwimlaneRow renders). Empty for an empty query — on the board,
 * "nothing typed" means "find nothing", not "everything matches".
 */
export function boardFindMatches<F extends Pick<Feature, 'system_id' | 'id' | 'title' | 'location' | 'swimlane_id' | 'pi_id'>>(
  swimlaneIds: readonly string[],
  features: readonly F[],
  piId: string,
  query: string,
): F[] {
  if (!query.trim()) return []
  return swimlaneIds.flatMap((laneId) =>
    features.filter(
      (f) => f.location === 'pi' && f.pi_id === piId && f.swimlane_id === laneId && matchesFeatureQuery(f, query),
    ),
  )
}
