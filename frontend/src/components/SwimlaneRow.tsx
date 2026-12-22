import { useMemo, useState } from 'react'
import { sprintColumnProps } from '@/utils/boardLayout'
import { useSortable } from '@dnd-kit/sortable'
import { useDroppable } from '@dnd-kit/core'
import { CSS } from '@dnd-kit/utilities'
import { useAuthStore } from '@/stores/authStore'
import { useCanEditBoard } from '@/hooks/useCanEditBoard'
import { useSwimlaneCollapseStore } from '@/stores/swimlaneCollapseStore'
import { useDragStore } from '@/stores/dragStore'
import { useBoardFindStore } from '@/stores/boardFindStore'
import { useBoardFilterBoard } from '@/hooks/useBoardFilterMatch'
import { matchesFeatureQuery } from '@/utils/featureSearch'
import { useDeleteSwimline, useUpdateSwimline, useGroupsForSwimline } from '@/hooks/useSwimlinesAndGroups'
import { useEffortUnit } from '@/hooks/useProjects'
import { CapacityBar } from './CapacityBar'
import { ConfirmDialog } from './ConfirmDialog'
import { DisclosureIcon } from './DisclosureIcon'
import { FeatureSubRow } from './FeatureSubRow'
import type { Feature, Sprint, Swimline } from '@/types'

interface FeatureDropZoneProps {
  readonly swimlaneId: string
  readonly piId: string
  readonly isEmpty: boolean
  readonly sprints: Sprint[]
  readonly currentColumn: number | null
}

function FeatureDropZone({ swimlaneId, piId, isEmpty, sprints, currentColumn }: FeatureDropZoneProps) {
  const { setNodeRef, isOver } = useDroppable({
    id: `featurezone:${swimlaneId}`,
    data: { type: 'featurezone', swimlaneId, piId },
  })
  return (
    <div className="flex min-h-16">
      <div
        ref={setNodeRef}
        className={`shrink-0 border-r border-white/50 dark:border-white/5 p-2 transition-colors ${
          isOver ? 'bg-blue-50/80 dark:bg-blue-900/30 ring-1 ring-blue-200' : ''
        }`}
        style={{ width: 'var(--feature-col-width, 192px)' }}
      >
        {(isEmpty || isOver) && (
          <p className={`text-xs text-center py-4 ${isOver ? 'text-blue-400' : 'text-gray-300'}`}>
            {isOver ? 'Drop here' : 'Drop features here'}
          </p>
        )}
      </div>
      {sprints.map((sprint, column) => (
        <div key={sprint.system_id} {...sprintColumnProps(column, currentColumn)} />
      ))}
    </div>
  )
}

interface LitBadge {
  readonly text: string
  readonly title: string
  readonly className: string
}

/**
 * The badge on a collapsed lane's header: "2 found" for the find, "2 match" for
 * the filter or for both together. Nothing when no row is lit, or nothing dims.
 */
function laneLitBadge(lit: number, total: number, finding: boolean, filtering: boolean): LitBadge | null {
  if (lit === 0) return null
  const of = `${lit} of ${total} ${total === 1 ? 'feature' : 'features'}`
  if (filtering) {
    return {
      text: `${lit} match`,
      title: finding ? `${of} match the find and the filter` : `${of} match the filter`,
      className: 'text-blue-800 bg-blue-50 dark:bg-blue-900/30 dark:text-blue-200',
    }
  }
  return {
    text: `${lit} found`,
    title: `${of} match the find`,
    className: 'text-amber-800 bg-amber-100 dark:bg-amber-900/40 dark:text-amber-300',
  }
}

interface Props {
  readonly swimline: Swimline
  readonly sprints: Sprint[]
  readonly features: Feature[]
  readonly projectId: string
  readonly piId: string
  /** Column of the sprint that contains today: its cells in this lane are tinted. */
  readonly currentColumn?: number | null
}

