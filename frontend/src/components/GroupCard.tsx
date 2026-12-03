import { useState } from 'react'
import { useDraggable } from '@dnd-kit/core'
import { useCanEditBoard } from '@/hooks/useCanEditBoard'
import { usePBIs, useUpdatePBI } from '@/hooks/usePBIs'
import { isOptimisticGroup } from '@/hooks/useBoardDrops'
import { useUpdateGroup } from '@/hooks/useSwimlinesAndGroups'
import { useAuthStore } from '@/stores/authStore'
import { useEffortUnit } from '@/hooks/useProjects'
import { useSettingsStore } from '@/stores/settingsStore'
import { useFeatures } from '@/hooks/useFeatures'
import { usePressToOpen, type DragListeners } from '@/hooks/usePressToOpen'
import { getFeatureColorIdx, lineageRootId, FEATURE_BORDER_COLORS, FEATURE_CHIP_CLASSES } from '@/utils/featureColors'
import { PBIFormModal } from './PBIFormModal'
import { ProgressIcon, useProgress } from './ProgressIcon'
import type { Group, PBI } from '@/types'

export interface GroupDragData {
  type: 'group'
  groupId: string
  swimlaneId: string
  fromSprintIndex: number | null
  /** What the drag preview shows — never the group's system_id. */
  label: string
  featureId: string
  /** The story's PBI when the card is a lone story, else null (a named group). */
  storyId: string | null
  isImplicit: boolean
  storyCount: number
  /** Every story on the card, for Next PI and Delete: system_id plus its visible label. */
  stories: { id: string; label: string }[]
}

interface Props {
  readonly group: Group
  readonly projectId: string
  readonly featureTitle?: string
}

/**
 * A group that is really one story — placed on its own (implicit), or named after
 * its only PBI — reads as that story. Anything else keeps its group header.
 */
export function isLoneStory(group: Group, pbis: readonly PBI[]): boolean {
  if (group.is_implicit) return true
  return pbis.length === 1 && group.name.trim() === pbis[0].title.trim()
}

const CARD_BASE = 'rounded-xl2 transition-shadow select-none'
/** A done lone story sinks into the board: flatter, on the band colour. */
const CARD_SURFACE = 'bg-canvas shadow-soft'
const CARD_SURFACE_DONE = 'bg-band shadow-soft-sm'

/** An item on a sprint cell: one story, or a named group of stories. */
export function GroupCard({ group, projectId, featureTitle }: Props) {
  const isEditing = useAuthStore((s) => s.isEditing)
  const canEditBoard = useCanEditBoard()
  const updatePBI = useUpdatePBI(projectId)
  const [openPbi, setOpenPbi] = useState<PBI | null>(null)
  const { data: allFeatures = [] } = useFeatures(projectId)
  const featureById = new Map(allFeatures.map((f) => [f.system_id, f]))
  const colorIdx = getFeatureColorIdx(lineageRootId(group.feature_system_id, featureById))

  const { data: allPbis } = usePBIs(projectId, group.feature_system_id)
  const groupPbis = allPbis?.filter((p) => p.group_id === group.system_id) ?? []
  const loneStory = isLoneStory(group, groupPbis)
  const loneProgress = useProgress(projectId, loneStory ? groupPbis[0] : undefined)

  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `group:${group.system_id}`,
    // A story placed a moment ago has no server id yet; it can move once it has one.
    // Readers and closed PIs see the card but cannot move it.
    disabled: isOptimisticGroup(group.system_id) || !canEditBoard,
    data: {
      type: 'group',
      groupId: group.system_id,
      swimlaneId: group.swimline_id,
      fromSprintIndex: group.sprint_index,
      label: loneStory ? (groupPbis[0]?.title ?? group.name) : group.name,
      featureId: group.feature_system_id,
      storyId: loneStory ? (groupPbis[0]?.system_id ?? group.story_system_id) : null,
      isImplicit: group.is_implicit,
      storyCount: groupPbis.length,
      stories: groupPbis.map((p) => ({ id: p.system_id, label: p.id == null ? p.title : `[${p.id}] ${p.title}` })),
    } satisfies GroupDragData,
  })

  const frame = isDragging
    ? 'opacity-40 border border-dashed border-blue-400'
    : `border-l-4 ${FEATURE_BORDER_COLORS[colorIdx]}`

  return (
    <div ref={setNodeRef} className={`${CARD_BASE} ${loneProgress?.category === 'done' ? CARD_SURFACE_DONE : CARD_SURFACE} ${frame}`}>
      {loneStory ? (
        <StoryRow
          group={group}
          pbi={groupPbis[0]}
          featureTitle={featureTitle}
          chipClasses={FEATURE_CHIP_CLASSES[colorIdx]}
          projectId={projectId}
          dragProps={{ attributes, listeners: listeners as DragListeners | undefined }}
          onOpen={setOpenPbi}
          progress={loneProgress}
        />
      ) : (
        <NamedGroup
          group={group}
          pbis={groupPbis}
          featureTitle={featureTitle}
          chipClasses={FEATURE_CHIP_CLASSES[colorIdx]}
          projectId={projectId}
          dragProps={{ attributes, listeners: listeners as DragListeners | undefined }}
          onOpen={setOpenPbi}
        />
      )}

      <PBIFormModal
        projectId={projectId}
        open={!!openPbi}
        pbi={openPbi ?? undefined}
        readOnly={!isEditing}
        onClose={() => setOpenPbi(null)}
        onSubmit={(values) => updatePBI.mutateAsync({ pbiId: openPbi!.system_id, body: values })}
      />
    </div>
  )
}

