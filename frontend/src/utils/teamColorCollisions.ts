/** What the collision check reads of a team — a `Team` row fits. */
export interface ColouredTeam {
  readonly system_id: string
  readonly name: string
  readonly color: string
  readonly project_ids?: readonly string[]
}

/**
 * The other teams that would be hard to tell from *teamId* on a board: they
 * have *color* and serve at least one of *projectIds*.
 *
 * A colour is one per team, app-wide (ADR 0016), so two teams of one project can
 * share one. Nothing refuses that; the team forms only say so (ADR 0029). No
 * colour — "Automatic" on create — collides with nothing.
 */
export function colourCollisions(
  teams: readonly ColouredTeam[],
  teamId: string,
  color: string | null | undefined,
  projectIds: readonly string[],
): ColouredTeam[] {
  if (!color || projectIds.length === 0) return []
  return teams.filter(
    (other) =>
      other.system_id !== teamId &&
      other.color === color &&
      (other.project_ids ?? []).some((id) => projectIds.includes(id)),
  )
}

/** "Billing", "Billing and Data", "Billing, Data and Search". */
export function nameList(names: readonly string[]): string {
  if (names.length <= 1) return names.join('')
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}
