import { useId, useState } from 'react'
import { useDraggable } from '@dnd-kit/core'
import { useCanEditBoard } from '@/hooks/useCanEditBoard'
import { usePBIs, useUpdatePBI } from '@/hooks/usePBIs'
import { isOptimisticGroup } from '@/hooks/useBoardDrops'
import { useUpdateGroup } from '@/hooks/useSwimlinesAndGroups'
import { useAuthStore } from '@/stores/authStore'
import { useEffortUnit } from '@/hooks/useProjects'
import { useSettingsStore } from '@/stores/settingsStore'
import { useOwnerLookup } from '@/hooks/useOwnerTeam'
import { DIMMED, useLitStoryIds } from '@/hooks/useBoardFilterMatch'
import { usePressToOpen, type DragListeners } from '@/hooks/usePressToOpen'
import { ownerMark, type OwnerMark } from '@/utils/ownership'
import { OwnerLabel, describedBy } from './OwnerLabel'
import { PBIFormModal } from './PBIFormModal'
import { ProgressIcon, useProgress } from './ProgressIcon'
import { BugBadge, CARD_BASE, CARD_DRAGGING, CARD_SURFACE, CARD_SURFACE_DONE, EffortPill, STORY_LINE, StoryText } from './StoryCard'
import type { Group, PBI, ProjectTeam } from '@/types'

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

/**
 * An item on a sprint cell: one story, or a named group of stories.
 *
 * A lone story is a story card: its strip is the story's effective owner. A
 * named group's strip is its feature's team, and a dot marks each story in it
 * that another team owns.
 */
export function GroupCard({ group, projectId, featureTitle }: Props) {
  const isEditing = useAuthStore((s) => s.isEditing)
  const canEditBoard = useCanEditBoard()
  const updatePBI = useUpdatePBI(projectId)
  const [openPbi, setOpenPbi] = useState<PBI | null>(null)
  const owners = useOwnerLookup(projectId)
  const ownerLabelId = useId()

  const { data: allPbis } = usePBIs(projectId, group.feature_system_id)
  const groupPbis = allPbis?.filter((p) => p.group_id === group.system_id) ?? []
  const loneStory = isLoneStory(group, groupPbis)
  const loneProgress = useProgress(projectId, loneStory ? groupPbis[0] : undefined)
  // The feature's owner; a lone story may have a team of its own. One not loaded
  // yet (placed a moment ago) has none to show, and follows its feature.
  const ownerOfStory = (pbi: PBI | undefined) => owners.ownerOf(pbi, group.feature_system_id)
  const featureTeam = ownerOfStory(undefined)
  const owner = ownerMark(loneStory ? ownerOfStory(groupPbis[0]) : featureTeam)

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
    ? CARD_DRAGGING
    : owner.strip

  // The board's filter. A lone story dims as its story does. A named group dims
  // whole when none of its stories is lit — and then its rows do not dim again;
  // otherwise each unlit row dims on its own. Null: nothing here dims by itself.
  const litStoryIds = useLitStoryIds()
  const loneStoryId = groupPbis[0]?.system_id ?? group.story_system_id
  const cardDimmed = litStoryIds !== null && !isDragging && (
    loneStory
      ? loneStoryId != null && !litStoryIds.has(loneStoryId)
      : allPbis !== undefined && !groupPbis.some((p) => litStoryIds.has(p.system_id))
  )
  const litRows = cardDimmed ? null : litStoryIds

  return (
    <div
      ref={setNodeRef}
      title={owner.label}
      data-filter-dim={cardDimmed || undefined}
      className={`${CARD_BASE} ${loneProgress?.category === 'done' ? CARD_SURFACE_DONE : CARD_SURFACE} ${frame} ${cardDimmed ? DIMMED : ''}`}
    >
      {loneStory ? (
        <StoryRow
          group={group}
          pbi={groupPbis[0]}
          featureTitle={featureTitle}
          owner={owner}
          ownerLabelId={ownerLabelId}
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
          owner={owner}
          ownerLabelId={ownerLabelId}
          featureTeam={featureTeam}
          ownerOfStory={ownerOfStory}
          litStoryIds={litRows}
          projectId={projectId}
          dragProps={{ attributes, listeners: listeners as DragListeners | undefined }}
          onOpen={setOpenPbi}
        />
      )}
      <OwnerLabel id={ownerLabelId} mark={owner} />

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
  /** The card's owner, for the tooltip. */
  readonly owner: OwnerMark
  /** The id of the element that says the card's owner in words. */
  readonly ownerLabelId: string
  readonly projectId: string
  readonly dragProps: DragProps
  readonly onOpen: (pbi: PBI) => void
}

/** The feature's name on a card. Neutral: colour on a card means the owning team, and only on the strip. */
function FeatureChip({ title }: { readonly title: string }) {
  return (
    <span className="text-[10px] font-medium px-1 py-0.5 rounded-sm truncate max-w-20 shrink-0 bg-band text-gray-600 dark:text-gray-300" title={title}>
      {title}
    </span>
  )
}

/** A lone story: one row, the whole card is both the drag source and the "open" target. */
function StoryRow({ group, pbi, featureTitle, owner, ownerLabelId, projectId, dragProps, onOpen, progress }: PartProps & {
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
      aria-describedby={describedBy(dragProps.attributes['aria-describedby'], ownerLabelId)}
      className={`${STORY_LINE} px-2 py-1.5 rounded-xl2 cursor-pointer active:shadow-soft-inset focus:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-400`}
    >
      {progress && <ProgressIcon category={progress.category} state={progress.state} />}
      {featureTitle && showFeatureNameInCard && <FeatureChip title={featureTitle} />}
      {pbi?.item_type === 'bug' && <BugBadge />}
      <StoryText pbi={pbi} fallbackTitle={group.name} muted={progress?.category === 'done'} ownerLabel={owner.label} />
      <EffortPill pbi={pbi} projectId={projectId} />
    </div>
  )
}

/** A named group: header (drag handle, double-click to rename) over clickable story rows. */
function NamedGroup({ group, pbis, featureTitle, ownerLabelId, featureTeam, ownerOfStory, litStoryIds, projectId, dragProps, onOpen }: PartProps & {
  readonly pbis: PBI[]
  /** The feature's team: the card's strip, and what a story's owner is compared with. */
  readonly featureTeam: ProjectTeam | null
  readonly ownerOfStory: (pbi: PBI) => ProjectTeam | null
  /** The stories the board's filter lights; null when no row dims on its own. */
  readonly litStoryIds: ReadonlySet<string> | null
}) {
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
        aria-describedby={describedBy(dragProps.attributes['aria-describedby'], ownerLabelId)}
        className="flex flex-wrap items-center gap-x-2 gap-y-1 px-2 py-1.5 cursor-grab active:cursor-grabbing border-b border-white/60 rounded-t-xl2 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-400"
      >
        {featureTitle && !renaming && showFeatureNameInCard && <FeatureChip title={featureTitle} />}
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
            className="flex-1 text-xs border border-blue-300 rounded-sm px-1 py-0.5 focus:outline-hidden"
          />
        ) : (
          <span
            onDoubleClick={startRename}
            title={isEditing ? 'Double-click to rename' : undefined}
            className="text-xs font-semibold flex-1 min-w-12 line-clamp-2 wrap-break-word text-gray-800 dark:text-gray-200"
          >
            {group.name}
          </span>
        )}
        {totalEffort > 0 && (
          <span className="ml-auto shrink-0 text-xs bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 rounded-full shadow-soft-sm px-1.5 py-0.5 font-medium">
            {totalEffort}{showEffortUnit ? effortUnit : ''}
          </span>
        )}
      </div>

      {pbis.length > 0 && (
        <ul className="px-1 py-1 space-y-0.5">
          {pbis.map((pbi) => {
            const team = ownerOfStory(pbi)
            const foreign = team?.team_id !== featureTeam?.team_id
            return (
              <li key={pbi.system_id}>
                <GroupRow
                  pbi={pbi}
                  projectId={projectId}
                  onOpen={onOpen}
                  otherOwner={foreign ? ownerMark(team) : undefined}
                  dimmed={litStoryIds !== null && !litStoryIds.has(pbi.system_id)}
                />
              </li>
            )
          })}
        </ul>
      )}
    </>
  )
}

