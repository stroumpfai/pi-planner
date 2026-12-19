import { useQuery } from '@tanstack/react-query'
import { DEFAULT_TERM, termOf, type IncrementTerm } from '@/utils/incrementTerm'
import type { Project } from '@/types'

/**
 * What the project calls its increments: "PI"/"PIs" unless set (D6). Every
 * project-scoped string that names an increment goes through this.
 *
 * It only reads the project from the cache, never fetches it: every project
 * page already loads the project (AppRoutes), and updates follow from there,
 * SSE `project:updated` included. Without a project id it is the default.
 */
export function useIncrementTerm(projectId: string | null | undefined): IncrementTerm {
  const { data: project } = useQuery<Project>({
    // The key useProject fills (hooks/useProjects.ts).
    queryKey: ['projects', projectId ?? ''],
    enabled: false,
  })
  return projectId ? termOf(project) : DEFAULT_TERM
}
