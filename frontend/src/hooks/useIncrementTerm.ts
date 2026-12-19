import { useProject } from '@/hooks/useProjects'
import { DEFAULT_TERM, termOf, type IncrementTerm } from '@/utils/incrementTerm'

/**
 * What the project calls its increments: "PI"/"PIs" unless set (D6). Every
 * project-scoped string that names an increment goes through this. Without a
 * project id it is the default. Reads the project from the query cache, which
 * every project page has already filled.
 */
export function useIncrementTerm(projectId: string | null | undefined): IncrementTerm {
  // Defensive about a mocked useProjects module in component tests: no query, no term.
  const project = useProject(projectId ?? '', { enabled: !!projectId })?.data
  return projectId ? termOf(project) : DEFAULT_TERM
}