interface DragProps {
  readonly attributes: ReturnType<typeof useDraggable>['attributes']
  readonly listeners: DragListeners | undefined
}

interface PartProps {
  readonly group: Group
  readonly featureTitle?: string
  readonly chipClasses: string
  readonly projectId: string
  readonly dragProps: DragProps
  readonly onOpen: (pbi: PBI) => void
}

/** The visible text of a story: optional ID, then the title. */
function StoryText({ pbi, fallbackTitle, muted = false }: { readonly pbi: PBI | undefined; readonly fallbackTitle: string; readonly muted?: boolean }) {
  const showIds = useSettingsStore((s) => s.showIds)
  const title = pbi?.title ?? fallbackTitle
  const tone = muted ? 'text-gray-500 dark:text-gray-400' : 'text-gray-700 dark:text-gray-200'
  return (
    <span className={`line-clamp-2 break-words text-xs ${tone} flex-1 min-w-0`} title={title}>
      {showIds && pbi?.id != null && <span className="font-mono text-gray-500 dark:text-gray-400">[{pbi.id}] </span>}
      {title}
    </span>
  )
}

function EffortPill({ pbi, projectId }: { readonly pbi: PBI | undefined; readonly projectId: string }) {
  const effortUnit = useEffortUnit(projectId)
  const showEffortUnit = useSettingsStore((s) => s.showEffortUnit)
  if (pbi?.effort == null) return null
  return (
    <span className="shrink-0 text-xs font-mono bg-band text-gray-500 dark:text-gray-400 px-1.5 py-0.5 rounded-full whitespace-nowrap">
      {pbi.effort}{showEffortUnit ? effortUnit : ''}
    </span>
  )
}

function BugBadge() {
  return (
    <span className="shrink-0 text-xs font-medium bg-red-50 dark:bg-red-900/30 text-red-600 dark:text-red-400 border border-red-200 dark:border-red-800 px-1.5 rounded">
      Bug
    </span>
  )
}

function FeatureChip({ title, chipClasses }: { readonly title: string; readonly chipClasses: string }) {
  return (
    <span className={`text-[10px] font-medium px-1 py-0.5 rounded truncate max-w-[5rem] flex-shrink-0 ${chipClasses}`} title={title}>
      {title}
    </span>
  )
}

/** A lone story: one row, the whole card is both the drag source and the "open" target. */
function StoryRow({ group, pbi, featureTitle, chipClasses, projectId, dragProps, onOpen, progress }: PartProps & {
  readonly pbi: PBI | undefined
  readonly progress: ReturnType<typeof useProgress>
}) {
  const showFeatureNameInCard = useSettingsStore((s) => s.showFeatureNameInCard)
  const press = usePressToOpen(() => { if (pbi) onOpen(pbi) }, dragProps.listeners)

  return (
    <div
      {...dragProps.attributes}
      {...dragProps.listeners}
      onPointerDown={press.onPointerDown}
      onKeyDown={press.onKeyDown}
      onClick={press.onClick}
      aria-label={pbi ? `${pbi.title} — open` : group.name}
      className="flex items-start gap-1.5 px-2 py-1.5 rounded-xl2 cursor-pointer active:shadow-soft-inset focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
    >
      {progress && <ProgressIcon category={progress.category} state={progress.state} />}
      {featureTitle && showFeatureNameInCard && <FeatureChip title={featureTitle} chipClasses={chipClasses} />}
      {pbi?.item_type === 'bug' && <BugBadge />}
      <StoryText pbi={pbi} fallbackTitle={group.name} muted={progress?.category === 'done'} />
      <EffortPill pbi={pbi} projectId={projectId} />
    </div>
  )
}

