import { usePIEvents } from '@/hooks/usePIEvents'
import { useSettingsStore } from '@/stores/settingsStore'
import { EVENT_TYPE_CONFIG } from '@/utils/piEvents'
import { datePosition } from '@/utils/timeline'
import type { Sprint } from '@/types'

interface Props {
  readonly piId: string
  readonly sprints: Sprint[]
}

/**
 * Drawn over the swimlanes, never in the way of them: a dashed line from each PI
 * event straight down the board, so a planner can see which work lands before a
 * release and which after it. (The current sprint's tint is in the lane cells
 * themselves, so it sits under the cards rather than over them.)
 *
 * It spans the sprint area only (right of the feature column) and uses the same
 * positions as the timeline row above, so each line starts under its own marker.
 * The lines follow two settings: "Show PI events" and "Show event lines".
 */
export function BoardTimeOverlay({ piId, sprints }: Props) {
  const showPIEvents = useSettingsStore((s) => s.showPIEvents)
  const showEventLines = useSettingsStore((s) => s.showEventLines)
  const { data: events = [] } = usePIEvents(piId)
  if (sprints.length === 0 || !showPIEvents || !showEventLines) return null

  const lines = events.flatMap((ev) => {
    const x = datePosition(ev.event_date, sprints)
    return x == null ? [] : [{ ev, x }]
  })

  return (
    <div
      aria-hidden="true"
      data-testid="board-time-overlay"
      className="pointer-events-none absolute inset-y-0 right-0 z-[5]"
      style={{ left: 'var(--feature-col-width, 192px)' }}
    >
      {lines.map(({ ev, x }) => (
        <div
          key={ev.system_id}
          data-testid="event-line"
          className={`absolute inset-y-0 border-l-[1.5px] border-dashed opacity-60 ${EVENT_TYPE_CONFIG[ev.event_type].lineClass}`}
          style={{ left: `${x * 100}%` }}
        />
      ))}
    </div>
  )
}
