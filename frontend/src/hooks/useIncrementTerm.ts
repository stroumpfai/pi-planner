import { useProject } from '@/hooks/useProjects'
import { DEFAULT_TERM, termOf, type IncrementTerm } from '@/utils/incrementTerm'

/**
 * What the project calls its increments: "PI"/"PIs" unless set (D6). Every
 * project-scoped string that names an increment goes through this.
 *
 * It only reads the project from the cache, never fetches it: every project
 * page already loads the project (AppRoutes), and updates follow from there,
 * SSE `project:updated` included. Without a project id it is the default.
 *
 * It observes through useProject, disabled, rather than a bare useQuery: every
 * render of an observer sets the query's options, and a retry reads them as they
 * are then. An observer without the queryFn would fail the project's retry with
 * "No queryFn", so a deleted project would show an empty page, not "not found".
 */
export function useIncrementTerm(projectId: string | null | undefined): IncrementTerm {
  const { data: project } = useProject(projectId ?? '', { enabled: false })
  return projectId ? termOf(project) : DEFAULT_TERM
}
