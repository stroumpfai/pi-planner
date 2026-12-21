import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '@/hooks/useMutation'
import { teamPushApi } from '@/services/teamPush'
import type { ProjectPushStatus, PushPreview } from '@/types'

const statusKey = (projectId?: string) => ['teamCapacityStatus', projectId ?? 'all'] as const
const previewKey = (projectId: string, teamId: string) => ['teamCapacityPreview', projectId, teamId] as const

/**
 * The push, and the staleness it exists to resolve (teams.md §6.6, §6.7).
 *
 * A push writes sprint Available, so **everything that reads a sprint goes
 * stale with it**: the board's headers, a PI's `total_available`, the team's own
 * capacity report (which shows the current value beside the proposed one), and
 * every staleness badge. `invalidateAfterPush` is the one place that list lives,
 * because forgetting a member of it leaves a number on screen that the database
 * no longer holds.
 */
function invalidateAfterPush(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: ['sprints'] })
  qc.invalidateQueries({ queryKey: ['pis'] })
  qc.invalidateQueries({ queryKey: ['teamCapacity'] })
  qc.invalidateQueries({ queryKey: ['teamCapacityStatus'] })
  qc.invalidateQueries({ queryKey: ['teamCapacityPreview'] })
}

/**
 * Staleness for every served project, or for one.
 *
 * Recomputed on the server from live team data on every read, so it is never
 * cached long: a badge that lags is worse than no badge, since the whole claim
 * it makes is about right now.
 */
export const useTeamCapacityStatus = (projectId?: string) =>
  useQuery({
    queryKey: statusKey(projectId),
    queryFn: () => teamPushApi.status(projectId),
    staleTime: 0,
  })

/** Every team's status for one project — one row per serving team (ADR 0028). */
export function statusesFor(
  statuses: readonly ProjectPushStatus[] | undefined,
  projectId: string,
): ProjectPushStatus[] {
  return (statuses ?? []).filter((row) => row.project_id === projectId)
}

/**
 * One team's status for a project, or null when it does not serve it.
 *
 * Without a team it is the project's first row: right for a project one team
 * serves, and callers that can meet several pass the team or use `statusesFor`.
 */
export function statusFor(
  statuses: readonly ProjectPushStatus[] | undefined,
  projectId: string,
  teamId?: string,
): ProjectPushStatus | null {
  const rows = statusesFor(statuses, projectId)
  return (teamId ? rows.find((row) => row.team_id === teamId) : rows[0]) ?? null
}

/** Whether a team derives its Available for the project, rather than typing it. */
export const isDerived = (status: ProjectPushStatus): boolean => status.available_source !== 'manual'

/**
 * The review step: what a push into each of these projects would write.
 *
 * One query per project rather than one for the team, because the dialog lets
 * you tick projects individually and a shared response would have to be
 * re-filtered on every toggle. `enabled` keeps them from firing until the dialog
 * is actually open.
 */
export const usePushPreviews = (teamId: string, projectIds: readonly string[], enabled: boolean) =>
  useQueries({
    queries: projectIds.map((projectId) => ({
      queryKey: previewKey(projectId, teamId),
      queryFn: () => teamPushApi.preview(projectId, teamId),
      enabled,
      staleTime: 0,
      retry: false,
    })),
  })

export type PreviewQuery = {
  readonly projectId: string
  readonly data: PushPreview | undefined
  readonly error: unknown
  readonly isLoading: boolean
}

/** Apply one project — the *Retry this one* action on a locked result row. */
export const useApplyPush = (teamId: string) => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (projectId: string) => teamPushApi.apply(projectId, teamId),
    onSuccess: () => invalidateAfterPush(qc),
  })
}

/**
 * Apply every project the team serves, in one call.
 *
 * Resolves even when some rows failed: per project and not atomic is the whole
 * design (§6.7), so a locked project is a result to render, never a rejection.
 */
export const usePushTeam = (teamId: string) => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => teamPushApi.pushTeam(teamId),
    onSuccess: () => invalidateAfterPush(qc),
  })
}