interface GroupRowProps {
  readonly pbi: PBI
  readonly projectId: string
  readonly onOpen: (pbi: PBI) => void
  /** The story's owner when it is not the feature's team: drawn as a dot. */
  readonly otherOwner?: OwnerMark
  /** Not lit by the board's filter: it steps back, and still opens. */
  readonly dimmed?: boolean
}

/** A story inside a named group. Rows don't drag (the header does), so a click always opens. */
function GroupRow({ pbi, projectId, onOpen, otherOwner, dimmed = false }: GroupRowProps) {
  const progress = useProgress(projectId, pbi)
  const dotId = useId()
  return (
    <button
      type="button"
      onClick={() => onOpen(pbi)}
      aria-label={`${pbi.title} — open`}
      aria-describedby={otherOwner ? dotId : undefined}
      data-filter-dim={dimmed || undefined}
      className={`w-full ${STORY_LINE} px-1.5 py-1 rounded-lg text-left hover:bg-blue-50 dark:hover:bg-blue-900/20 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-400 ${dimmed ? DIMMED : ''}`}
    >
      {progress && <ProgressIcon category={progress.category} state={progress.state} />}
      {pbi.item_type === 'bug' && <BugBadge />}
      {/* The button's name is its aria-label, so the dot is its description. */}
      {otherOwner && (
        <span
          id={dotId}
          role="img"
          aria-label={otherOwner.label}
          title={otherOwner.label}
          className={`shrink-0 self-center size-2 rounded-full ${otherOwner.dot}`}
        />
      )}
      <StoryText pbi={pbi} fallbackTitle={pbi.title} muted={progress?.category === 'done'} ownerLabel={otherOwner?.label} />
      <EffortPill pbi={pbi} projectId={projectId} />
    </button>
  )
}
