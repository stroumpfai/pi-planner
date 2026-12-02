import { useQueryClient, type QueryClient, type QueryKey } from '@tanstack/react-query'
import { useMutation } from '@/hooks/useMutation'
import { failureMessage, isAnnounced } from '@/services/api'
import { featuresApi } from '@/services/features'
import { groupsApi } from '@/services/groups'
import { pbisApi } from '@/services/pbis'
import { swimlinesApi } from '@/services/swimlines'
import { toast } from '@/stores/toastStore'
import type { Feature, Group, PBI, Swimline } from '@/types'

/**
 * The drops on a PI board (story → sprint, group → sprint, feature → swimlane or
 * backlog, swimlane reorder), each applied to the cache before the request goes out.
 *
 * Without this a dropped card snapped back to where it came from and jumped to its
 * target only once the refetch landed, and a refused drop left it where it started
 * with no word why. Now the card lands at once; a refusal puts it back and says so.
 * Every drop still refetches when it settles, so the server's answer — effort
 * rollups, a story's real group, anything another rule changed — has the last word.
 */

/** A group the server has not created yet: the stand-in for a story placed a moment ago. */
const OPTIMISTIC_PREFIX = 'optimistic:'
export const isOptimisticGroup = (groupId: string): boolean => groupId.startsWith(OPTIMISTIC_PREFIX)

type Snapshot = Array<[QueryKey, unknown]>

/** Stop refetches that would overwrite the patch, and keep what is there to roll back to. */
async function takeSnapshot(qc: QueryClient, keys: readonly QueryKey[]): Promise<Snapshot> {
  await Promise.all(keys.map((queryKey) => qc.cancelQueries({ queryKey })))
  return keys.flatMap((queryKey) => qc.getQueriesData({ queryKey }))
}

function restore(qc: QueryClient, snapshot: Snapshot | undefined): void {
  for (const [key, data] of snapshot ?? []) qc.setQueryData(key, data)
}

function settle(qc: QueryClient, projectId: string): void {
  // The same set a PBI or group change invalidates elsewhere: placement moves the
  // effort rollups in sprint headers, swimlane bars and the PI total.
  void qc.invalidateQueries({ queryKey: ['groups'] })
  void qc.invalidateQueries({ queryKey: ['pbis', projectId] })
  void qc.invalidateQueries({ queryKey: ['features', projectId] })
  void qc.invalidateQueries({ queryKey: ['sprints'] })
  void qc.invalidateQueries({ queryKey: ['swimlines'] })
  void qc.invalidateQueries({ queryKey: ['pis'] })
}

function onDropError(qc: QueryClient, snapshot: Snapshot | undefined, err: unknown, fallback: string): void {
  restore(qc, snapshot)
  if (!isAnnounced(err)) toast.error(failureMessage(err, fallback))
}

const groupsKey = (swimlaneId: string): QueryKey => ['groups', swimlaneId]
const pbisKey = (projectId: string): QueryKey => ['pbis', projectId]
const featuresKey = (projectId: string): QueryKey => ['features', projectId]

// --- Story → sprint ---------------------------------------------------------

export interface PlaceStoryVars {
  pbiId: string
  swimlaneId: string
  featureId: string
  sprintIndex: number
}

/** Find a story in whichever PBI list of the project holds it. */
function findPbi(qc: QueryClient, projectId: string, pbiId: string): PBI | undefined {
  for (const [, list] of qc.getQueriesData<PBI[]>({ queryKey: pbisKey(projectId) })) {
    const found = list?.find((p) => p.system_id === pbiId)
    if (found) return found
  }
  return undefined
}

function setPbiGroup(qc: QueryClient, projectId: string, pbiId: string, groupId: string): void {
  qc.setQueriesData<PBI[]>({ queryKey: pbisKey(projectId) }, (list) =>
    list?.map((p) => (p.system_id === pbiId ? { ...p, group_id: groupId } : p)),
  )
}

