import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { BoardFilter } from './BoardFilter'
import { CapacityBar } from './CapacityBar'
import { DisclosureIcon } from './DisclosureIcon'
import { StalenessBadge } from './StalenessBadge'
import { useIncrementTerm } from '@/hooks/useIncrementTerm'
import type { PI, ProjectPushStatus } from '@/types'
import { PANEL_HEADER_HEIGHT } from '@/utils/boardLayout'

interface Props {
  readonly pi: PI | undefined
  readonly effortUnit: string
  /** One per team serving the project; empty when none does (ADR 0028). */
  readonly pushStatuses: readonly ProjectPushStatus[]
  /** "Sprint 3 in progress", "Ended", "Not started", or null to show nothing. */
  readonly statusLabel: string | null
  readonly focusMode: boolean
  readonly onFocusModeChange: (focus: boolean) => void
  readonly hasSwimlanes: boolean
  readonly allCollapsed: boolean
  readonly onCollapseAll: (collapsed: boolean) => void
  readonly exportingCsv: boolean
  readonly onExportCsv: () => void
  readonly onExportPng: () => void
  readonly onReports: () => void
  /** Open the PI forecast modal. Every role may: only saving inside it needs the lock. */
  readonly onForecast: () => void
  /** Holding the edit lock on an open PI. Without it, the create actions are not shown at all. */
  readonly canEdit: boolean
  readonly onAddEvent: () => void
  readonly onAddSwimlane: () => void
}

function PIStateBadge({ state }: { readonly state: string }) {
  if (state === 'closed') return (
    <span className="text-xs px-2 py-0.5 rounded-full font-medium bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300">
      Closed · Read-only
    </span>
  )
  if (state === 'in_progress') return (
    <span className="text-xs px-2 py-0.5 rounded-full font-medium bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300 capitalize">
      In progress
    </span>
  )
  return (
    <span className="text-xs px-2 py-0.5 rounded-full font-medium bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-300 capitalize">
      {state}
    </span>
  )
}

const SEGMENT = 'px-2.5 py-1 text-xs font-medium transition-colors'
const SEGMENT_ON = 'bg-blue-50 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300'
const SEGMENT_OFF = 'text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200'
const BUTTON =
  'inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium border border-gray-200 dark:border-gray-700 ' +
  'bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 hover:border-gray-300 dark:hover:border-gray-600 ' +
  'disabled:text-gray-300 disabled:cursor-not-allowed'
const MENU_LABEL = 'px-3 pt-1.5 pb-0.5 text-[11px] font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500'
const MENU_ITEM =
  'flex justify-between gap-4 px-3 py-1.5 outline-hidden cursor-pointer text-gray-700 dark:text-gray-200 ' +
  'data-highlighted:bg-gray-50 dark:data-highlighted:bg-gray-700 data-disabled:opacity-40 data-disabled:cursor-not-allowed'

/**
 * The PI board's top bar. Three jobs, kept apart: what this PI is (name, state,
 * capacity, where it stands in time), how to look at it (backlog or focus, lanes
 * open or shut), and what to do with it (its Toolbox, adding to it). Readers see the first
 * two; the create actions only exist for whoever holds the edit lock.
 */
