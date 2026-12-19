import { useMemo, useRef, useState } from 'react'
import { useIncrementTerm } from '@/hooks/useIncrementTerm'
import { useQueryClient } from '@tanstack/react-query'
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
  type DragStartEvent,
  type DragEndEvent,
} from '@dnd-kit/core'
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
  arrayMove,
} from '@dnd-kit/sortable'
import { useSwimlinesForPI } from '@/hooks/useSwimlinesAndGroups'
import { useDeleteCard, useMoveFeature, useMoveGroup, usePlaceStory, useReorderSwimlanes } from '@/hooks/useBoardDrops'
import { useSprints } from '@/hooks/useSprints'
import { usePIHolidays } from '@/hooks/useHolidays'
import { statusFor, useTeamCapacityStatus } from '@/hooks/useTeamPush'
import { useDeleteFeature, useFeatures } from '@/hooks/useFeatures'
import { useDeletePBI } from '@/hooks/usePBIs'
import { useAuthStore } from '@/stores/authStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { useSwimlaneCollapseStore } from '@/stores/swimlaneCollapseStore'
import { useDragStore } from '@/stores/dragStore'
import { useReturnToFeatureZone } from '@/hooks/useReturnToFeatureZone'
import { useBoardFind } from '@/hooks/useBoardFind'
import { BoardEditScope } from '@/hooks/useCanEditBoard'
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
import { BoardToolbar } from '@/components/BoardToolbar'
import { BoardFindBox, BoardFindButton } from '@/components/BoardFindBox'
import { BoardTimeOverlay } from '@/components/BoardTimeOverlay'
import { BacklogPanel } from '@/components/BacklogPanel'
import { PITimelineRow } from '@/components/PITimelineRow'
import { currentSprintColumn, piStatusLabel } from '@/utils/timeline'
import { todayIso } from '@/utils/workingDays'
import { PIEventModal } from '@/components/PIEventModal'
import { ExportPNGModal } from '@/components/ExportPNGModal'
import type { ExportPNGLayout } from '@/services/pis'
import { ReportsModal } from '@/components/ReportsModal'
import { PIForecastModal } from '@/components/PIForecastModal'
import { ActionTray } from '@/components/ActionTray'
import { BoardScrollSurface } from '@/components/BoardScrollSurface'
import { DeleteCardDialog } from '@/components/DeleteCardDialog'
import { DeleteFeatureDialog } from '@/components/DeleteFeatureDialog'
import { CarryFeatureModal } from '@/components/CarryFeatureModal'
import { SplitFeatureModal, moveTargets } from '@/components/SplitFeatureModal'
import type { FeatureDragData } from '@/components/BacklogPanel'
import type { GroupDragData } from '@/components/GroupCard'
import type { PBIDragData } from '@/components/PBISelectList'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { boardCollision, canDrop, type BoardDrag, type BoardTarget } from '@/utils/boardDrop'
import type { Feature, PBI, PIEvent, Sprint, SprintHoliday, Swimline } from '@/types'

interface Props {
  readonly projectId: string
  readonly piId: string
}

interface ActiveDrag {
  type: 'feature' | 'swimlane' | 'group' | 'pbi'
  label: string
}

const SWIMLANE_TITLE_MAX_WIDTH = 220

function getFeatureLabel(feature: Feature): string {
  const prefix = feature.id == null ? '' : `[${feature.id}] `
  return `${prefix}${feature.title}`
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
      className="absolute right-0 top-0 bottom-0 w-1.5 cursor-col-resize hover:bg-blue-300 transition-colors focus:outline-hidden focus:bg-blue-300 p-0 border-0 bg-transparent"
    />
  )
}

