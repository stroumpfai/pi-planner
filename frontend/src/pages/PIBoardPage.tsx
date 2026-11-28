import { useMemo, useRef, useState } from 'react'
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
  closestCenter,
  type DragStartEvent,
  type DragEndEvent,
} from '@dnd-kit/core'
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
  arrayMove,
} from '@dnd-kit/sortable'
import { useQueryClient } from '@tanstack/react-query'
import { useSwimlinesForPI, useReorderSwimlines } from '@/hooks/useSwimlinesAndGroups'
import { groupsApi } from '@/services/groups'
import { pbisApi } from '@/services/pbis'
import { useSprints } from '@/hooks/useSprints'
import { usePIHolidays } from '@/hooks/useHolidays'
import { statusFor, useTeamCapacityStatus } from '@/hooks/useTeamPush'
import { useFeatures, useUpdateFeature } from '@/hooks/useFeatures'
import { useAuthStore } from '@/stores/authStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { useSwimlaneCollapseStore } from '@/stores/swimlaneCollapseStore'
import { useDragStore } from '@/stores/dragStore'
import { useReturnToFeatureZone } from '@/hooks/useReturnToFeatureZone'
import { usePIs } from '@/hooks/usePIs'
import { useEffortUnit, useProject } from '@/hooks/useProjects'
import { fetchPICSV } from '@/services/pis'
import { saveExport } from '@/services/saveExport'
import { CSV_FILE_LABEL, exportFilename } from '@/utils/exportFilename'
import { toast } from '@/stores/toastStore'
import { useMaxTextWidth } from '@/hooks/useMaxTextWidth'
import { SwimlaneRow } from '@/components/SwimlaneRow'
import { CreateSwimlaneModal } from '@/components/CreateSwimlaneModal'
import { SprintCapacityModal } from '@/components/SprintCapacityModal'
import { SprintColumnHeader } from '@/components/SprintColumnHeader'
import { SPRINT_COLUMN, SPRINT_COLUMN_MIN, boardMinWidth } from '@/utils/boardLayout'
import { StalenessBadge } from '@/components/StalenessBadge'
import { CapacityBar } from '@/components/CapacityBar'
import { BacklogPanel } from '@/components/BacklogPanel'
import { PIEventsRow } from '@/components/PIEventsRow'
import { PIEventModal } from '@/components/PIEventModal'
import { ExportPNGModal } from '@/components/ExportPNGModal'
import { ReportsModal } from '@/components/ReportsModal'
import { ActionTray, type TrayDropData } from '@/components/ActionTray'
import { DeleteCardDialog } from '@/components/DeleteCardDialog'
import { SplitFeatureModal, moveTargets } from '@/components/SplitFeatureModal'
import type { FeatureDragData } from '@/components/BacklogPanel'
import type { GroupDragData } from '@/components/GroupCard'
import type { PBIDragData } from '@/components/PBIRow'
import type { Feature, PIEvent, Sprint, Swimline } from '@/types'

interface Props {
  readonly projectId: string
  readonly piId: string
}

interface ActiveDrag {
  type: 'feature' | 'swimlane' | 'group' | 'pbi'
  label: string
}

type OverData = { type?: string; swimlaneId?: string; piId?: string; sprintIndex?: number }

const SWIMLANE_TITLE_MAX_WIDTH = 220

function getFeatureLabel(feature: Feature): string {
  const prefix = feature.id == null ? '' : `[${feature.id}] `
  return `${prefix}${feature.title}`
}

function applyFeatureDrop(
  activeData: FeatureDragData,
  overData: OverData | undefined,
  onMoveToSwimlane: (swimlaneId: string) => void,
  onReturnToBacklog: () => void,
): void {
  if (overData?.type === 'featurezone') {
    const targetId = overData.swimlaneId
    if (targetId && targetId !== activeData.fromSwimlaneId) {
      onMoveToSwimlane(targetId)
    }
  } else if (overData?.type === 'backlog' && activeData.fromLocation !== 'backlog') {
    onReturnToBacklog()
  }
}

