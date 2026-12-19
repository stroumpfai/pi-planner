import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useMutation } from '@/hooks/useMutation'
import { featuresApi } from '@/services/features'
import { toast } from '@/stores/toastStore'
import { unscheduledGroupsMessage } from '@/utils/unscheduledGroups'
import { termOf } from '@/utils/incrementTerm'
import type { FeatureCarryRequest, FeatureCreate, FeatureMove, FeatureSplitRequest, FeatureUpdate, Project } from '@/types'

/** Say which groups a move left unscheduled; silent when every group fit. */
function reportUnscheduled(moved: FeatureMove, qc: QueryClient, projectId: string) {
  // The project is in the cache on every page that moves features (D6).
  const term = termOf(qc.getQueryData<Project>(['projects', projectId]))
  const message = unscheduledGroupsMessage(moved.unscheduled_groups, term)
  if (message) toast.info(message)
}

const prefix = (projectId: string) => ['features', projectId] as const
const key = (projectId: string, sort: string) => [...prefix(projectId), sort] as const

export const useFeatures = (projectId: string, sort: 'created_at' | 'name' = 'created_at') =>
  useQuery({
    queryKey: key(projectId, sort),
    queryFn: () => featuresApi.list(projectId, sort),
    enabled: !!projectId,
  })

export const useFeature = (featureId: string, enabled = true) =>
  useQuery({
    queryKey: ['feature', featureId],
    queryFn: () => featuresApi.get(featureId),
    enabled: enabled && !!featureId,
  })

export const useCreateFeature = (projectId: string) => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: FeatureCreate) => featuresApi.create(projectId, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: prefix(projectId) })
    },
  })
}

export const useUpdateFeature = (projectId: string) => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ featureId, body }: { featureId: string; body: FeatureUpdate }) =>
      featuresApi.update(featureId, body),
    onSuccess: (data, { body }) => {
      reportUnscheduled(data, qc, projectId)
      qc.invalidateQueries({ queryKey: prefix(projectId) })
      // Feature move operations may delete groups and affect the Available bars
      if ('location' in body || 'swimlane_id' in body) {
        qc.invalidateQueries({ queryKey: ['pbis', projectId] })
        qc.invalidateQueries({ queryKey: ['groups'] })
        qc.invalidateQueries({ queryKey: ['sprints'] })
        qc.invalidateQueries({ queryKey: ['swimlines'] })
        qc.invalidateQueries({ queryKey: ['pis'] })
      }
    },
  })
}

/** Everything a feature's stories touch on the board: its PBIs, cards, lanes and PIs. */
function invalidateBoard(qc: ReturnType<typeof useQueryClient>, projectId: string) {
  qc.invalidateQueries({ queryKey: prefix(projectId) })
  qc.invalidateQueries({ queryKey: ['pbis', projectId] })
  qc.invalidateQueries({ queryKey: ['groups'] })
  qc.invalidateQueries({ queryKey: ['sprints'] })
  qc.invalidateQueries({ queryKey: ['swimlines'] })
  qc.invalidateQueries({ queryKey: ['pis'] })
  qc.invalidateQueries({ queryKey: ['carryPlan'] })
  qc.invalidateQueries({ queryKey: ['deletionPreview'] })
}

export const useSplitFeature = (projectId: string) => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ featureId, body }: { featureId: string; body: FeatureSplitRequest }) =>
      featuresApi.split(featureId, body),
    onSuccess: (data) => {
      reportUnscheduled(data, qc, projectId)
      invalidateBoard(qc, projectId)
    },
  })
}

/** The carry plan of a feature: refetched each time the dialog opens, never served stale. */
export const useCarryPlan = (featureId: string | null) =>
  useQuery({
    queryKey: ['carryPlan', featureId],
    queryFn: () => featuresApi.carryPlan(featureId ?? ''),
    enabled: !!featureId,
    staleTime: 0,
  })

export const useCarryFeature = (projectId: string) => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ featureId, body }: { featureId: string; body: FeatureCarryRequest }) =>
      featuresApi.carry(featureId, body),
    onSuccess: (data) => {
      reportUnscheduled(data, qc, projectId)
      invalidateBoard(qc, projectId)
    },
  })
}

export const useDeletionPreview = (featureId: string | null) =>
  useQuery({
    queryKey: ['deletionPreview', featureId],
    queryFn: () => featuresApi.deletionPreview(featureId ?? ''),
    enabled: !!featureId,
    staleTime: 0,
  })

export const useCancelContinuation = (projectId: string) => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (featureId: string) => featuresApi.cancelContinuation(featureId),
    onSuccess: () => invalidateBoard(qc, projectId),
  })
}

export const useDeleteFeature = (projectId: string) => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (featureId: string) => featuresApi.delete(featureId),
    // A feature on a board takes its cards with it, and its continuations on other boards.
    onSuccess: () => invalidateBoard(qc, projectId),
  })
}

export const useClearBacklog = (projectId: string) => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => featuresApi.clearBacklog(projectId),
    onSuccess: () => qc.invalidateQueries({ queryKey: prefix(projectId) }),
  })
}

export const useClearAllFeatures = (projectId: string) => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => featuresApi.clearAll(projectId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: prefix(projectId) })
      qc.invalidateQueries({ queryKey: ['groups'] })
      qc.invalidateQueries({ queryKey: ['swimlines'] })
      qc.invalidateQueries({ queryKey: ['pis'] })
    },
  })
}
