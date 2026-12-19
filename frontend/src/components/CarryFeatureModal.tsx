import { useEffect, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { useCarryFeature, useCarryPlan } from '@/hooks/useFeatures'
import { usePIs } from '@/hooks/usePIs'
import { MoveTargetFields, errorMessage, useMoveTarget } from './SplitFeatureModal'
import type { CarryStory, Feature } from '@/types'

interface Props {
  /** The feature to carry; null keeps the dialog closed. */
  readonly feature: Feature | null
  readonly projectId: string
  readonly onClose: () => void
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

function storyLabel(story: CarryStory): string {
  return story.id == null ? story.title : `[${story.id}] ${story.title}`
}

/** Where a planned story stays: its sprint, and its card when that is a named group. */
function plannedWhere(story: CarryStory): string {
  const sprint = story.sprint_index == null ? 'Unsprinted' : `Sprint ${story.sprint_index + 1}`
  return story.group_name ? `${sprint} · ${story.group_name}` : sprint
}

/**
 * Next PI… for a whole feature (ADR 0021). Every story is listed: the unplanned,
 * unfinished ones start ticked, a done one can be ticked, and a planned one stays
 * where it is planned. What goes becomes a continuation in the target PI — or
 * the feature itself moves, when nothing is planned and everything goes.
 */
export function CarryFeatureModal({ feature, projectId, onClose }: Props) {
  const open = feature !== null
  const featureId = feature?.system_id ?? null
  const { data: plan, isLoading } = useCarryPlan(featureId)
  const { data: pis = [] } = usePIs(projectId)
  const carry = useCarryFeature(projectId)
  const target = useMoveTarget(open, projectId, feature?.pi_id ?? null, feature?.swimlane_id)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [error, setError] = useState<string | null>(null)

  const stories = plan?.stories ?? []
  const free = stories.filter((s) => !s.planned)
  const planned = stories.filter((s) => s.planned)
  const proposal = free.filter((s) => s.carry).map((s) => s.system_id).join(',')

  // Seed the ticks from the plan each time it arrives for this opening.
  useEffect(() => {
    setPicked(new Set(proposal ? proposal.split(',') : []))
    setError(null)
  }, [proposal, featureId])

  function toggle(id: string) {
    setPicked((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const thisPi = pis.find((p) => p.system_id === feature?.pi_id)?.name ?? `this ${target.term.one}`
  const targetPi = target.candidatePIs.find((p) => p.system_id === target.targetPiId)?.name ?? `the target ${target.term.one}`
  const going = picked.size
  const staying = stories.length - going
  const wholeMove = going > 0 && staying === 0
  const label = feature ? (feature.id == null ? feature.title : `[${feature.id}] ${feature.title}`) : ''

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!featureId) return
    setError(null)
    try {
      await carry.mutateAsync({
        featureId,
        body: {
          target_pi_id: target.targetPiId,
          target_swimline_id: target.targetSwimlineId,
          pbi_ids: [...picked],
        },
      })
      onClose()
    } catch (err: unknown) {
      setError(errorMessage(err, 'Could not carry the stories'))
    }
  }

  function summary(): string {
    if (going === 0) return 'Tick the stories to carry.'
    if (wholeMove) return `The whole feature moves to ${targetPi}.`
    const verb = (n: number, one: string, many: string) => (n === 1 ? one : many)
    return `${plural(going, 'story', 'stories')} ${verb(going, 'goes', 'go')} to a continuation in ${targetPi}; ${plural(staying, 'story', 'stories')} ${verb(staying, 'stays', 'stay')} in ${thisPi}.`
  }

  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) onClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/30 z-40" />
        <Dialog.Content className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 bg-white dark:bg-gray-900 rounded-lg shadow-xl p-6 w-full max-w-lg max-h-[90vh] overflow-y-auto">
          <Dialog.Title className="text-base font-semibold text-gray-900 dark:text-gray-100 mb-1 wrap-break-word">
            Carry {label} to a later {target.term.one}
          </Dialog.Title>
          <Dialog.Description className="text-xs text-gray-500 dark:text-gray-400 mb-4">
            Planned stories stay where they are planned; the ones you tick go, unsprinted.
          </Dialog.Description>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <MoveTargetFields target={target} idPrefix="carry" />
            </div>

            <fieldset className="space-y-1">
              <legend className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Stories to carry</legend>
              {isLoading && <p className="text-sm text-gray-500">Loading stories…</p>}
              {!isLoading && stories.length === 0 && <p className="text-sm text-gray-500">This feature has no stories.</p>}
              {free.map((s) => (
                <label
                  key={s.system_id}
                  className={`flex items-center gap-2 px-2 py-1.5 rounded-sm text-sm ${picked.has(s.system_id) ? 'bg-blue-50 dark:bg-blue-900/30' : ''}`}
                >
                  <input type="checkbox" checked={picked.has(s.system_id)} onChange={() => toggle(s.system_id)} />
                  <span className="flex-1 min-w-0 wrap-break-word text-gray-900 dark:text-gray-100">
                    {s.item_type === 'bug' && <span className="text-[10px] font-semibold text-red-700 dark:text-red-400 mr-1">BUG</span>}
                    {storyLabel(s)}
                  </span>
                  {s.state && (
                    <span className={`text-xs ${s.done ? 'text-green-700 dark:text-green-400' : 'text-gray-600 dark:text-gray-400'}`}>{s.state}</span>
                  )}
                </label>
              ))}
              {planned.length > 0 && (
                <>
                  <p className="pt-2 text-xs font-medium text-gray-600 dark:text-gray-400">Planned here: they stay in {thisPi}</p>
                  {planned.map((s) => (
                    <label key={s.system_id} className="flex items-center gap-2 px-2 py-1.5 rounded-sm text-sm text-gray-500 dark:text-gray-400">
                      <input type="checkbox" checked={false} disabled aria-describedby={`carry-stays-${s.system_id}`} />
                      <span className="flex-1 min-w-0 wrap-break-word">{storyLabel(s)}</span>
                      <span id={`carry-stays-${s.system_id}`} className="text-xs">{plannedWhere(s)}</span>
                    </label>
                  ))}
                </>
              )}
            </fieldset>

            <p className="text-sm rounded-sm border border-blue-200 bg-blue-50 text-blue-900 dark:border-blue-800 dark:bg-blue-900/30 dark:text-blue-100 px-3 py-2" aria-live="polite">
              {summary()}
            </p>

            {error && (
              <p className="text-xs text-red-600 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 rounded-sm px-3 py-2">{error}</p>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={onClose} className="px-3 py-1.5 text-sm text-gray-600 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200">
                Cancel
              </button>
              <button
                type="submit"
                disabled={going === 0 || !target.targetPiId || !target.targetSwimlineId || carry.isPending}
                className="px-4 py-1.5 text-sm bg-blue-600 text-white rounded-sm hover:bg-blue-700 disabled:opacity-50"
              >
                {carry.isPending ? 'Carrying…' : wholeMove ? 'Move feature' : `Carry ${plural(going, 'story', 'stories')}`}
              </button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
