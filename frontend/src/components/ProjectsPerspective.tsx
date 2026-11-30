import { useMemo } from 'react'
import { ProjectCard } from '@/components/ProjectCard'
import type { Action } from '@/components/ActionsMenu'
import type { Project, ProjectPushStatus, Team } from '@/types'

interface Props {
  readonly projects: readonly Project[]
  readonly teamByProject: ReadonlyMap<string, Team>
  readonly pushStatusOf: (projectId: string) => ProjectPushStatus | null
  readonly actionsFor: (project: Project) => readonly Action[] | null
}

/** "Project 2" before "Project 10", and case never decides the order. */
export const byName = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })

/**
 * Every project A–Z, each naming the team that serves it.
 *
 * The grid is inset by the same 12px as a Teams-perspective lane, so the first
 * row of cards sits at the same height in both and switching does not jump.
 */
export function ProjectsPerspective({ projects, teamByProject, pushStatusOf, actionsFor }: Props) {
  const sorted = useMemo(() => [...projects].sort((a, b) => byName.compare(a.name, b.name)), [projects])

  return (
    <section aria-labelledby="projects-heading">
      <div className="flex items-center gap-2 px-3">
        <h2 id="projects-heading" className="text-lg font-bold text-gray-900 dark:text-gray-100">Projects</h2>
        {/* Beside the heading, not in it: "Projects 5" would name the section after its count. */}
        <span className="px-2 py-0.5 rounded-full bg-gray-200 dark:bg-gray-700 text-xs font-semibold text-gray-700 dark:text-gray-300">
          {projects.length}
        </span>
      </div>

      {projects.length === 0 ? (
        <div className="m-3 text-center py-16 text-gray-400 dark:text-gray-500 bg-canvas shadow-soft rounded-xl">
          <p className="text-lg font-medium">No projects yet</p>
          <p className="text-sm mt-1">Create your first project to get started.</p>
        </div>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-3.5 p-3">
          {sorted.map((project) => (
            <ProjectCard
              key={project.system_id}
              project={project}
              team={teamByProject.get(project.system_id)}
              variant="projects"
              pushStatus={pushStatusOf(project.system_id)}
              actions={actionsFor(project)}
            />
          ))}
        </div>
      )}
    </section>
  )
}
