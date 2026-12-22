import { useState } from 'react'
import { useDroppable } from '@dnd-kit/core'
import { useFeatures } from '@/hooks/useFeatures'
import { usePBIs } from '@/hooks/usePBIs'
import { useEffortUnit } from '@/hooks/useProjects'
import { BACKLOG_COLUMN_WIDTH, useSettingsStore } from '@/stores/settingsStore'
import { matchesFeatureQuery } from '@/utils/featureSearch'
import { DIMMED, RowDimScope, useRowMatch } from '@/hooks/useBoardFilterMatch'
import type { Feature, PBI } from '@/types'
import { BacklogFeatureCard } from './BacklogFeatureCard'
import { ColumnResizeHandle } from './ColumnResizeHandle'
import { PANEL_HEADER_HEIGHT } from '@/utils/boardLayout'

export interface FeatureDragData {
  type: 'feature'
  featureId: string
  fromLocation: 'backlog' | 'pi'
  fromSwimlaneId?: string | null
}

interface Props {
  readonly projectId: string
}

function groupByFeature(pbis: readonly PBI[]): Map<string, PBI[]> {
  const byFeature = new Map<string, PBI[]>()
  for (const pbi of pbis) {
    const id = pbi.parent_feature_system_id
    if (id == null) continue
    byFeature.set(id, [...(byFeature.get(id) ?? []), pbi])
  }
  return byFeature
}

interface RowProps {
  readonly feature: Feature
  readonly projectId: string
  readonly stories: readonly PBI[] | undefined
}

/**
 * A backlog feature under the board's filter (F6): a card it does not light
 * dims whole, here; one it lights tells its face and its stories what to dim.
 * Dimmed cards still open and drag.
 */
function BacklogRow({ feature, projectId, stories }: RowProps) {
  const match = useRowMatch(feature.system_id)
  const lit = match?.lit ?? true
  return (
    <RowDimScope match={match} lit={lit}>
      <div data-filter-dim={!lit || undefined} className={`transition-opacity ${lit ? '' : DIMMED}`}>
        <BacklogFeatureCard feature={feature} projectId={projectId} stories={stories} />
      </div>
    </RowDimScope>
  )
}

export function BacklogPanel({ projectId }: Props) {
  const { data: features, isLoading } = useFeatures(projectId)
  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState('')
  const backlogFeatures = features?.filter((f) => f.location === 'backlog') ?? []
  const visibleFeatures = backlogFeatures.filter((f) => matchesFeatureQuery(f, query))
  const isFiltering = query.trim().length > 0
  const effortUnit = useEffortUnit(projectId)
  const showEffortUnit = useSettingsStore((s) => s.showEffortUnit)
  const width = useSettingsStore((s) => s.backlogColumnWidth)
  const setWidth = useSettingsStore((s) => s.setBacklogColumnWidth)
  // Total effort describes the whole backlog, not the search result, so it stays
  // stable while the user types.
  const totalEffort = backlogFeatures.reduce((sum, f) => sum + (f.effort ?? 0), 0)
  // One request for the project's stories, shared with the Backlog page, split by
  // feature here: each card can count its PBIs and bugs without a fetch of its own.
  const { data: pbis } = usePBIs(projectId)
  const storiesByFeature = pbis && groupByFeature(pbis)

  const { setNodeRef, isOver } = useDroppable({
    id: 'backlog',
    data: { type: 'backlog' },
  })

  function closeSearch() {
    setQuery('')
    setSearchOpen(false)
  }

  return (
    <div
      data-testid="backlog-panel"
      className="relative flex flex-col h-full border-r border-white/50 dark:border-white/8 bg-canvas shrink-0"
      style={{ width }}
    >
      <div className={`${PANEL_HEADER_HEIGHT} px-3 py-4 border-b border-white/60 dark:border-white/10 bg-band flex items-center gap-2`}>
        <span className="text-xs font-semibold text-gray-600 dark:text-gray-300">Backlog</span>
        <span className="text-xs text-gray-400 dark:text-gray-500 bg-canvas shadow-soft-sm rounded-full px-1.5">
          {isFiltering ? `${visibleFeatures.length}/${backlogFeatures.length}` : backlogFeatures.length}
        </span>
        {totalEffort > 0 && (
          <span className="text-xs text-gray-400 dark:text-gray-500">{totalEffort}{showEffortUnit ? ` ${effortUnit}` : ''}</span>
        )}
        <button
          type="button"
          onClick={() => (searchOpen ? closeSearch() : setSearchOpen(true))}
          aria-label={searchOpen ? 'Close backlog search' : 'Search backlog'}
          title={searchOpen ? 'Close search' : 'Search by ID or title'}
          aria-expanded={searchOpen}
          className="ml-auto text-gray-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            className="w-3.5 h-3.5"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="11" cy="11" r="8" />
            <path d="m21 21-4.3-4.3" />
          </svg>
        </button>
      </div>

      {searchOpen && (
        <div className="px-2 py-1.5 border-b border-white/60 dark:border-white/10 bg-band">
          <input
            autoFocus
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape') closeSearch() }}
            placeholder="ID or title…"
            aria-label="Search backlog by ID or title"
            className="w-full text-xs px-2 py-1 rounded-md bg-canvas shadow-soft-sm border border-transparent focus:border-blue-300 focus:outline-hidden text-gray-800 dark:text-gray-200 placeholder:text-gray-400"
          />
        </div>
      )}

      <div
        ref={setNodeRef}
        data-testid="backlog-list"
        className={`flex-1 overflow-y-auto p-2 space-y-1.5 transition-colors ${
          isOver ? 'bg-blue-50 dark:bg-blue-900/30 ring-2 ring-inset ring-blue-300' : ''
        }`}
      >
        {isLoading && <p className="text-xs text-gray-400 dark:text-gray-500 py-4 text-center">Loading…</p>}
        {!isLoading && visibleFeatures.length === 0 && (
          <p className="text-xs text-gray-300 dark:text-gray-600 py-6 text-center">
            {isFiltering ? 'No matches' : (isOver ? 'Drop here' : 'Empty')}
          </p>
        )}
        {!isLoading && visibleFeatures.length > 0 && (
          visibleFeatures.map((f) => (
            <BacklogRow key={f.system_id} feature={f} projectId={projectId} stories={storiesByFeature?.get(f.system_id) ?? (pbis ? [] : undefined)} />
          ))
        )}
        {visibleFeatures.length > 0 && isOver && (
          <div className="h-8 rounded-sm border-2 border-dashed border-blue-300 flex items-center justify-center">
            <span className="text-xs text-blue-400">Return to backlog</span>
          </div>
        )}
      </div>
      <ColumnResizeHandle label="Resize backlog column" width={width} limits={BACKLOG_COLUMN_WIDTH} onResize={setWidth} />
    </div>
  )
}