function applySwimlaneReorder(
  activeId: string,
  overId: string,
  swimlines: Swimline[],
  onReorder: (swimlineId: string, order: string[]) => void,
): void {
  if (activeId === overId) return
  const oldIndex = swimlines.findIndex((s) => `swimlane:${s.system_id}` === activeId)
  const newIndex = swimlines.findIndex((s) => `swimlane:${s.system_id}` === overId)
  if (oldIndex === -1 || newIndex === -1) return
  const reordered = arrayMove(swimlines, oldIndex, newIndex)
  onReorder(swimlines[oldIndex].system_id, reordered.map((s) => s.system_id))
}

function PIStateBadgeInline({ state }: { readonly state: string }) {
  if (state === 'closed') return (
    <span className="text-xs px-2 py-0.5 rounded-full font-medium bg-green-100 text-green-700">
      Closed · Read-only
    </span>
  )
  if (state === 'in_progress') return (
    <span className="text-xs px-2 py-0.5 rounded-full font-medium bg-blue-100 text-blue-700 capitalize">
      In progress
    </span>
  )
  return (
    <span className="text-xs px-2 py-0.5 rounded-full font-medium bg-gray-100 text-gray-500 capitalize">
      {state}
    </span>
  )
}

function ResizeHandle({ onResize, currentWidth }: { readonly onResize: (w: number) => void; readonly currentWidth: number }) {
  function handleMouseDown(e: React.MouseEvent) {
    e.preventDefault()
    const startX = e.clientX
    const startWidth = currentWidth
    function onMove(ev: MouseEvent) {
      const next = Math.min(480, Math.max(120, startWidth + ev.clientX - startX))
      onResize(next)
    }
    function onUp() {
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
    }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
  }
  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'ArrowRight') onResize(Math.min(480, currentWidth + 8))
    else if (e.key === 'ArrowLeft') onResize(Math.max(120, currentWidth - 8))
  }
  return (
    <button
      type="button"
      aria-label="Resize feature column"
      onMouseDown={handleMouseDown}
      onKeyDown={handleKeyDown}
      className="absolute right-0 top-0 bottom-0 w-1.5 cursor-col-resize hover:bg-blue-300 transition-colors focus:outline-none focus:bg-blue-300 p-0 border-0 bg-transparent"
    />
  )
}