/** A named group: header (drag handle, double-click to rename) over clickable story rows. */
function NamedGroup({ group, pbis, featureTitle, chipClasses, projectId, dragProps, onOpen }: PartProps & { readonly pbis: PBI[] }) {
  const isEditing = useAuthStore((s) => s.isEditing)
  const effortUnit = useEffortUnit(projectId)
  const showEffortUnit = useSettingsStore((s) => s.showEffortUnit)
  const showFeatureNameInCard = useSettingsStore((s) => s.showFeatureNameInCard)
  const updateGroup = useUpdateGroup(group.swimline_id)
  const [renaming, setRenaming] = useState(false)
  const [newName, setNewName] = useState('')
  const totalEffort = pbis.reduce((sum, p) => sum + (p.effort ?? 0), 0)

  function startRename() {
    if (!isEditing) return
    setNewName(group.name)
    setRenaming(true)
  }

  function submitRename() {
    const trimmed = newName.trim()
    setRenaming(false)
    if (!trimmed || trimmed === group.name) return
    updateGroup.mutate({ groupId: group.system_id, body: { name: trimmed } })
  }

  function onHeaderKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'F2') {
      e.preventDefault()
      startRename()
      return
    }
    dragProps.listeners?.onKeyDown?.(e)
  }

  return (
    <>
      <div
        {...dragProps.attributes}
        {...dragProps.listeners}
        onKeyDown={onHeaderKeyDown}
        aria-label={`Group ${group.name}`}
        className="flex items-center gap-2 px-2 py-1.5 cursor-grab active:cursor-grabbing border-b border-white/60 rounded-t-xl2 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
      >
        {featureTitle && !renaming && showFeatureNameInCard && <FeatureChip title={featureTitle} chipClasses={chipClasses} />}
        {renaming ? (
          <input
            autoFocus
            aria-label="Group name"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation()
              if (e.key === 'Enter') submitRename()
              else if (e.key === 'Escape') setRenaming(false)
            }}
            onBlur={submitRename}
            onPointerDown={(e) => e.stopPropagation()}
            className="flex-1 text-xs border border-blue-300 rounded px-1 py-0.5 focus:outline-none"
          />
        ) : (
          <span
            onDoubleClick={startRename}
            title={isEditing ? 'Double-click to rename' : undefined}
            className="text-xs font-semibold flex-1 min-w-0 line-clamp-2 break-words text-gray-800 dark:text-gray-200"
          >
            {group.name}
          </span>
        )}
        {totalEffort > 0 && (
          <span className="flex-shrink-0 text-xs bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 rounded-full shadow-soft-sm px-1.5 py-0.5 font-medium">
            {totalEffort}{showEffortUnit ? effortUnit : ''}
          </span>
        )}
      </div>

      {pbis.length > 0 && (
        <ul className="px-1 py-1 space-y-0.5">
          {pbis.map((pbi) => (
            <li key={pbi.system_id}>
              <GroupRow pbi={pbi} projectId={projectId} onOpen={onOpen} />
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

/** A story inside a named group. Rows don't drag (the header does), so a click always opens. */
function GroupRow({ pbi, projectId, onOpen }: { readonly pbi: PBI; readonly projectId: string; readonly onOpen: (pbi: PBI) => void }) {
  const progress = useProgress(projectId, pbi)
  return (
    <button
      type="button"
      onClick={() => onOpen(pbi)}
      aria-label={`${pbi.title} — open`}
      className="w-full flex items-start gap-1.5 px-1.5 py-1 rounded-lg text-left hover:bg-blue-50 dark:hover:bg-blue-900/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
    >
      {progress && <ProgressIcon category={progress.category} state={progress.state} />}
      {pbi.item_type === 'bug' && <BugBadge />}
      <StoryText pbi={pbi} fallbackTitle={pbi.title} muted={progress?.category === 'done'} />
      <EffortPill pbi={pbi} projectId={projectId} />
    </button>
  )
}
