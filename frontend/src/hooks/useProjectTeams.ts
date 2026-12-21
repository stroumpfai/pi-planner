import { useQuery } from '@tanstack/react-query'
import { projectsApi } from '@/services/projects'

/**
 * The teams serving a project, oldest assignment first.
 *
 * Empty for a project no team serves — and an empty list is what every
 * owner-aware control reads as "show nothing about teams".
 */
export const useProjectTeams = (projectId: string, { enabled = true }: { enabled?: boolean } = {}) =>
  useQuery({
    queryKey: ['projectTeams', projectId],
    queryFn: () => projectsApi.teams(projectId),
    enabled: enabled && !!projectId,
  })
