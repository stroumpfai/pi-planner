import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '@/hooks/useMutation'
import { pisApi } from '@/services/pis'
import type { PICreate, PIUpdate } from '@/types'

const key = (projectId: string) => ['pis', projectId] as const

/**
 * A PI write also refreshes the projects list: each project there carries its
 * current PI (the one whose dates cover today), which any create, re-date or
 * delete can change. `exact` keeps the per-project queries out of it.
 */
const refresh = (qc: ReturnType<typeof useQueryClient>, projectId: string) =>
  Promise.all([
    qc.invalidateQueries({ queryKey: key(projectId) }),
    qc.invalidateQueries({ queryKey: ['projects'], exact: true }),
  ])

export const usePIs = (projectId: string) =>
  useQuery({
    queryKey: key(projectId),
    queryFn: () => pisApi.list(projectId),
    enabled: !!projectId,
  })

export const usePI = (piId: string) =>
  useQuery({
    queryKey: ['pi', piId],
    queryFn: () => pisApi.get(piId),
    enabled: !!piId,
  })

export const useCreatePI = (projectId: string) => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: PICreate) => pisApi.create(projectId, body),
    onSuccess: () => refresh(qc, projectId),
  })
}

export const useUpdatePI = (projectId: string) => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ piId, body }: { piId: string; body: PIUpdate }) =>
      pisApi.update(piId, body),
    onSuccess: () => refresh(qc, projectId),
  })
}

export const useDeletePI = (projectId: string) => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (piId: string) => pisApi.delete(piId),
    onSuccess: () => refresh(qc, projectId),
  })
}