export function usePlaceStory(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    meta: { silentError: true }, // onDropError reports it, beside the rollback
    mutationFn: ({ pbiId, sprintIndex }: PlaceStoryVars) => pbisApi.place(pbiId, { sprint_index: sprintIndex }),
    onMutate: async ({ pbiId, swimlaneId, featureId, sprintIndex }: PlaceStoryVars) => {
      const snapshot = await takeSnapshot(qc, [groupsKey(swimlaneId), pbisKey(projectId)])
      const pbi = findPbi(qc, projectId, pbiId)
      const now = new Date().toISOString()
      // The server makes an implicit group named after the story (GroupCard reads a
      // lone story by that name), so the stand-in is one too.
      const standIn: Group = {
        system_id: `${OPTIMISTIC_PREFIX}${pbiId}`,
        swimline_id: swimlaneId,
        feature_system_id: featureId,
        name: pbi?.title ?? '',
        sprint_index: sprintIndex,
        order_index: null,
        is_implicit: true,
        story_system_id: pbiId,
        created_at: now,
        modified_at: now,
      }
      qc.setQueryData<Group[]>(groupsKey(swimlaneId), (groups) => [...(groups ?? []), standIn])
      setPbiGroup(qc, projectId, pbiId, standIn.system_id)
      return { snapshot }
    },
    onSuccess: ({ group, story }, { pbiId, swimlaneId }) => {
      // Swap the stand-in for the real group now, so the card can be dragged again
      // before the refetch lands — a drag of the stand-in would PATCH an id the
      // server never issued.
      qc.setQueryData<Group[]>(groupsKey(swimlaneId), (groups) =>
        groups?.map((g) => (g.system_id === `${OPTIMISTIC_PREFIX}${pbiId}` ? group : g)),
      )
      qc.setQueriesData<PBI[]>({ queryKey: pbisKey(projectId) }, (list) =>
        list?.map((p) => (p.system_id === pbiId ? story : p)),
      )
    },
    onError: (err, _vars, context) => onDropError(qc, context?.snapshot, err, 'Could not place the story in that sprint'),
    onSettled: () => settle(qc, projectId),
  })
}

// --- Group → sprint ---------------------------------------------------------

export interface MoveGroupVars {
  groupId: string
  swimlaneId: string
  sprintIndex: number | null
}

export function useMoveGroup(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    meta: { silentError: true }, // onDropError reports it, beside the rollback
    mutationFn: ({ groupId, sprintIndex }: MoveGroupVars) => groupsApi.update(groupId, { sprint_index: sprintIndex }),
    onMutate: async ({ groupId, swimlaneId, sprintIndex }: MoveGroupVars) => {
      const snapshot = await takeSnapshot(qc, [groupsKey(swimlaneId)])
      qc.setQueryData<Group[]>(groupsKey(swimlaneId), (groups) =>
        groups?.map((g) => (g.system_id === groupId ? { ...g, sprint_index: sprintIndex } : g)),
      )
      return { snapshot }
    },
    onError: (err, _vars, context) => onDropError(qc, context?.snapshot, err, 'Could not move the card to that sprint'),
    onSettled: () => settle(qc, projectId),
  })
}

// --- Feature → swimlane / backlog -------------------------------------------

export type MoveFeatureVars =
  | { featureId: string; to: 'swimlane'; swimlaneId: string; piId: string }
  | { featureId: string; to: 'backlog' }

export function useMoveFeature(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    meta: { silentError: true }, // onDropError reports it, beside the rollback
    mutationFn: (vars: MoveFeatureVars) =>
      featuresApi.update(
        vars.featureId,
        vars.to === 'swimlane' ? { swimlane_id: vars.swimlaneId } : { location: 'backlog' },
      ),
    onMutate: async (vars: MoveFeatureVars) => {
      const snapshot = await takeSnapshot(qc, [featuresKey(projectId), ['groups'], pbisKey(projectId)])
      const moved = (f: Feature): Feature =>
        vars.to === 'swimlane'
          ? { ...f, location: 'pi', swimlane_id: vars.swimlaneId, pi_id: vars.piId }
          : { ...f, location: 'backlog', swimlane_id: null, pi_id: null }
      qc.setQueriesData<Feature[]>({ queryKey: featuresKey(projectId) }, (list) =>
        list?.map((f) => (f.system_id === vars.featureId ? moved(f) : f)),
      )

      // The server carries a feature's groups to its new swimlane, sprints and all;
      // to the backlog, it deletes them and frees their stories. Mirror both, or the
      // cards would vanish and reappear (swimlane) or linger (backlog).
      const carried: Group[] = []
      for (const [key, groups] of qc.getQueriesData<Group[]>({ queryKey: ['groups'] })) {
        if (!groups?.some((g) => g.feature_system_id === vars.featureId)) continue
        carried.push(...groups.filter((g) => g.feature_system_id === vars.featureId))
        qc.setQueryData<Group[]>(key, groups.filter((g) => g.feature_system_id !== vars.featureId))
      }
      if (vars.to === 'swimlane') {
        const rehomed = carried.map((g) => ({ ...g, swimline_id: vars.swimlaneId }))
        qc.setQueryData<Group[]>(groupsKey(vars.swimlaneId), (groups) => [...(groups ?? []), ...rehomed])
      } else {
        const freed = new Set(carried.map((g) => g.system_id))
        qc.setQueriesData<PBI[]>({ queryKey: pbisKey(projectId) }, (list) =>
          list?.map((p) => (p.group_id && freed.has(p.group_id) ? { ...p, group_id: null } : p)),
        )
      }
      return { snapshot }
    },
    onError: (err, vars, context) =>
      onDropError(
        qc,
        context?.snapshot,
        err,
        vars.to === 'swimlane' ? 'Could not move the feature to that swimlane' : 'Could not return the feature to the backlog',
      ),
    onSettled: () => settle(qc, projectId),
  })
}

