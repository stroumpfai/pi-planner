import { useEffect, useState } from 'react'
import { useIncrementTerm } from '@/hooks/useIncrementTerm'
import * as Dialog from '@radix-ui/react-dialog'
import { usePIs } from '@/hooks/usePIs'
import { useSwimlinesForPI } from '@/hooks/useSwimlinesAndGroups'
import { useFeatures, useSplitFeature } from '@/hooks/useFeatures'
import type { Feature, PI } from '@/types'

interface Props {
  readonly open: boolean
  readonly projectId: string
  readonly featureId: string
  readonly currentPiId: string | null
  /** The swimlane the stories leave; a swimline of the same name is preselected in the target PI. */
  readonly currentSwimlaneId?: string | null
  readonly pbiIds: string[]
  readonly onClose: () => void
}

type PIDates = Pick<PI, 'system_id' | 'state' | 'start_date'>

/**
 * The PIs stories can move to, soonest first, and the one to preselect.
 *
 * Closed PIs take no new work, and moving work back into a PI that starts
 * before this one is never the intent, so both are left out. Without a start
 * date on the current PI nothing can be called "earlier", so only closed ones go.
 */
export function moveTargets<T extends PIDates>(
  pis: readonly T[],
  currentPiId: string | null,
  /** PIs holding an earlier part of the feature: work never goes back there (LINEAGE_ORDER). */
  earlierPiIds: ReadonlySet<string> = new Set(),
): { candidates: T[]; defaultPiId: string } {
  const current = pis.find((p) => p.system_id === currentPiId)
  const from = current?.start_date ?? null
  const candidates = pis
    .filter((p) => p.system_id !== currentPiId && p.state !== 'closed' && !earlierPiIds.has(p.system_id))
    .filter((p) => !from || !p.start_date || p.start_date >= from)
    .slice()
    .sort((a, b) => {
      if (a.start_date && b.start_date) return a.start_date.localeCompare(b.start_date)
      if (a.start_date) return -1
      if (b.start_date) return 1
      return 0
    })
  return { candidates, defaultPiId: candidates[0]?.system_id ?? '' }
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** The parts *featureId* continues, nearest first: its origin, the origin's origin… */
export function earlierParts(featureId: string | null, features: readonly Feature[]): Feature[] {
  const byId = new Map(features.map((f) => [f.system_id, f]))
  const found: Feature[] = []
  const seen = new Set(featureId ? [featureId] : [])
  let parentId = featureId ? byId.get(featureId)?.continued_from_feature_id ?? null : null
  while (parentId && !seen.has(parentId)) {
    const parent = byId.get(parentId)
    if (!parent) break
    seen.add(parentId)
    found.push(parent)
    parentId = parent.continued_from_feature_id ?? null
  }
  return found
}

/** The swimline select's value for "+ New swimline…". */
export const NEW_SWIMLINE = '__new__'

/**
 * The target PI and swimline for moving stories, as the move dialogs pick them:
 * the soonest later PI, then its swimline named like the one the stories leave —
 * or, when it has none (a later PI is often still empty), a new swimline of that
 * name, made in the same request as the move.
 */
export function useMoveTarget(
  open: boolean,
  projectId: string,
  currentPiId: string | null,
  currentSwimlaneId: string | null | undefined,
  /** The feature the work leaves; its earlier parts' PIs are not offered. */
  featureId: string | null,
) {
  const [targetPiId, setTargetPiId] = useState('')
  const [targetSwimlineId, setTargetSwimlineId] = useState('')
  const [newSwimlineName, setNewSwimlineName] = useState('')

  const { data: pis = [] } = usePIs(projectId)
  const term = useIncrementTerm(projectId)
  const { data: swimlines = [], isSuccess: swimlinesLoaded } = useSwimlinesForPI(targetPiId)
  const { data: currentSwimlines = [] } = useSwimlinesForPI(currentPiId ?? '')

  const { data: features = [] } = useFeatures(projectId)
  const earlier = earlierParts(featureId, features)
  const earlierPiIds = new Set(earlier.flatMap((f) => (f.location === 'pi' && f.pi_id ? [f.pi_id] : [])))
  const { candidates: candidatePIs, defaultPiId } = moveTargets(pis, currentPiId, earlierPiIds)
  // A continuation's stories go back by cancelling it, which the dialog says.
  const origin = earlier[0]
  const originPiName = origin?.location === 'pi' ? pis.find((p) => p.system_id === origin.pi_id)?.name ?? null : null
  const sourceName = currentSwimlines.find((sl) => sl.system_id === currentSwimlaneId)?.name ?? null
  const swimlineIds = swimlines.map((sl) => sl.system_id).join(',')

  useEffect(() => {
    if (open) setTargetPiId(defaultPiId)
    // Reseed only when the modal opens; defaultPiId changing under an open modal must not undo a choice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  // A new target PI (or its swimlines arriving) picks the swimline named like the one
  // the stories leave, or proposes a new one of that name when the PI has none.
  useEffect(() => {
    if (!targetPiId || !swimlinesLoaded) {
      setTargetSwimlineId('')
      return
    }
    const match = sourceName ? swimlines.find((sl) => sameName(sl.name, sourceName)) : undefined
    if (match) {
      setTargetSwimlineId(match.system_id)
      setNewSwimlineName('')
    } else if (sourceName) {
      setTargetSwimlineId(NEW_SWIMLINE)
      setNewSwimlineName(sourceName)
    } else {
      setTargetSwimlineId('')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetPiId, swimlineIds, swimlinesLoaded, sourceName])

  const creating = targetSwimlineId === NEW_SWIMLINE
  const trimmed = newSwimlineName.trim()
  const twin = creating ? swimlines.find((sl) => sameName(sl.name, trimmed)) : undefined
  const newNameError = !creating
    ? null
    : !trimmed
      ? 'Name the new swimline.'
      : twin
        ? `"${twin.name}" already exists; pick it above.`
        : null
  const ready = !!targetPiId && !!targetSwimlineId && newNameError === null

  /** The request's swimline half: an existing lane, or the name of one to make. */
  const swimlineBody = (): { target_swimline_id: string } | { new_swimline_name: string } =>
    creating ? { new_swimline_name: trimmed } : { target_swimline_id: targetSwimlineId }

  return {
    candidatePIs, swimlines, targetPiId, setTargetPiId, targetSwimlineId, setTargetSwimlineId,
    newSwimlineName, setNewSwimlineName, newNameError, ready, swimlineBody, term, originPiName,
  }
}

export const moveInputClass = 'w-full border border-gray-300 dark:border-gray-600 rounded-sm px-3 py-2 text-sm focus:outline-hidden focus:ring-2 focus:ring-blue-500 bg-white dark:bg-gray-800 dark:text-gray-100'

/**
 * The Target PI and Target Swimline selects, and the new swimline's name when
 * "+ New swimline…" is chosen; `idPrefix` keeps two dialogs' ids apart.
 */
export function MoveTargetFields({ target, idPrefix }: { readonly target: ReturnType<typeof useMoveTarget>; readonly idPrefix: string }) {
  const creating = target.targetSwimlineId === NEW_SWIMLINE
  return (
    <>
      <div>
        <label htmlFor={`${idPrefix}-target-pi`} className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
          Target {target.term.One} <span className="text-red-500">*</span>
        </label>
        <select
          id={`${idPrefix}-target-pi`}
          value={target.targetPiId}
          onChange={(e) => target.setTargetPiId(e.target.value)}
          required
          autoFocus
          className={moveInputClass}
        >
          <option value="" disabled>Select {target.term.aOne}…</option>
          {target.candidatePIs.map((pi) => (
            <option key={pi.system_id} value={pi.system_id}>{pi.name}</option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor={`${idPrefix}-target-swimline`} className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
          Target Swimline <span className="text-red-500">*</span>
        </label>
        <select
          id={`${idPrefix}-target-swimline`}
          value={target.targetSwimlineId}
          onChange={(e) => target.setTargetSwimlineId(e.target.value)}
          required
          disabled={!target.targetPiId}
          className={moveInputClass}
        >
          <option value="" disabled>Select a swimline…</option>
          {target.swimlines.map((sl) => (
            <option key={sl.system_id} value={sl.system_id}>{sl.name}</option>
          ))}
          <option value={NEW_SWIMLINE}>+ New swimline…</option>
        </select>
      </div>

      {target.originPiName && (
        <p className="col-span-2 text-xs text-gray-500 dark:text-gray-400">
          To bring these stories back to {target.originPiName}, cancel the continuation instead.
        </p>
      )}

      {creating && (
        // Spans both columns where the fields sit in a two-column grid.
        <div className="col-span-2">
          <label htmlFor={`${idPrefix}-new-swimline`} className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
            New swimline name <span className="text-red-500">*</span>
          </label>
          <input
            id={`${idPrefix}-new-swimline`}
            value={target.newSwimlineName}
            onChange={(e) => target.setNewSwimlineName(e.target.value)}
            maxLength={100}
            required
            aria-invalid={target.newNameError !== null}
            aria-describedby={`${idPrefix}-new-swimline-hint`}
            className={moveInputClass}
          />
          <p
            id={`${idPrefix}-new-swimline-hint`}
            className={`mt-1 text-xs ${target.newNameError ? 'text-red-600 dark:text-red-400' : 'text-gray-500 dark:text-gray-400'}`}
          >
            {target.newNameError ?? `Added to the target ${target.term.one} with the move.`}
          </p>
        </div>
      )}
    </>
  )
}

/** A server error's message, or *fallback*. */
export function errorMessage(err: unknown, fallback: string): string {
  const msg = (err as { response?: { data?: { detail?: { message?: string } } } })?.response?.data?.detail?.message
  return msg ?? fallback
}

export function SplitFeatureModal({ open, projectId, featureId, currentPiId, currentSwimlaneId, pbiIds, onClose }: Props) {
  const [error, setError] = useState<string | null>(null)
  const split = useSplitFeature(projectId)
  const target = useMoveTarget(open, projectId, currentPiId, currentSwimlaneId, featureId)

  useEffect(() => {
    if (open) setError(null)
  }, [open])

  function handleClose() {
    onClose()
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    try {
      await split.mutateAsync({
        featureId,
        body: { target_pi_id: target.targetPiId, ...target.swimlineBody(), pbi_ids: pbiIds },
      })
      handleClose()
    } catch (err: unknown) {
      setError(errorMessage(err, 'Failed to move PBIs'))
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) handleClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/30 z-40" />
        <Dialog.Content className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 bg-white dark:bg-gray-900 rounded-lg shadow-xl p-6 w-80">
          <Dialog.Title className="text-base font-semibold text-gray-900 dark:text-gray-100 mb-1">
            Move to {target.term.One}
          </Dialog.Title>
          <Dialog.Description className="text-xs text-gray-500 dark:text-gray-400 mb-4">
            {pbiIds.length} PBI{pbiIds.length === 1 ? '' : 's'} will move to the target {target.term.one}, unsprinted.
          </Dialog.Description>

          <form onSubmit={handleSubmit} className="space-y-4">
            <MoveTargetFields target={target} idPrefix="split" />

            {error && (
              <p className="text-xs text-red-600 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 rounded-sm px-3 py-2">{error}</p>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={handleClose} className="px-3 py-1.5 text-sm text-gray-600 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200">
                Cancel
              </button>
              <button
                type="submit"
                disabled={!target.ready || split.isPending}
                className="px-4 py-1.5 text-sm bg-blue-600 text-white rounded-sm hover:bg-blue-700 disabled:opacity-50"
              >
                {split.isPending ? 'Moving…' : `Move ${pbiIds.length} PBI${pbiIds.length === 1 ? '' : 's'}`}
              </button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