export function SwimlaneRow({ swimline, sprints, features, projectId, piId, currentColumn = null }: Props) {
  const collapsed = useSwimlaneCollapseStore((s) => s.isCollapsed(piId, swimline.system_id))
  const toggleCollapsed = useSwimlaneCollapseStore((s) => s.toggle)
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [newName, setNewName] = useState('')
  const [renameError, setRenameError] = useState<string | null>(null)
  const isEditing = useAuthStore((s) => s.isEditing)
  const canEditBoard = useCanEditBoard()
  const effortUnit = useEffortUnit(projectId)
  const deleteSwimline = useDeleteSwimline(piId)
  const updateSwimline = useUpdateSwimline(piId)

  function handleRenameSubmit() {
    const trimmed = newName.trim()
    if (!trimmed || trimmed === swimline.name) {
      setRenaming(false)
      setRenameError(null)
      return
    }
    if (updateSwimline.isPending) return
    updateSwimline.mutate(
      { swimlineId: swimline.system_id, body: { name: trimmed } },
      {
        onSuccess: () => { setRenaming(false); setRenameError(null) },
        onError: (err: unknown) => {
          const msg = (err as { response?: { data?: { detail?: { message?: string } } } })
            ?.response?.data?.detail?.message ?? 'Could not rename swimlane'
          setRenameError(msg)
        },
      }
    )
  }
  const { data: groups = [] } = useGroupsForSwimline(swimline.system_id)
  // While a story or group is dragged, the lanes it cannot reach step back.
  const otherLaneDragging = useDragStore((s) => s.laneId !== null && s.laneId !== swimline.system_id)

  const {
    setNodeRef,
    setActivatorNodeRef,
    attributes,
    listeners,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: `swimlane:${swimline.system_id}`,
    data: { type: 'swimlane', swimlaneId: swimline.system_id },
  })

  const style = { transform: CSS.Transform.toString(transform), transition }

  // The header takes a dropped feature too, so a collapsed lane — which has no
  // drop strip — can still receive one.
  const { setNodeRef: setHeadRef, isOver: headIsOver } = useDroppable({
    id: `lanehead:${swimline.system_id}`,
    data: { type: 'lanehead', swimlaneId: swimline.system_id, piId },
  })

  const swimlaneFeatures = useMemo(
    () => features.filter(
      (f) => f.location === 'pi' && f.swimlane_id === swimline.system_id && f.pi_id === piId
    ),
    [features, swimline.system_id, piId]
  )
  const featureCount = swimlaneFeatures.length
  // A collapsed lane says how many of its rows are lit: what the board's find has
  // found in it (UX backlog #8), what the filter matches (ADR 0029), or — one
  // count, not two — what passes both, since a row is lit only if it does.
  const findQuery = useBoardFindStore((s) => s.query)
  const filterMatches = useBoardFilterBoard()?.matches ?? null
  const finding = findQuery.trim() !== ''
  const litCount = finding || filterMatches
    ? swimlaneFeatures.filter(
        (f) =>
          (!finding || matchesFeatureQuery(f, findQuery)) &&
          // A feature the board has not counted yet is not dimmed (useRowMatch).
          (filterMatches?.get(f.system_id)?.lit ?? true),
      ).length
    : 0
  const litBadge = laneLitBadge(litCount, featureCount, finding, filterMatches !== null)

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`border-b border-white/50 dark:border-white/5 transition-opacity ${isDragging ? 'opacity-50 z-10 shadow-lg' : ''} ${
        otherLaneDragging ? 'opacity-40' : ''
      }`}
    >
      {/* Swimlane header */}
      <div
        ref={setHeadRef}
        className={`flex items-center gap-2 px-3 py-2 bg-band border-b border-white/60 dark:border-white/10 transition-colors ${
          headIsOver ? 'bg-blue-50/80 dark:bg-blue-900/30 ring-1 ring-inset ring-blue-300' : ''
        }`}
      >
        {canEditBoard && (
          <button
            type="button"
            ref={setActivatorNodeRef}
            {...attributes}
            {...listeners}
            className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 cursor-grab active:cursor-grabbing px-0.5"
            aria-label="Drag to reorder swimlane"
            title="Drag to reorder"
          >
            ⠿
          </button>
        )}
        <button
          type="button"
          onClick={() => toggleCollapsed(piId, swimline.system_id)}
          className="flex items-center justify-center text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 w-4"
          aria-label={collapsed ? 'Expand swimlane' : 'Collapse swimlane'}
          aria-expanded={!collapsed}
        >
          <DisclosureIcon open={!collapsed} />
        </button>
        {renaming ? (
          <div className="flex flex-col min-w-0">
            <input
              autoFocus
              value={newName}
              onChange={(e) => { setNewName(e.target.value); setRenameError(null) }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { handleRenameSubmit() }
                else if (e.key === 'Escape') { setRenaming(false); setRenameError(null) }
              }}
              onBlur={handleRenameSubmit}
              className="text-sm font-semibold border border-blue-300 rounded-sm px-1 py-0.5 bg-white dark:bg-gray-700 dark:text-gray-100 focus:outline-hidden"
            />
            {renameError && (
              <span className="text-xs text-red-500 mt-0.5">{renameError}</span>
            )}
          </div>
        ) : (
          <span
            className="text-sm font-semibold text-gray-800 dark:text-gray-200 truncate"
            style={{ width: 'var(--swimlane-title-width, auto)' }}
            title={swimline.name}
          >
            {swimline.name}
          </span>
        )}
        <span className="text-xs text-gray-400 dark:text-gray-500 bg-canvas shadow-soft-sm rounded-full px-2 py-0.5">
          {featureCount}
        </span>
        {collapsed && litBadge && (
          <span
            className={`shrink-0 text-xs font-medium rounded-full px-2 py-0.5 ${litBadge.className}`}
            title={litBadge.title}
          >
            {litBadge.text}
          </span>
        )}
        <div className="flex-1 max-w-28">
          <CapacityBar used={swimline.effort} available={swimline.available} unit={effortUnit} />
        </div>
        {isEditing && (
          <>
            {!renaming && (
              <button
                type="button"
                onClick={() => { setNewName(swimline.name); setRenameError(null); setRenaming(true) }}
                className="text-xs text-gray-400 hover:text-blue-600"
                title="Rename swimlane"
              >✎</button>
            )}
            <button
              type="button"
              onClick={() => setShowDeleteConfirm(true)}
              className="text-xs text-red-400 hover:text-red-600 ml-1"
              title="Delete swimlane"
            >✕</button>
          </>
        )}
      </div>

      {/* Feature sub-rows + drop zone */}
      {!collapsed && (
        <div className="flex flex-col">
          {swimlaneFeatures.map((feature) => (
            <FeatureSubRow
              key={feature.system_id}
              feature={feature}
              sprints={sprints}
              groups={groups.filter((g) => g.feature_system_id === feature.system_id)}
              projectId={projectId}
              swimlaneId={swimline.system_id}
              currentColumn={currentColumn}
            />
          ))}
          <FeatureDropZone
            swimlaneId={swimline.system_id}
            piId={piId}
            isEmpty={swimlaneFeatures.length === 0}
            sprints={sprints}
            currentColumn={currentColumn}
          />
        </div>
      )}

      <ConfirmDialog
        open={showDeleteConfirm}
        title="Delete Swimlane"
        description={`"${swimline.name}" and all its groups will be deleted. Features will return to the backlog.`}
        confirmLabel="Delete"
        destructive
        onConfirm={() => {
          deleteSwimline.mutate(swimline.system_id)
          setShowDeleteConfirm(false)
        }}
        onCancel={() => setShowDeleteConfirm(false)}
      />
    </div>
  )
}
