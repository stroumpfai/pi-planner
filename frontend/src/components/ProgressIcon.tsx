import { useStates } from '@/hooks/useStates'
import { useSettingsStore } from '@/stores/settingsStore'
import type { PBI, ProjectState } from '@/types'

export type ProgressCategory = NonNullable<ProjectState['category']>

const LABELS: Record<ProgressCategory, string> = {
  not_started: 'Not started',
  in_progress: 'In progress',
  done: 'Done',
}

/**
 * The category of a PBI's State, when the board should show it: null when the
 * "Show progress icon" setting is off, the PBI has no State, or its State has
 * no category. Done-ness is the category, never the State's wording.
 */
export function useProgress(projectId: string, pbi: PBI | undefined): { category: ProgressCategory; state: string } | null {
  const show = useSettingsStore((s) => s.showProgressIcon)
  // One cached query per project, shared by every card on the board.
  const { data: states } = useStates(projectId, show)
  if (!show || !pbi?.state_id) return null
  const state = states?.find((s) => s.system_id === pbi.state_id)
  if (!state?.category) return null
  return { category: state.category, state: state.value }
}

interface Props {
  readonly category: ProgressCategory
  /** The State's own name, shown on hover ("Resolved", "Active"…). */
  readonly state: string
}

/** ○ not started · ◐ in progress · ✓ done — they differ in shape, not just colour. */
export function ProgressIcon({ category, state }: Props) {
  const label = `${LABELS[category]}: ${state}`
  return (
    <span className="shrink-0 mt-px" title={state}>
      <svg width="14" height="14" viewBox="0 0 16 16" role="img" aria-label={label}>
        {category === 'done' && (
          <>
            <circle cx="8" cy="8" r="7" className="fill-green-700 dark:fill-green-500" />
            <path d="m4.8 8.2 2.1 2.1 4.3-4.4" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </>
        )}
        {category === 'in_progress' && (
          <>
            <circle cx="8" cy="8" r="6.2" fill="none" strokeWidth="1.6" className="stroke-blue-700 dark:stroke-blue-400" />
            <path d="M8 1.8a6.2 6.2 0 0 1 0 12.4Z" className="fill-blue-700 dark:fill-blue-400" />
          </>
        )}
        {category === 'not_started' && (
          <circle cx="8" cy="8" r="6.2" fill="none" strokeWidth="1.6" className="stroke-slate-500 dark:stroke-slate-400" />
        )}
      </svg>
    </span>
  )
}
