import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '@/hooks/useMutation'
import { assignmentErrorCode, teamProjectsApi } from '@/services/teamProjects'
import type {
  AllocationChange,
  AllocationVersionCreate,
  AllocationVersionUpdate,
  AssignmentPeriod,
  EndAndContinue,
  OwnershipChange,
  TeamAssignmentCreate,
  TeamAssignmentUpdate,
} from '@/types'

/**
 * Assignments are cached per as-of date: the same assignment reads differently
 * on either side of an allocation version, and the Projects tab can be moved to
 * any date (ADR 0020). The prefix invalidates every date at once.
 */
const assignmentsKey = (teamId: string, asOf?: string) =>
  ['teamProjects', teamId, asOf ?? 'today'] as const
const allocationsKey = (teamId: string, projectId: string) =>
  ['allocationVersions', teamId, projectId] as const
const capacityKey = (teamId: string, from?: string, to?: string) =>
  ['teamCapacity', teamId, from ?? 'all', to ?? 'all'] as const

/**
 * Anything that changes an assignment changes the capacity report as well.
 *
 * The share and the factor are inputs to the numbers the Capacity view shows, so
 * the two caches move together — and the home page's team row counts projects,
 * which is why the team list joins them. Staleness and the push preview move
 * too, and not only for the project edited: the team's remaining project takes
 * what every other one leaves (§6.3.4), so all of the team's projects are re-read.
 */
function invalidate(qc: ReturnType<typeof useQueryClient>, teamId: string) {
  qc.invalidateQueries({ queryKey: ['teamProjects', teamId] })
  qc.invalidateQueries({ queryKey: ['allocationVersions', teamId] })
  qc.invalidateQueries({ queryKey: ['allocationPreview', teamId] })
  qc.invalidateQueries({ queryKey: ['teamCapacity', teamId] })
  qc.invalidateQueries({ queryKey: ['team-achievement', teamId] })
  qc.invalidateQueries({ queryKey: ['teams'] })
  qc.invalidateQueries({ queryKey: ['teamCapacityStatus'] })
  qc.invalidateQueries({ queryKey: ['teamCapacityPreview'] })
  // Area paths and the default team decide who owns the project's items, and an
  // assignment coming or going changes each sprint's per-team lines (ADR 0027, 0028).
  qc.invalidateQueries({ queryKey: ['projectTeams'] })
  qc.invalidateQueries({ queryKey: ['ownershipPreview'] })
  qc.invalidateQueries({ queryKey: ['features'] })
  qc.invalidateQueries({ queryKey: ['pbis'] })
  qc.invalidateQueries({ queryKey: ['sprints'] })
}

function refreshOnSettled(qc: ReturnType<typeof useQueryClient>, teamId: string) {
  return {
    onSuccess: () => invalidate(qc, teamId),
    onError: (err: unknown) => {
      if (assignmentErrorCode(err) === 'STALE') invalidate(qc, teamId)
    },
  }
}

export const useTeamProjects = (teamId: string, asOf?: string) =>
  useQuery({
    queryKey: assignmentsKey(teamId, asOf),
    queryFn: () => teamProjectsApi.list(teamId, asOf),
    enabled: teamId !== '',
    // Moving the as-of date keeps the list on screen while the next date loads.
    placeholderData: keepPreviousData,
  })

/** Every allocation version of one assignment — the Versions drawer reads this. */
export const useAllocationVersions = (teamId: string, projectId: string | null) =>
  useQuery({
    queryKey: allocationsKey(teamId, projectId ?? ''),
    queryFn: () => teamProjectsApi.allocations(teamId, projectId as string),
    enabled: teamId !== '' && projectId !== null,
  })

/**
 * The effect of an allocation change about to be made (ADR 0019, 0020).
 *
 * A query, not a mutation: it writes nothing, and keying it by the change means
 * going back to an earlier input returns the cached answer. `null` asks nothing.
 */
export const useAllocationChangePreview = (
  teamId: string,
  projectId: string,
  change: AllocationChange | null,
) =>
  useQuery({
    queryKey: ['allocationPreview', teamId, projectId, change] as const,
    queryFn: () => teamProjectsApi.previewChange(teamId, projectId, change as AllocationChange),
    enabled: change !== null && projectId !== '',
    placeholderData: keepPreviousData,
    retry: false,
  })

/**
 * Which items would change owner (ADR 0027). Writes nothing; `null` asks nothing.
 *
 * Works for a team not assigned yet, so the Assign dialog can show it too.
 */
export const useOwnershipPreview = (teamId: string, projectId: string, change: OwnershipChange | null) =>
  useQuery({
    queryKey: ['ownershipPreview', teamId, projectId, change] as const,
    queryFn: () => teamProjectsApi.previewOwnership(teamId, projectId, change as OwnershipChange),
    enabled: change !== null && projectId !== '' && teamId !== '',
    placeholderData: keepPreviousData,
    staleTime: 0,
    retry: false,
  })

/**
 * The capacity report.
 *
 * Computed on read, from members, patterns and the sprints of the projects
 * served on each date — nothing is stored, and nothing here writes a sprint.
 * A push is the only thing that does (§6.7).
 */
export const useTeamCapacity = (teamId: string, from?: string, to?: string) =>
  useQuery({
    queryKey: capacityKey(teamId, from, to),
    queryFn: () => teamProjectsApi.capacity(teamId, from, to),
    enabled: teamId !== '',
  })

export const useAssignProject = (teamId: string) => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: TeamAssignmentCreate) => teamProjectsApi.assign(teamId, body),
    onSuccess: () => invalidate(qc, teamId),
  })
}

export const useUpdateAssignment = (teamId: string) => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({
      projectId,
      body,
      etag,
    }: {
      projectId: string
      body: TeamAssignmentUpdate
      etag: string
    }) => teamProjectsApi.update(teamId, projectId, body, etag),
    ...refreshOnSettled(qc, teamId),
  })
}

export const useUnassignProject = (teamId: string) => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ projectId, etag }: { projectId: string; etag: string }) =>
      teamProjectsApi.unassign(teamId, projectId, etag),
    ...refreshOnSettled(qc, teamId),
  })
}

export const useChangePeriod = (teamId: string) => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ projectId, body, etag }: { projectId: string; body: AssignmentPeriod; etag: string }) =>
      teamProjectsApi.changePeriod(teamId, projectId, body, etag),
    ...refreshOnSettled(qc, teamId),
  })
}

export const useEndAndContinue = (teamId: string) => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ projectId, body, etag }: { projectId: string; body: EndAndContinue; etag: string }) =>
      teamProjectsApi.endAndContinue(teamId, projectId, body, etag),
    ...refreshOnSettled(qc, teamId),
  })
}

export const useAddAllocation = (teamId: string) => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ projectId, body, etag }: { projectId: string; body: AllocationVersionCreate; etag?: string }) =>
      teamProjectsApi.addAllocation(teamId, projectId, body, etag),
    ...refreshOnSettled(qc, teamId),
  })
}

export const useUpdateAllocation = (teamId: string) => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({
      projectId,
      versionId,
      body,
      etag,
    }: {
      projectId: string
      versionId: string
      body: AllocationVersionUpdate
      etag: string
    }) => teamProjectsApi.updateAllocation(teamId, projectId, versionId, body, etag),
    ...refreshOnSettled(qc, teamId),
  })
}

export const useDeleteAllocation = (teamId: string) => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ projectId, versionId, etag }: { projectId: string; versionId: string; etag: string }) =>
      teamProjectsApi.deleteAllocation(teamId, projectId, versionId, etag),
    ...refreshOnSettled(qc, teamId),
  })
}