export function PIBoardPage({ projectId, piId }: Props) {
  const [showCreateSwimline, setShowCreateSwimline] = useState(false)
  const [activeDrag, setActiveDrag] = useState<ActiveDrag | null>(null)
  const [editCapacitySprint, setEditCapacitySprint] = useState<Sprint | null>(null)
  const [exportingCsv, setExportingCsv] = useState(false)
  const [exportPngOpen, setExportPngOpen] = useState(false)
  const [reportsOpen, setReportsOpen] = useState(false)
  const [eventModal, setEventModal] = useState<{ open: boolean; event?: PIEvent }>({ open: false })
  const isEditing = useAuthStore((s) => s.isEditing)
  const featureColumnWidth = useSettingsStore((s) => s.featureColumnWidth)
  const setFeatureColumnWidth = useSettingsStore((s) => s.setFeatureColumnWidth)
  const focusMode = useSettingsStore((s) => s.focusMode)
  const toggleFocusMode = useSettingsStore((s) => s.toggleFocusMode)

  const { data: pis } = usePIs(projectId)
  const { data: project } = useProject(projectId)
  const { data: swimlines } = useSwimlinesForPI(piId)
  const { data: sprints, isLoading: sprintsLoading } = useSprints(piId)
  const { data: piHolidays } = usePIHolidays(piId)
  const { data: features } = useFeatures(projectId)
  // The team behind this project's Available, if one derives it (§6.6). Readers
  // see it too: staleness is information, not an action.
  const { data: pushStatuses } = useTeamCapacityStatus(projectId)

  const updateFeature = useUpdateFeature(projectId)
  const reorderSwimlines = useReorderSwimlines(piId)
  const qc = useQueryClient()

  const pushStatus = statusFor(pushStatuses, projectId)
  const pi = pis?.find((p) => p.system_id === piId)
  const isClosedPI = pi?.state === 'closed'
  const canEdit = isEditing && !isClosedPI
  const effortUnit = useEffortUnit(projectId)
  const swimlineIds = swimlines?.map((s) => `swimlane:${s.system_id}`) ?? []
  const swimlaneSystemIds = useMemo(() => swimlines?.map((s) => s.system_id) ?? [], [swimlines])
  const setAllSwimlanesCollapsed = useSwimlaneCollapseStore((s) => s.setAll)
  const swimlaneNames = useMemo(() => swimlines?.map((s) => s.name) ?? [], [swimlines])
  const swimlaneTitleWidth = useMaxTextWidth(swimlaneNames, 'text-sm font-semibold', SWIMLANE_TITLE_MAX_WIDTH)

  async function handleExportCsv() {
    if (!pi) return
    setExportingCsv(true)
    try {
      // Straight from the click: Chrome/Edge open the Save dialog, others download.
      await saveExport(
        {
          filename: exportFilename(project?.name, pi.name, CSV_FILE_LABEL, 'csv'),
          mimeType: 'text/csv',
          description: 'CSV file',
        },
        () => fetchPICSV(piId),
      )
    } catch {
      toast.error('CSV export failed')
    } finally {
      setExportingCsv(false)
    }
  }

  const setDragging = useDragStore((s) => s.setDragging)
  const clearDragging = useDragStore((s) => s.clearDragging)
  const laneBoundDrag = useDragStore((s) => s.laneId !== null)
  const returnToFeatureZone = useReturnToFeatureZone(projectId)
  const boardViewportRef = useRef<HTMLDivElement>(null)
  const nextPiAvailable = moveTargets(pis ?? [], piId).candidates.length > 0
  const [moveToPi, setMoveToPi] = useState<GroupDragData | null>(null)
  const [pendingDelete, setPendingDelete] = useState<GroupDragData | null>(null)

  function deleteCard(gd: GroupDragData) {
    setPendingDelete(null)
    groupsApi
      .deleteWithStories(gd.groupId)
      .then(() => {
        void qc.invalidateQueries({ queryKey: ['groups', gd.swimlaneId] })
        void qc.invalidateQueries({ queryKey: ['pbis', projectId] })
      })
      .catch(() => toast.error('Could not delete'))
  }

  const sensors = useSensors(
    // 6 px of travel makes a drag; less is a click (see usePressToOpen).
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  function handleDragStart({ active }: DragStartEvent) {
    const data = active.data.current
    if (data?.type === 'feature') {
      const feature = features?.find((f) => f.system_id === data.featureId)
      setActiveDrag({ type: 'feature', label: feature ? getFeatureLabel(feature) : 'Feature' })
    } else if (data?.type === 'swimlane') {
      const swimlane = swimlines?.find((s) => s.system_id === data.swimlaneId)
      setActiveDrag({ type: 'swimlane', label: swimlane?.name ?? 'Swimlane' })
    } else if (data?.type === 'group') {
      const gd = data as GroupDragData
      setActiveDrag({ type: 'group', label: gd.label })
      setDragging(gd.groupId, 'group', { laneId: gd.swimlaneId, featureId: gd.featureId })
    } else if (data?.type === 'pbi') {
      const pd = data as PBIDragData
      setActiveDrag({ type: 'pbi', label: pd.pbiLabel })
      setDragging(pd.pbiId, 'pbi', { laneId: pd.swimlaneId, featureId: pd.featureId })
    }
  }

  function handleDragCancel() {
    setActiveDrag(null)
    clearDragging()
  }

  function handleDragEnd({ active, over }: DragEndEvent) {
    setActiveDrag(null)
    clearDragging()
    if (!over || !canEdit) return

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const activeData = active.data.current as Record<string, any>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const overData = over.data.current as Record<string, any> | undefined

    if (activeData.type === 'feature') {
      applyFeatureDrop(
        activeData as FeatureDragData,
        overData,
        (swimlaneId) => updateFeature.mutate({ featureId: (activeData as FeatureDragData).featureId, body: { swimlane_id: swimlaneId } }),
        () => updateFeature.mutate({ featureId: (activeData as FeatureDragData).featureId, body: { location: 'backlog' } }),
      )
      return
    }

    if (activeData.type === 'pbi' && overData?.type === 'sprintcell') {
      const pd = activeData as PBIDragData
      if (overData.swimlaneId !== pd.swimlaneId) return
      pbisApi
        .place(pd.pbiId, { sprint_index: overData.sprintIndex ?? 0 })
        .then(() => {
          void qc.invalidateQueries({ queryKey: ['groups', pd.swimlaneId] })
          void qc.invalidateQueries({ queryKey: ['pbis', projectId] })
        })
        .catch(() => {/* error reflected on next refetch */})
      return
    }

    if (activeData.type === 'group' && overData?.type === 'tray') {
      const gd = activeData as GroupDragData
      const action = (overData as TrayDropData).action
      if (action === 'return') returnToFeatureZone.request(gd)
      else if (action === 'nextpi') setMoveToPi(gd)
      else setPendingDelete(gd)
      return
    }

    if (activeData.type === 'group' && overData?.type === 'storyhome') {
      const gd = activeData as GroupDragData
      // Only home: a card never lands in another feature's zone.
      if (overData.featureId === gd.featureId) returnToFeatureZone.request(gd)
      return
    }

    if (activeData.type === 'group' && overData?.type === 'sprintcell') {
      const gd = activeData as GroupDragData
      if (overData.sprintIndex !== gd.fromSprintIndex) {
        groupsApi
          .update(gd.groupId, { sprint_index: overData.sprintIndex ?? null })
          .then(() => qc.invalidateQueries({ queryKey: ['groups', gd.swimlaneId] }))
          .catch(() => {/* error handled by React Query on next refetch */})
      }
      return
    }

    if (activeData.type === 'swimlane' && overData?.type === 'swimlane' && swimlines) {
      applySwimlaneReorder(
        active.id.toString(),
        over.id.toString(),
        swimlines,
        (swimlineId, order) => reorderSwimlines.mutate({ swimlineId, order }),
      )
    }
  }

  function renderBoardContent() {
    if (sprintsLoading) {
      return <p className="text-sm text-gray-400 px-4 py-6">Loading board…</p>
    }
    if (!swimlines?.length) {
      return (
        <div className="flex flex-col items-center justify-center h-48 gap-2">
          <p className="text-sm text-gray-400">No swimlanes yet</p>
          {canEdit && (
            <button
              type="button"
              onClick={() => setShowCreateSwimline(true)}
              className="text-sm text-blue-600 hover:text-blue-800 font-medium"
            >
              + Add first swimlane
            </button>
          )}
        </div>
      )
    }
    return (
      <SortableContext items={swimlineIds} strategy={verticalListSortingStrategy}>
        {swimlines.map((swimline) => (
          <SwimlaneRow
            key={swimline.system_id}
            swimline={swimline}
            sprints={sprints ?? []}
            features={features ?? []}
            projectId={projectId}
            piId={piId}
          />
        ))}
      </SortableContext>
    )
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={handleDragCancel}
      // A story or group can never leave its swimlane, so scrolling the board
      // vertically under it only gets in the way. Sideways stays, for wide PIs.
      autoScroll={{ threshold: { x: 0.2, y: laneBoundDrag ? 0 : 0.2 } }}
    >
      <div className="flex h-full overflow-hidden bg-canvas">
        {!focusMode && <BacklogPanel projectId={projectId} />}

        <div
          className="flex flex-col flex-1 overflow-hidden"
          style={{
            '--feature-col-width': `${featureColumnWidth}px`,
            '--swimlane-title-width': `${swimlaneTitleWidth}px`,
            '--sprint-col-min': SPRINT_COLUMN_MIN,
          } as React.CSSProperties}
        >
          {/* Board header: name + PI Available summary + Add Swimlane */}
          <div className="flex items-center justify-between px-4 py-[11px] border-b border-white/50 dark:border-white/5 bg-canvas flex-shrink-0 gap-4">
            <div className="flex items-center gap-2 flex-shrink-0">
              <h2 className="text-sm font-semibold text-gray-800 dark:text-gray-200">{pi?.name ?? 'PI Board'}</h2>
              {pi?.state && <PIStateBadgeInline state={pi.state} />}
              {/* Where a planner learns the board is behind its team. It opens
                  nothing here — the push lives with the team that moved (§6.7). */}
              <StalenessBadge status={pushStatus} showPushedAt />
            </div>
            {pi && (
              <div className="flex-1 max-w-xs">
                <CapacityBar used={pi.total_effort ?? 0} available={pi.total_available ?? 0} unit={effortUnit} />
              </div>
            )}
            <div className="flex items-center gap-4 flex-shrink-0">
              <button
                type="button"
                onClick={toggleFocusMode}
                title={focusMode ? 'Exit focus mode' : 'Enter focus mode'}
                className="text-gray-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
              >
                {focusMode ? (
                  <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <rect x="3" y="3" width="18" height="18" rx="2" />
                    <path d="M9 3v18" />
                    <path d="m14 9 3 3-3 3" />
                  </svg>
                ) : (
                  <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <rect x="3" y="3" width="18" height="18" rx="2" />
                    <path d="M9 3v18" />
                    <path d="m16 15-3-3 3-3" />
                  </svg>
                )}
              </button>
              <span className="text-gray-200 dark:text-gray-700">|</span>
              <button
                type="button"
                onClick={() => setAllSwimlanesCollapsed(piId, swimlaneSystemIds, true)}
                disabled={!swimlaneSystemIds.length}
                className="text-xs text-blue-600 hover:text-blue-800 disabled:text-gray-300 disabled:cursor-not-allowed font-medium"
              >
                Collapse All
              </button>
              <button
                type="button"
                onClick={() => setAllSwimlanesCollapsed(piId, swimlaneSystemIds, false)}
                disabled={!swimlaneSystemIds.length}
                className="text-xs text-blue-600 hover:text-blue-800 disabled:text-gray-300 disabled:cursor-not-allowed font-medium"
              >
                Expand All
              </button>
              <span className="text-gray-200 dark:text-gray-700">|</span>
              <button
                type="button"
                onClick={() => void handleExportCsv()}
                disabled={exportingCsv || !pi}
                title="Export PI as CSV"
                className="text-xs text-blue-600 hover:text-blue-800 disabled:text-gray-300 disabled:cursor-not-allowed font-medium"
              >
                {exportingCsv ? 'Exporting…' : 'Export CSV'}
              </button>
              <button
                type="button"
                onClick={() => setExportPngOpen(true)}
                disabled={!pi}
                title="Export PI as PNG image"
                className="text-xs text-blue-600 hover:text-blue-800 disabled:text-gray-300 disabled:cursor-not-allowed font-medium"
              >
                Export PNG
              </button>
              <button
                type="button"
                onClick={() => setReportsOpen(true)}
                disabled={!pi}
                title="Export a readiness or planning-readout report"
                className="text-xs text-blue-600 hover:text-blue-800 disabled:text-gray-300 disabled:cursor-not-allowed font-medium"
              >
                Reports
              </button>
              <span className="text-gray-200 dark:text-gray-700">|</span>
              <button
                type="button"
                onClick={() => setShowCreateSwimline(true)}
                disabled={!canEdit}
                title={canEdit ? undefined : 'Request Edit Mode to add swimlanes'}
                className="text-xs text-blue-600 hover:text-blue-800 disabled:text-gray-300 disabled:cursor-not-allowed font-medium"
              >
                + Add Swimlane
              </button>
            </div>
          </div>

          <div className="relative flex-1 flex flex-col overflow-hidden">
          <div ref={boardViewportRef} className="flex-1 overflow-auto">
            {/* Every row is at least this wide, so on a narrow screen the board
                scrolls sideways rather than squeezing columns out of line.
                Editors get bottom room deeper than the tray's band, so the last
                swimlane can always be scrolled clear of it. */}
            <div style={{ minWidth: boardMinWidth(sprints?.length ?? 0) }} className={canEdit ? 'pb-20' : undefined}>
              {/* Column headers: sticky so they stay visible while swimlanes scroll */}
              <div className="sticky top-0 z-10 flex border-b border-white/50 dark:border-white/5 bg-canvas flex-shrink-0">
                <div
                  className="flex-shrink-0 border-r border-white/50 dark:border-white/5 px-3 py-1.5 relative"
                  style={{ width: 'var(--feature-col-width, 192px)' }}
                >
                  <span className="text-xs font-semibold text-gray-500 dark:text-gray-400">Swimlane / Features</span>
                  <ResizeHandle onResize={setFeatureColumnWidth} currentWidth={featureColumnWidth} />
                </div>
                {sprints?.map((sprint) => (
                  <div key={sprint.system_id} className={SPRINT_COLUMN}>
                    <SprintColumnHeader
                      sprint={sprint}
                      usedEffort={sprint.effort ?? 0}
                      unit={effortUnit}
                      onEditCapacity={canEdit ? () => setEditCapacitySprint(sprint) : undefined}
                      pushStatus={pushStatus}
                      holidays={piHolidays?.sprints.find((s) => s.sprint_id === sprint.system_id)?.holidays}
                    />
                  </div>
                ))}
              </div>

              <PIEventsRow
                piId={piId}
                sprints={sprints ?? []}
                canEdit={canEdit}
                onAdd={() => setEventModal({ open: true })}
                onEdit={(ev) => setEventModal({ open: true, event: ev })}
              />

              {renderBoardContent()}
            </div>
          </div>
          {canEdit && <ActionTray viewportRef={boardViewportRef} nextPiAvailable={nextPiAvailable} />}
          </div>
        </div>
      </div>

      <DragOverlay dropAnimation={null}>
        {activeDrag?.type === 'feature' && (
          <div className="bg-white border border-blue-400 rounded-md px-3 py-2 shadow-lg text-sm text-gray-800 max-w-40 truncate cursor-grabbing">
            {activeDrag.label}
          </div>
        )}
        {activeDrag?.type === 'group' && (
          <div className="bg-white border border-blue-400 rounded-md px-3 py-2 shadow-lg text-xs font-semibold text-gray-800 cursor-grabbing">
            {activeDrag.label}
          </div>
        )}
        {activeDrag?.type === 'pbi' && (
          <div className="bg-white border border-blue-400 rounded px-3 py-2 shadow-lg text-xs text-gray-700 cursor-grabbing">
            {activeDrag.label}
          </div>
        )}
        {activeDrag?.type === 'swimlane' && (
          <div className="bg-gray-100 border border-blue-400 rounded px-3 py-2 shadow-lg text-sm font-semibold text-gray-800 cursor-grabbing">
            {activeDrag.label}
          </div>
        )}
      </DragOverlay>

      {returnToFeatureZone.dialog}

      {moveToPi && (
        <SplitFeatureModal
          open
          projectId={projectId}
          featureId={moveToPi.featureId}
          currentPiId={piId}
          currentSwimlaneId={moveToPi.swimlaneId}
          pbiIds={moveToPi.stories.map((st) => st.id)}
          onClose={() => setMoveToPi(null)}
        />
      )}

      <DeleteCardDialog
        target={pendingDelete && {
          label: pendingDelete.storyId ? (pendingDelete.stories[0]?.label ?? pendingDelete.label) : pendingDelete.label,
          isGroup: !pendingDelete.storyId,
          stories: pendingDelete.stories,
        }}
        onConfirm={() => { if (pendingDelete) deleteCard(pendingDelete) }}
        onCancel={() => setPendingDelete(null)}
      />

      <CreateSwimlaneModal
        open={showCreateSwimline}
        piId={piId}
        onClose={() => setShowCreateSwimline(false)}
      />

      {editCapacitySprint && (
        <SprintCapacityModal
          open
          sprint={editCapacitySprint}
          piId={piId}
          pushStatus={pushStatus}
          onClose={() => setEditCapacitySprint(null)}
        />
      )}

      <PIEventModal
        open={eventModal.open}
        piId={piId}
        event={eventModal.event}
        onClose={() => setEventModal({ open: false })}
      />

      {pi && (
        <ExportPNGModal
          open={exportPngOpen}
          piId={piId}
          piName={pi.name}
          projectName={project?.name}
          isEmpty={swimlines?.length === 0}
          onClose={() => setExportPngOpen(false)}
        />
      )}

      {pi && (
        <ReportsModal
          open={reportsOpen}
          piId={piId}
          piName={pi.name}
          projectName={project?.name}
          onClose={() => setReportsOpen(false)}
        />
      )}
    </DndContext>
  )
}
