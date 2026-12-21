import type { OwnershipPreview } from '@/types'

/**
 * Who owns an item, on a project several teams serve (ADR 0027).
 *
 * The owner is the item's own team, else its feature's, else the project's
 * default team. The API stores only the first; the other two are read here, so
 * a card and a form agree on the answer without a second round trip.
 */
export function effectiveTeamId(
  item: { readonly team_id?: string | null },
  feature: { readonly team_id?: string | null } | null | undefined,
  defaultTeamId: string | null,
): string | null {
  return item.team_id ?? feature?.team_id ?? defaultTeamId
}

/** The default team's id out of a project's teams, or null when there is none. */
export function defaultTeamIdOf(
  teams: readonly { readonly team_id: string; readonly is_default?: boolean }[] | undefined,
): string | null {
  return teams?.find((team) => team.is_default)?.team_id ?? null
}

/** Area paths as typed, one per line: trimmed, blanks and repeats dropped. */
export function parseAreaPaths(text: string): string[] {
  const seen = new Set<string>()
  const paths: string[] = []
  for (const line of text.split('\n')) {
    const path = line.trim()
    const key = path.toLowerCase()
    if (path === '' || seen.has(key)) continue
    seen.add(key)
    paths.push(path)
  }
  return paths
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

function items(features: number, stories: number): string {
  const parts = [
    ...(features > 0 ? [count(features, 'feature', 'features')] : []),
    ...(stories > 0 ? [count(stories, 'story', 'stories')] : []),
  ]
  return parts.join(' and ')
}

/**
 * A preview in sentences, one per line; empty when nothing would move.
 *
 * Counts, never item lists: the point is to catch a rule that claims far more
 * (or less) than meant, and a number does that at a glance.
 */
export function describeOwnership(preview: OwnershipPreview): string[] {
  const lines = (preview.moves ?? []).map((move) => {
    const what = items(move.features ?? 0, move.stories ?? 0)
    const single = (move.features ?? 0) + (move.stories ?? 0) === 1
    const from = move.from_team_name ?? 'no team'
    const to = move.to_team_name ?? 'no team of their own'
    return `${what} ${single ? 'moves' : 'move'} from ${from} to ${to}.`
  })
  const before = preview.default_team_before ?? null
  const after = preview.default_team_after ?? null
  // The API names the two teams; it does not send their ids.
  if (before !== after) {
    const name = (team: string | null) => team ?? 'none'
    const follow = (preview.unowned_stories ?? 0) > 0
      ? ` ${count(preview.unowned_stories ?? 0, 'story with no team of its own follows', 'stories with no team of their own follow')} it.`
      : ''
    lines.push(`Default team: ${name(before)} → ${name(after)}.${follow}`)
  }
  return lines
}
