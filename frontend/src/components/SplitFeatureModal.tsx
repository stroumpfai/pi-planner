import { useEffect, useState } from 'react'
import { useIncrementTerm } from '@/hooks/useIncrementTerm'
import * as Dialog from '@radix-ui/react-dialog'
import { usePIs } from '@/hooks/usePIs'
import { useSwimlinesForPI } from '@/hooks/useSwimlinesAndGroups'
import { useSplitFeature } from '@/hooks/useFeatures'
import type { PI } from '@/types'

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
export function moveTargets<T extends PIDates>(pis: readonly T[], currentPiId: string | null): { candidates: T[]; defaultPiId: string } {
  const current = pis.find((p) => p.system_id === currentPiId)
  const from = current?.start_date ?? null
  const candidates = pis
    .filter((p) => p.system_id !== currentPiId && p.state !== 'closed')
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

/**
 * The target PI and swimline for moving stories, as the move dialogs pick them:
 * the soonest later PI, then its swimline named like the one the stories leave.
 */
export function useMoveTarget(open: boolean, projectId: string, currentPiId: string | null, currentSwimlaneId?: string | null) {
  const [targetPiId, setTargetPiId] = useState('')
  const [targetSwimlineId, setTargetSwimlineId] = useState('')

  const { data: pis = [] } = usePIs(projectId)
  const term = useIncrementTerm(projectId)
  const { data: swimlines = [] } = useSwimlinesForPI(targetPiId)
  const { data: currentSwimlines = [] } = useSwimlinesForPI(currentPiId ?? '')

  const { candidates: candidatePIs, defaultPiId } = moveTargets(pis, currentPiId)
  const sourceName = currentSwimlines.find((sl) => sl.system_id === currentSwimlaneId)?.name ?? null
  const swimlineIds = swimlines.map((sl) => sl.system_id).join(',')

  useEffect(() => {
    if (open) setTargetPiId(defaultPiId)
    // Reseed only when the modal opens; defaultPiId changing under an open modal must not undo a choice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  // A new target PI (or its swimlines arriving) picks the swimline named like the one the stories leave.
  useEffect(() => {
    const match = sourceName ? swimlines.find((sl) => sameName(sl.name, sourceName)) : undefined
    setTargetSwimlineId(match?.system_id ?? '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetPiId, swimlineIds, sourceName])

  return { candidatePIs, swimlines, targetPiId, setTargetPiId, targetSwimlineId, setTargetSwimlineId, term }
}

export const moveInputClass = 'w-full border border-gray-300 dark:border-gray-600 rounded-sm px-3 py-2 text-sm focus:outline-hidden focus:ring-2 focus:ring-blue-500 bg-white dark:bg-gray-800 dark:text-gray-100'

/** The Target PI and Target Swimline selects; `idPrefix` keeps two dialogs' ids apart. */
export function MoveTargetFields({ target, idPrefix }: { readonly target: ReturnType<typeof useMoveTarget>; readonly idPrefix: string }) {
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
        </select>
      </div>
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
  const target = useMoveTarget(open, projectId, currentPiId, currentSwimlaneId)
  const { targetPiId, targetSwimlineId } = target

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
        body: { target_pi_id: targetPiId, target_swimline_id: targetSwimlineId, pbi_ids: pbiIds },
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
                disabled={!targetPiId || !targetSwimlineId || split.isPending}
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