export function PIBoardPage({ projectId, piId }: Props) {
  const [showCreateSwimline, setShowCreateSwimline] = useState(false)
  const [activeDrag, setActiveDrag] = useState<ActiveDrag | null>(null)
  const [editCapacitySprint, setEditCapacitySprint] = useState<Sprint | null>(null)
  const [exportingCsv, setExportingCsv] = useState(false)
  const [exportPngOpen, setExportPngOpen] = useState(false)
  // The forecast modal opens the dialog on its own layout; the Toolbox on the last one exported.
  const [exportPngLayout, setExportPngLayout] = useState<ExportPNGLayout>()
  const [reportsOpen, setReportsOpen] = useState(false)
  const [forecastOpen, setForecastOpen] = useState(false)
  const [eventModal, setEventModal] = useState<{ open: boolean; event?: PIEvent }>({ open: false })
  const isEditing = useAuthStore((s) => s.isEditing)
  const featureColumnWidth = useSettingsStore((s) => s.featureColumnWidth)
  const setFeatureColumnWidth = useSettingsStore((s) => s.setFeatureColumnWidth)
  const focusMode = useSettingsStore((s) => s.focusMode)
  const toggleFocusMode = useSettingsStore((s) => s.toggleFocusMode)
  const collapsedLanes = useSwimlaneCollapseStore((s) => s.collapsed)

  const { data: pis } = usePIs(projectId)
  const term = useIncrementTerm(projectId)
  const { data: project } = useProject(projectId)
  const { data: swimlines } = useSwimlinesForPI(piId)
  const { data: sprints, isLoading: sprintsLoading } = useSprints(piId)
  const { data: piHolidays } = usePIHolidays(piId)
  const { data: features } = useFeatures(projectId)
  // The team behind this project's Available, if one derives it (§6.6). Readers
  // see it too: staleness is information, not an action.
  const { data: pushStatuses } = useTeamCapacityStatus(projectId)

  const moveFeature = useMoveFeature(projectId)
  const moveGroup = useMoveGroup(projectId)
  const placeStory = usePlaceStory(projectId)
  const reorderSwimlanes = useReorderSwimlanes(projectId, piId)

  const pushStatus = statusFor(pushStatuses, projectId)
  const pi = pis?.find((p) => p.system_id === piId)
  const isClosedPI = pi?.state === 'closed'
  const canEdit = isEditing && !isClosedPI
  const effortUnit = useEffortUnit(projectId)
  const swimlineIds = swimlines?.map((s) => `swimlane:${s.system_id}`) ?? []
  const swimlaneSystemIds = useMemo(() => swimlines?.map((s) => s.system_id) ?? [], [swimlines])
  const setAllSwimlanesCollapsed = useSwimlaneCollapseStore((s) => s.setAll)
  const allCollapsed = swimlaneSystemIds.length > 0
    && swimlaneSystemIds.every((id) => collapsedLanes[`${piId}:${id}`])
  const find = useBoardFind(piId, swimlaneSystemIds, features)
  // "Today" on the board is the viewer's own date: the sprint they think of as current.
  const today = todayIso()
  const currentColumn = sprints ? currentSprintColumn(today, sprints) : null
  const statusLabel = sprints ? piStatusLabel(today, sprints) : null
  const piHolidayList = useMemo<SprintHoliday[]>(
    () => piHolidays?.sprints.flatMap((s) => s.holidays) ?? [],
    [piHolidays],
  )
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
  // Stories bound for Next PI…: a card's, or one PBI from a feature zone.
  const [moveToPi, setMoveToPi] = useState<{ featureId: string; swimlaneId: string; pbiIds: string[] } | null>(null)
  const [pendingDelete, setPendingDelete] = useState<GroupDragData | null>(null)
  // A feature card dropped on the tray (ADR 0021).
  const [carryFeature, setCarryFeature] = useState<Feature | null>(null)
  const [pendingFeatureDelete, setPendingFeatureDelete] = useState<Feature | null>(null)
  const [pendingStoryDelete, setPendingStoryDelete] = useState<PBIDragData | null>(null)

  const deleteCardMutation = useDeleteCard(projectId)
  function deleteCard(gd: GroupDragData) {
    setPendingDelete(null)
    deleteCardMutation.mutate({ groupId: gd.groupId, swimlaneId: gd.swimlaneId })
  }
  const deleteFeature = useDeleteFeature(projectId)
  const deletePBI = useDeletePBI(projectId)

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
      // Only a feature on the board gets the tray; one from the backlog has no PI to leave.
      if ((data as FeatureDragData).fromLocation === 'pi') setDragging(data.featureId, 'feature')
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

  // A feature that goes to the backlog loses its groups and its stories leave
  // their sprints, with no undo (§ backlog moves): ask first when any are placed.
  const queryClient = useQueryClient()
  const [pendingBacklog, setPendingBacklog] = useState<{ feature: Feature; placed: number } | null>(null)
  function sendToBacklog(feature: Feature) {
    const pbis = queryClient.getQueryData<PBI[]>(['pbis', projectId, feature.system_id]) ?? []
    const placed = pbis.filter((p) => p.group_id != null).length
    if (placed > 0) setPendingBacklog({ feature, placed })
    else moveFeature.mutate({ featureId: feature.system_id, to: 'backlog' })
  }

  function handleDragEnd({ active, over }: DragEndEvent) {
    setActiveDrag(null)
    clearDragging()
    if (!over || !canEdit) return

    const activeData = active.data.current as BoardDrag | undefined
    const overData = over.data.current as BoardTarget | undefined
    // The collision only offers accepted targets; this also covers a drop that
    // reaches here another way (a keyboard drop, a target that moved under it).
    if (!activeData || !overData || !canDrop(activeData, overData)) return

    if (activeData.type === 'feature') {
      const feature = features?.find((f) => f.system_id === activeData.featureId)
      if (overData.type === 'tray') {
        if (!feature) return
        if (overData.action === 'backlog') sendToBacklog(feature)
        else if (overData.action === 'nextpi') setCarryFeature(feature)
        else if (overData.action === 'delete') setPendingFeatureDelete(feature)
      } else if (overData.type === 'backlog') {
        if (feature) sendToBacklog(feature)
      } else if (overData.type === 'featurezone' || overData.type === 'lanehead' || overData.type === 'storyhome') {
        moveFeature.mutate({ featureId: activeData.featureId, to: 'swimlane', swimlaneId: overData.swimlaneId, piId })
      }
      return
    }

    if (activeData.type === 'pbi') {
      if (overData.type === 'tray') {
        if (overData.action === 'nextpi') setMoveToPi({ featureId: activeData.featureId, swimlaneId: activeData.swimlaneId, pbiIds: [activeData.pbiId] })
        else if (overData.action === 'delete') setPendingStoryDelete(activeData)
      } else if (overData.type === 'sprintcell') {
        placeStory.mutate({
          pbiId: activeData.pbiId,
          swimlaneId: activeData.swimlaneId,
          featureId: activeData.featureId,
          sprintIndex: overData.sprintIndex ?? 0,
        })
      }
      return
    }

    if (activeData.type === 'group') {
      const gd = activeData
      if (overData.type === 'tray') {
        if (overData.action === 'return') returnToFeatureZone.request(gd)
        else if (overData.action === 'nextpi') setMoveToPi({ featureId: gd.featureId, swimlaneId: gd.swimlaneId, pbiIds: gd.stories.map((st) => st.id) })
        else setPendingDelete(gd)
      } else if (overData.type === 'storyhome') {
        returnToFeatureZone.request(gd)
      } else if (overData.type === 'sprintcell') {
        moveGroup.mutate({ groupId: gd.groupId, swimlaneId: gd.swimlaneId, sprintIndex: overData.sprintIndex ?? null })
      }
      return
    }

    if (overData.type === 'swimlane' && swimlines) {
      applySwimlaneReorder(
        active.id.toString(),
        over.id.toString(),
        swimlines,
        (swimlineId, order) => reorderSwimlanes.mutate({ swimlineId, order }),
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
            currentColumn={currentColumn}
          />
        ))}
      </SortableContext>
    )
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={boardCollision}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={handleDragCancel}
      // A story or group can never leave its swimlane, so scrolling the board
      // vertically under it only gets in the way. Sideways stays, for wide PIs.
      autoScroll={{ threshold: { x: 0.2, y: laneBoundDrag ? 0 : 0.2 } }}
    >
      <BoardEditScope piClosed={isClosedPI}>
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
          <BoardToolbar
            pi={pi}
            effortUnit={effortUnit}
            pushStatus={pushStatus}
            statusLabel={statusLabel}
            focusMode={focusMode}
            onFocusModeChange={(focus) => { if (focus !== focusMode) toggleFocusMode() }}
            hasSwimlanes={swimlaneSystemIds.length > 0}
            allCollapsed={allCollapsed}
            onCollapseAll={(collapsed) => setAllSwimlanesCollapsed(piId, swimlaneSystemIds, collapsed)}
            exportingCsv={exportingCsv}
            onExportCsv={() => void handleExportCsv()}
            onExportPng={() => {
              setExportPngLayout(undefined)
              setExportPngOpen(true)
            }}
            onReports={() => setReportsOpen(true)}
            onForecast={() => setForecastOpen(true)}
            canEdit={canEdit}
            onAddEvent={() => setEventModal({ open: true })}
            onAddSwimlane={() => setShowCreateSwimline(true)}
          />

          <div className="relative flex-1 flex flex-col overflow-hidden">
          <div ref={boardViewportRef} data-board-viewport className="flex-1 overflow-auto">
            {/* Every row is at least this wide, so on a narrow screen the board
                scrolls sideways rather than squeezing columns out of line.
                Editors get bottom room deeper than the tray's band, so the last
                swimlane can always be scrolled clear of it. */}
            <BoardScrollSurface style={{ minWidth: boardMinWidth(sprints?.length ?? 0) }} className={canEdit ? 'pb-20' : undefined}>
              {/* Sprint headers and the timeline: one sticky block, so the dates stay
                  in view while the swimlanes scroll under them. */}
              <div className="sticky top-0 z-10 bg-canvas border-b border-white/50 dark:border-white/5">
              <div className="flex shrink-0">
                <div
                  className="shrink-0 border-r border-white/50 dark:border-white/5 px-3 py-1.5 relative"
                  style={{ width: 'var(--feature-col-width, 192px)' }}
                >
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-gray-500 dark:text-gray-400">Swimlane / Features</span>
                    {swimlaneSystemIds.length > 0 && (
                      <BoardFindButton
                        open={find.open}
                        onToggle={() => (find.open ? find.close() : find.setOpen(true))}
                      />
                    )}
                  </div>
                  {find.open && (
                    <BoardFindBox
                      query={find.query}
                      onQueryChange={find.setQuery}
                      matchCount={find.matchCount}
                      activeIndex={find.activeIndex}
                      onStep={find.step}
                      onClose={find.close}
                    />
                  )}
                  <ResizeHandle onResize={setFeatureColumnWidth} currentWidth={featureColumnWidth} />
                </div>
                {sprints?.map((sprint, column) => (
                  <div key={sprint.system_id} className={SPRINT_COLUMN}>
                    <SprintColumnHeader
                      sprint={sprint}
                      usedEffort={sprint.effort ?? 0}
                      unit={effortUnit}
                      onEditCapacity={canEdit ? () => setEditCapacitySprint(sprint) : undefined}
                      pushStatus={pushStatus}
                      holidays={piHolidays?.sprints.find((s) => s.sprint_id === sprint.system_id)?.holidays}
                      isCurrent={column === currentColumn}
                    />
                  </div>
                ))}
              </div>

              <PITimelineRow
                piId={piId}
                sprints={sprints ?? []}
                canEdit={canEdit}
                onEdit={(ev) => setEventModal({ open: true, event: ev })}
                holidays={piHolidayList}
                currentColumn={currentColumn}
              />
              </div>

              <div className="relative">
                {renderBoardContent()}
                <BoardTimeOverlay piId={piId} sprints={sprints ?? []} />
              </div>
            </BoardScrollSurface>
          </div>
          {canEdit && <ActionTray viewportRef={boardViewportRef} nextPiAvailable={nextPiAvailable} term={term} />}
          </div>
        </div>
      </div>
      </BoardEditScope>

      <DragOverlay dropAnimation={null}>
        {activeDrag?.type === 'feature' && (
          <div className="bg-white dark:bg-gray-800 border border-blue-400 rounded-md px-3 py-2 shadow-lg text-sm text-gray-800 dark:text-gray-100 max-w-40 truncate cursor-grabbing">
            {activeDrag.label}
          </div>
        )}
        {activeDrag?.type === 'group' && (
          <div className="bg-white dark:bg-gray-800 border border-blue-400 rounded-md px-3 py-2 shadow-lg text-xs font-semibold text-gray-800 dark:text-gray-100 cursor-grabbing">
            {activeDrag.label}
          </div>
        )}
        {activeDrag?.type === 'pbi' && (
          <div className="bg-white dark:bg-gray-800 border border-blue-400 rounded-sm px-3 py-2 shadow-lg text-xs text-gray-700 dark:text-gray-200 cursor-grabbing">
            {activeDrag.label}
          </div>
        )}
        {activeDrag?.type === 'swimlane' && (
          <div className="bg-gray-100 dark:bg-gray-700 border border-blue-400 rounded-sm px-3 py-2 shadow-lg text-sm font-semibold text-gray-800 dark:text-gray-100 cursor-grabbing">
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
          pbiIds={moveToPi.pbiIds}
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

      <DeleteCardDialog
        target={pendingStoryDelete && { label: pendingStoryDelete.pbiLabel, isGroup: false, stories: [] }}
        onConfirm={() => {
          if (pendingStoryDelete) deletePBI.mutate(pendingStoryDelete.pbiId)
          setPendingStoryDelete(null)
        }}
        onCancel={() => setPendingStoryDelete(null)}
      />

      <ConfirmDialog
        open={pendingBacklog !== null}
        title={`Move "${pendingBacklog?.feature.title ?? ''}" to the backlog?`}
        description={`${pendingBacklog?.placed ?? 0} of its stories are placed in sprints. In the backlog they come off their sprints and its groups are deleted — this cannot be undone.`}
        confirmLabel="Move to backlog"
        destructive
        onConfirm={() => {
          if (pendingBacklog) moveFeature.mutate({ featureId: pendingBacklog.feature.system_id, to: 'backlog' })
          setPendingBacklog(null)
        }}
        onCancel={() => setPendingBacklog(null)}
      />

      <CarryFeatureModal feature={carryFeature} projectId={projectId} onClose={() => setCarryFeature(null)} />

      <DeleteFeatureDialog
        feature={pendingFeatureDelete}
        pending={deleteFeature.isPending}
        onConfirm={() => {
          if (pendingFeatureDelete) deleteFeature.mutate(pendingFeatureDelete.system_id)
          setPendingFeatureDelete(null)
        }}
        onCancel={() => setPendingFeatureDelete(null)}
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
        piRange={pi?.start_date && pi.end_date ? { from: pi.start_date, to: pi.end_date, label: pi.name } : undefined}
        term={term}
        onClose={() => setEventModal({ open: false })}
      />

      {pi && (
        <ExportPNGModal
          open={exportPngOpen}
          piId={piId}
          piName={pi.name}
          projectName={project?.name}
          isEmpty={swimlines?.length === 0}
          initialLayout={exportPngLayout}
          term={term}
          onClose={() => setExportPngOpen(false)}
        />
      )}

      {pi && (
        <ReportsModal
          open={reportsOpen}
          piId={piId}
          piName={pi.name}
          projectName={project?.name}
          term={term}
          onClose={() => setReportsOpen(false)}
        />
      )}

      {pi && (
        <PIForecastModal
          open={forecastOpen}
          piId={piId}
          projectId={projectId}
          piName={pi.name}
          canEdit={canEdit}
          onExportPng={() => {
            setForecastOpen(false)
            setExportPngLayout('forecast')
            setExportPngOpen(true)
          }}
          onClose={() => setForecastOpen(false)}
        />
      )}
    </DndContext>
  )
}
