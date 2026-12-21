import { useEffortUnit } from '@/hooks/useProjects'
import { useSettingsStore } from '@/stores/settingsStore'
import type { Feature } from '@/types'

interface Props {
  readonly feature: Pick<Feature, 'effort'>
  readonly projectId: string
}

/** A feature's effort as a purple pill: the same on the board, in its backlog column and on the Backlog page. */
export function FeatureEffortBadge({ feature, projectId }: Props) {
  const effortUnit = useEffortUnit(projectId)
  const showEffortUnit = useSettingsStore((s) => s.showEffortUnit)
  if (feature.effort == null) return null
  return (
    <span className="shrink-0 text-xs bg-purple-100 dark:bg-purple-900/40 text-purple-700 dark:text-purple-300 rounded-full shadow-soft-sm px-1.5 py-0.5 font-medium whitespace-nowrap">
      {feature.effort}{showEffortUnit ? effortUnit : ''}
    </span>
  )
}
