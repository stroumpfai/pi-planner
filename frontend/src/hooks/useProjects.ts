import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '@/hooks/useMutation'
import { projectsApi } from '@/services/projects'
import type { ProjectCreate, ProjectUpdate } from '@/types'

const PROJECTS_KEY = ['projects'] as const

/**
 * Every project. `fresh` refetches on mount: the home page shows each project's
 * current PI, which other users, MCP agents and the date itself change without
 * this tab hearing of it — the home page subscribes to no project's events.
 */
export const useProjects = ({ fresh = false }: { fresh?: boolean } = {}) =>
  useQuery({ queryKey: PROJECTS_KEY, queryFn: projectsApi.list, refetchOnMount: fresh ? 'always' : true })

export const useProject = (projectId: string, { enabled = true }: { enabled?: boolean } = {}) =>
  useQuery({
    queryKey: [...PROJECTS_KEY, projectId],
    queryFn: () => projectsApi.get(projectId),
    enabled: enabled && !!projectId,
  })

export const useEffortUnit = (projectId: string): string => {
  const { data: project } = useProject(projectId)
  return project?.effort_unit ?? 'pts'
}

export const useCreateProject = () => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: ProjectCreate) => projectsApi.create(body),
    onSuccess: () => qc.invalidateQueries({ queryKey: PROJECTS_KEY }),
  })
}

export const useUpdateProject = (projectId: string) => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: ProjectUpdate) => projectsApi.update(projectId, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: PROJECTS_KEY }),
  })
}

export const useDeleteProject = () => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (projectId: string) => projectsApi.delete(projectId),
    onSuccess: () => qc.invalidateQueries({ queryKey: PROJECTS_KEY }),
  })
}
