import { useQueries, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useMutation } from '@/hooks/useMutation'
import { sprintsApi } from '@/services/sprints'
import type { PI, SprintUpdate } from '@/types'

const key = (piId: string) => ['sprints', piId] as const

export const useSprints = (piId: string) =>
  useQuery({
    queryKey: key(piId),
    queryFn: () => sprintsApi.list(piId),
    enabled: !!piId,
  })

/**
 * Whether any PI of these, or any of their sprints, has an iteration path — i.e.
 * whether a CSV Iteration Path could place anything at all. A sprint path alone
 * is enough, so the PIs' own paths cannot answer this. `undefined` until it is
 * known, so a caller never warns on a question still loading.
 */
export const useAnyIterationPath = (pis: readonly PI[]): boolean | undefined => {
  const unmapped = pis.filter((p) => !p.iteration_path)
  const sprints = useQueries({
    queries: unmapped.map((p) => ({
      queryKey: key(p.system_id),
      queryFn: () => sprintsApi.list(p.system_id),
    })),
  })
  if (unmapped.length < pis.length) return true
  if (sprints.some((q) => q.data?.some((s) => s.iteration_path))) return true
  if (sprints.some((q) => q.data === undefined)) return undefined
  return false
}

export const useUpdateSprint = (piId: string) => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ sprintId, body }: { sprintId: string; body: SprintUpdate }) =>
      sprintsApi.update(sprintId, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: key(piId) })
      qc.invalidateQueries({ queryKey: ['swimlines'] })
      qc.invalidateQueries({ queryKey: ['pis'] })
    },
  })
}

/** One team's Available for a sprint, typed by hand (ADR 0028). */
export const useSetTeamAvailable = (piId: string) => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ sprintId, teamId, available }: { sprintId: string; teamId: string; available: number }) =>
      sprintsApi.setTeamAvailable(sprintId, teamId, available),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: key(piId) })
      qc.invalidateQueries({ queryKey: ['swimlines'] })
      qc.invalidateQueries({ queryKey: ['pis'] })
    },
  })
}

/** Everything a PI's sprint list moves: its columns, the groups in them, the totals. */
function invalidateSprintList(qc: QueryClient, piId: string) {
  qc.invalidateQueries({ queryKey: key(piId) })
  qc.invalidateQueries({ queryKey: ['groups'] })
  qc.invalidateQueries({ queryKey: ['swimlines'] })
  qc.invalidateQueries({ queryKey: ['piHolidays'] })
  qc.invalidateQueries({ queryKey: ['pis'] })
  qc.invalidateQueries({ queryKey: ['sprintRemovalPreview', piId] })
}

export const useAddSprint = (piId: string) => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => sprintsApi.add(piId),
    onSuccess: () => invalidateSprintList(qc, piId),
  })
}

/** Read each time the removal dialog opens, never served stale. */
export const useSprintRemovalPreview = (piId: string, enabled: boolean) =>
  useQuery({
    queryKey: ['sprintRemovalPreview', piId],
    queryFn: () => sprintsApi.removalPreview(piId),
    enabled: enabled && !!piId,
    staleTime: 0,
  })

export const useRemoveLastSprint = (piId: string) => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => sprintsApi.removeLast(piId),
    onSuccess: () => invalidateSprintList(qc, piId),
  })
}
