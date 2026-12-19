import type { UnscheduledGroup } from '@/types'
import { DEFAULT_TERM, type IncrementTerm } from '@/utils/incrementTerm'

/**
 * What to tell the user when a feature move left groups without a sprint: they
 * were placed past the new PI's last sprint, so they stay in the swimlane,
 * unscheduled (plan-sprint-cadence.md, D7). `null` when nothing was cleared.
 */
export function unscheduledGroupsMessage(
  groups: readonly UnscheduledGroup[] | undefined,
  t: IncrementTerm = DEFAULT_TERM,
): string | null {
  if (!groups || groups.length === 0) return null
  const names = groups.map((g) => `“${g.name}” (was Sprint ${g.sprint_number})`).join(', ')
  return groups.length === 1
    ? `1 group was past the last sprint of its new ${t.one} and is now unscheduled: ${names}.`
    : `${groups.length} groups were past the last sprint of their new ${t.one} and are now unscheduled: ${names}.`
}