export function BoardToolbar({
  pi, effortUnit, pushStatuses, statusLabel,
  focusMode, onFocusModeChange,
  hasSwimlanes, allCollapsed, onCollapseAll,
  exportingCsv, onExportCsv, onExportPng, onReports, onForecast,
  canEdit, onAddEvent, onAddSwimlane,
}: Props) {
  const t = useIncrementTerm(pi?.project_id)
  // Its own raised surface, not the canvas the sprint headers sit on: this row
  // speaks for the whole PI, and must not read as one more row of the grid.
  return (
    <div className={`${PANEL_HEADER_HEIGHT} relative z-20 flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-[9px] border-b border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 shadow-soft-sm shrink-0`}>
      <div className="flex items-center gap-2 shrink-0">
        <h2 className="text-sm font-semibold text-gray-800 dark:text-gray-200">{pi?.name ?? `${t.One} Board`}</h2>
        {pi?.state && <PIStateBadge state={pi.state} />}
        {/* Where a planner learns the board is behind its team. It opens
            nothing here — the push lives with the team that moved (§6.7). */}
        {pushStatuses.map((status) => (
          <StalenessBadge
            key={status.team_id}
            status={status}
            showPushedAt
            teamName={pushStatuses.length > 1 ? status.team_name : undefined}
          />
        ))}
      </div>
      {pi && (
        <div className="w-60 shrink-0">
          <CapacityBar
            used={pi.total_effort ?? 0}
            available={pi.total_available ?? 0}
            unit={effortUnit}
            label={`${t.One} capacity`}
          />
        </div>
      )}
      {statusLabel && (
        <span className="text-xs px-2 py-0.5 rounded-full bg-gray-100 text-gray-600 dark:bg-gray-700/60 dark:text-gray-300 whitespace-nowrap">
          {statusLabel}
        </span>
      )}

      {/* The filter takes the room between the two halves; without a board around it, it is only the spacer. */}
      <BoardFilter />

      <div className="flex items-center gap-2">
        <div role="group" aria-label="Board view" className="inline-flex rounded-md border border-gray-200 dark:border-gray-700 overflow-hidden bg-white dark:bg-gray-800 divide-x divide-gray-200 dark:divide-gray-700">
          <button
            type="button"
            aria-pressed={!focusMode}
            onClick={() => onFocusModeChange(false)}
            title="Show the backlog beside the board"
            className={`${SEGMENT} ${focusMode ? SEGMENT_OFF : SEGMENT_ON}`}
          >
            Backlog
          </button>
          <button
            type="button"
            aria-pressed={focusMode}
            onClick={() => onFocusModeChange(true)}
            title="Hide the backlog and give the board the full width"
            className={`${SEGMENT} ${focusMode ? SEGMENT_ON : SEGMENT_OFF}`}
          >
            Focus
          </button>
        </div>
        <button
          type="button"
          onClick={() => onCollapseAll(!allCollapsed)}
          disabled={!hasSwimlanes}
          className="inline-flex items-center gap-1.5 px-2 py-1 text-xs font-medium text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200 disabled:text-gray-300 disabled:cursor-not-allowed"
        >
          {/* The lanes' own icon, showing their state: closed when all are, open otherwise. */}
          <DisclosureIcon open={!allCollapsed} />
          {allCollapsed ? 'Expand all' : 'Collapse all'}
        </button>
      </div>

      <span className="h-4 w-px bg-gray-200 dark:bg-gray-700" aria-hidden="true" />

      <DropdownMenu.Root>
        <DropdownMenu.Trigger className={BUTTON} disabled={!pi}>
          Toolbox <span aria-hidden="true" className="text-gray-400">▾</span>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="end"
            sideOffset={4}
            className="z-50 min-w-56 rounded-lg bg-white dark:bg-gray-800 shadow-xl border border-gray-100 dark:border-gray-700 py-1 text-sm"
          >
            {/* Every function of the PI view, grouped by topic (spec/pi-plan-baseline.md
                §2.3). A new one gets a group or an item here, not a header button. */}
            <DropdownMenu.Group>
              <DropdownMenu.Label className={MENU_LABEL}>Planning</DropdownMenu.Label>
              <DropdownMenu.Item className={MENU_ITEM} onSelect={onForecast}>
                {t.One} forecast… <span className="text-xs text-gray-400">forecast vs plan</span>
              </DropdownMenu.Item>
            </DropdownMenu.Group>
            <DropdownMenu.Separator className="my-1 h-px bg-gray-100 dark:bg-gray-700" />
            <DropdownMenu.Group>
              <DropdownMenu.Label className={MENU_LABEL}>Export</DropdownMenu.Label>
              <DropdownMenu.Item className={MENU_ITEM} disabled={exportingCsv} onSelect={onExportCsv}>
                {exportingCsv ? 'Exporting…' : 'CSV file'} <span className="text-xs text-gray-400">every PBI</span>
              </DropdownMenu.Item>
              <DropdownMenu.Item className={MENU_ITEM} onSelect={onExportPng}>
                PNG image <span className="text-xs text-gray-400">roadmap, list…</span>
              </DropdownMenu.Item>
              <DropdownMenu.Item className={MENU_ITEM} onSelect={onReports}>
                Reports <span className="text-xs text-gray-400">readiness, readout</span>
              </DropdownMenu.Item>
            </DropdownMenu.Group>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>

      {canEdit && (
        <>
          <span className="h-4 w-px bg-gray-200 dark:bg-gray-700" aria-hidden="true" />
          <div className="flex items-center gap-2">
            <button type="button" onClick={onAddEvent} className={BUTTON}>
              + Event
            </button>
            <button
              type="button"
              onClick={onAddSwimlane}
              className="inline-flex items-center px-2.5 py-1 rounded-md text-xs font-medium bg-blue-600 text-white hover:bg-blue-700"
            >
              + Swimlane
            </button>
          </div>
        </>
      )}
    </div>
  )
}