// --- Swimlane reorder -------------------------------------------------------

export interface ReorderSwimlanesVars {
  swimlineId: string
  order: string[]
}

export function useReorderSwimlanes(projectId: string, piId: string) {
  const qc = useQueryClient()
  const key: QueryKey = ['swimlines', piId]
  return useMutation({
    meta: { silentError: true }, // onDropError reports it, beside the rollback
    mutationFn: ({ swimlineId, order }: ReorderSwimlanesVars) => swimlinesApi.reorder(swimlineId, order),
    onMutate: async ({ order }: ReorderSwimlanesVars) => {
      const snapshot = await takeSnapshot(qc, [key])
      const rank = new Map(order.map((id, i) => [id, i]))
      qc.setQueryData<Swimline[]>(key, (lanes) =>
        lanes && [...lanes].sort((a, b) => (rank.get(a.system_id) ?? 0) - (rank.get(b.system_id) ?? 0)),
      )
      return { snapshot }
    },
    onError: (err, _vars, context) => onDropError(qc, context?.snapshot, err, 'Could not reorder the swimlanes'),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: key })
      void qc.invalidateQueries({ queryKey: ['pis', projectId] })
    },
  })
}

// --- Card → feature zone / deleted (from the action tray) ---------------------

/**
 * Takes a card off its swimlane's sprints at once. Its stories either stay in
 * the project, free of any group (`'free'`), or are deleted with the card
 * (`'delete'`). The rest is the same snapshot, patch and roll-back as a drop.
 */
async function takeCardOff(
  qc: QueryClient,
  projectId: string,
  groupId: string,
  swimlaneId: string,
  stories: 'free' | 'delete',
): Promise<{ snapshot: Snapshot }> {
  const snapshot = await takeSnapshot(qc, [groupsKey(swimlaneId), pbisKey(projectId)])
  qc.setQueryData<Group[]>(groupsKey(swimlaneId), (groups) => groups?.filter((g) => g.system_id !== groupId))
  qc.setQueriesData<PBI[]>({ queryKey: pbisKey(projectId) }, (list) =>
    stories === 'delete'
      ? list?.filter((p) => p.group_id !== groupId)
      : list?.map((p) => (p.group_id === groupId ? { ...p, group_id: null } : p)),
  )
  return { snapshot }
}

export interface ReturnCardVars {
  groupId: string
  swimlaneId: string
  /** A lone story in an implicit group goes back through its PBI; anything else is ungrouped. */
  unplacePbiId: string | null
}

/** A card sent back to its feature zone: the group goes, its stories stay. */
export function useReturnCard(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    meta: { silentError: true }, // onDropError reports it, beside the rollback
    mutationFn: ({ groupId, unplacePbiId }: ReturnCardVars) =>
      unplacePbiId ? pbisApi.unplace(unplacePbiId) : groupsApi.delete(groupId),
    onMutate: ({ groupId, swimlaneId }: ReturnCardVars) => takeCardOff(qc, projectId, groupId, swimlaneId, 'free'),
    onError: (err, _vars, context) =>
      onDropError(qc, context?.snapshot, err, 'Could not return the story to the feature zone'),
    onSettled: () => settle(qc, projectId),
  })
}

export interface DeleteCardVars {
  groupId: string
  swimlaneId: string
}

/** A card deleted from the action tray, stories and all. */
export function useDeleteCard(projectId: string) {
  const qc = useQueryClient()
  return useMutation({
    meta: { silentError: true }, // onDropError reports it, beside the rollback
    mutationFn: ({ groupId }: DeleteCardVars) => groupsApi.deleteWithStories(groupId),
    onMutate: ({ groupId, swimlaneId }: DeleteCardVars) => takeCardOff(qc, projectId, groupId, swimlaneId, 'delete'),
    onError: (err, _vars, context) => onDropError(qc, context?.snapshot, err, 'Could not delete the card'),
    onSettled: () => settle(qc, projectId),
  })
}
