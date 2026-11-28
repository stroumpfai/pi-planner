import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { usePIEvents } from '@/hooks/usePIEvents'
import { CURRENT_SPRINT_TINT, SPRINT_COLUMN } from '@/utils/boardLayout'
import { useSettingsStore } from '@/stores/settingsStore'
import { EVENT_TYPE_CONFIG } from '@/utils/piEvents'
import { datePosition, spanPosition, stackMarkers, type MarkerPlacement } from '@/utils/timeline'
import { fmtDate } from '@/utils/dates'
import { holidaySpan } from '@/utils/holidayGrid'
import type { PIEvent, Sprint, SprintHoliday } from '@/types'

interface Props {
  readonly piId: string
  readonly sprints: Sprint[]
  readonly canEdit: boolean
  readonly onEdit: (event: PIEvent) => void
  /** Every holiday that costs the serving team time in this PI, as the sprint headers list them. */
  readonly holidays: readonly SprintHoliday[]
  /** The column of the sprint that contains today, tinted like the board below it. */
  readonly currentColumn: number | null
}

// Stable, so the layout effect below doesn't re-run on every render while loading.
const NO_EVENTS: PIEvent[] = []
const ROW_HEIGHT = 22
const PADDING = 4

/** One holiday per label and date span; a holiday that straddles two sprints is listed by both. */
function uniqueHolidays(holidays: readonly SprintHoliday[]): SprintHoliday[] {
  const seen = new Map<string, SprintHoliday>()
  for (const h of holidays) seen.set(`${h.label}|${h.start_date}|${h.end_date}`, h)
  return [...seen.values()]
}

/**
 * The PI's dates, under the sprint headers: each event as a marker at its own day,
 * and each public holiday as a band over its days. Markers that would collide stack
 * onto another row, so the band grows rather than hiding one behind another.
 *
 * Positions come from `utils/timeline`, the same ones the event lines and the
 * current-sprint tint use, so a marker sits exactly on top of its line.
 */
export function PITimelineRow({ piId, sprints, canEdit, onEdit, holidays, currentColumn }: Props) {
  const showPIEvents = useSettingsStore((s) => s.showPIEvents)
  const events = usePIEvents(piId).data ?? NO_EVENTS
  const trackRef = useRef<HTMLDivElement>(null)
  const markerRefs = useRef<(HTMLButtonElement | null)[]>([])
  const [layout, setLayout] = useState<{ placements: MarkerPlacement[]; rows: number } | null>(null)

  const positioned = useMemo(
    () => events
      .map((ev) => ({ ev, x: datePosition(ev.event_date, sprints) }))
      .filter((m): m is { ev: PIEvent; x: number } => m.x != null),
    [events, sprints],
  )
  const bands = useMemo(
    () => uniqueHolidays(holidays)
      .map((h) => ({ h, span: spanPosition(h.start_date, h.end_date, sprints) }))
      .filter((b) => b.span != null),
    [holidays, sprints],
  )

  // Labels have real widths only once they are in the DOM, so stacking is measured
  // after render, and again whenever the board changes width.
  useLayoutEffect(() => {
    const track = trackRef.current
    if (!track) return
    const measure = () => {
      const width = track.clientWidth
      // Not laid out (hidden, or no layout engine): keep the percentage positions.
      if (width === 0) return
      const boxes = positioned.map((m, i) => ({
        x: m.x * width,
        width: markerRefs.current[i]?.offsetWidth ?? 0,
      }))
      setLayout(stackMarkers(boxes, width))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(track)
    return () => observer.disconnect()
  }, [positioned])

  if (!showPIEvents) return null

  const rows = layout?.rows ?? 1
  const height = rows * ROW_HEIGHT + 2 * PADDING

  return (
    <div className="flex border-t border-white/50 dark:border-white/5 bg-white/70 dark:bg-gray-900/40 flex-shrink-0">
      <div
        className="flex-shrink-0 border-r border-white/50 dark:border-white/5 px-3 flex items-center"
        style={{ width: 'var(--feature-col-width, 192px)' }}
      >
        <span className="text-xs font-semibold text-gray-500 dark:text-gray-400">Timeline</span>
      </div>

      <div ref={trackRef} className="relative flex flex-1 min-w-0" style={{ height }}>
        {sprints.map((sprint, column) => (
          <div
            key={sprint.system_id}
            className={`${SPRINT_COLUMN} ${column === currentColumn ? CURRENT_SPRINT_TINT : ''}`}
          />
        ))}

        {bands.map(({ h, span }) => (
          <div
            key={`${h.label}|${h.start_date}`}
            title={`${h.label} · ${holidaySpan(h)} · ${h.calendar_name}`}
            className="absolute rounded-sm border border-amber-400 bg-amber-100/80 dark:bg-amber-900/40 dark:border-amber-600"
            style={{ left: `${span!.left * 100}%`, width: `${span!.width * 100}%`, top: 3, bottom: 3 }}
          />
        ))}

        {positioned.map(({ ev, x }, i) => {
          const cfg = EVENT_TYPE_CONFIG[ev.event_type]
          const place = layout?.placements[i]
          return (
            <button
              key={ev.system_id}
              ref={(el) => { markerRefs.current[i] = el }}
              type="button"
              onClick={canEdit ? () => onEdit(ev) : undefined}
              title={`${cfg.label}: ${ev.name} — ${fmtDate(ev.event_date)}`}
              className={`absolute flex items-center gap-1 whitespace-nowrap text-xs font-medium leading-none ${
                place?.flip ? 'flex-row-reverse' : ''
              } ${canEdit ? 'cursor-pointer hover:opacity-80' : 'cursor-default'}`}
              style={{
                left: place ? place.left : `${x * 100}%`,
                top: PADDING + (place?.row ?? 0) * ROW_HEIGHT,
                height: ROW_HEIGHT - 4,
              }}
            >
              <span aria-hidden="true" className={`w-2.5 h-2.5 rotate-45 rounded-[2px] flex-shrink-0 ${cfg.dotClass}`} />
              <span className={`rounded px-1.5 py-0.5 ${cfg.colorClass}`}>
                {ev.name} <span className="opacity-60">{fmtDate(ev.event_date)}</span>
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
