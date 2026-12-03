import { useState } from 'react'
import { ChangeEffect, type Effect } from '@/components/ChangeEffect'
import { DateInput } from '@/components/DateInput'
import { ResourceAllocationField } from '@/components/ResourceAllocationField'
import { VersionsDrawer, type VersionAction, type VersionRow } from '@/components/VersionsDrawer'
import { useDiscardGuard } from '@/hooks/useDiscardGuard'
import { useTeamMembers } from '@/hooks/useTeamMembers'
import {
  useAddAllocation,
  useAllocationChangePreview,
  useAllocationVersions,
  useDeleteAllocation,
  useUpdateAllocation,
} from '@/hooks/useTeamProjects'
import { useTeamOn } from '@/hooks/useTeams'
import { errorDetail } from '@/services/api'
import { assignmentErrorCode } from '@/services/teamProjects'
import { useAuthStore } from '@/stores/authStore'
import type {
  AllocationChange,
  AllocationChangePreview,
  AllocationVersion,
  TeamAssignment,
} from '@/types'
import {
  allocationFields,
  allocationOf,
  describeAllocation,
  remainingOption,
  type Allocation,
  type AllocationFields,
} from '@/utils/allocation'
import { activeOn, fmtStart, isSinceEver, periodText } from '@/utils/assignmentPeriod'
import { dayBefore } from '@/utils/workingDays'

interface Props {
  readonly open: boolean
  readonly teamId: string
  /** The assignment as the Projects tab lists it, on the tab's date. */
  readonly assignment: TeamAssignment
  /** Every project the team serves, for what the remaining capacity would take. */
  readonly assigned: readonly TeamAssignment[]
  /** The tab's date: a new version starts there unless the user picks another. */
  readonly asOf: string
  /** Move the tab to this date — "Show", and where a saved change lands. */
  readonly onShow: (date: string) => void
  readonly onClose: () => void
}

interface Draft {
  readonly effectiveFrom: string
  readonly allocation: Allocation
  readonly note: string
}

const INPUT =
  'mt-1 block w-full rounded-md border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 shadow-sm focus:border-blue-500 focus:ring-blue-500 sm:text-sm'

/**
 * One assignment's dated allocations, and every change to them (ADR 0019, 0020).
 *
 * The allocation — mode, share, members, their own shares — is what changes as
 * a project's scope does; the period around it and the Available source are the
 * assignment's own and are changed from the ⋯ menu. A pause is a 0% version.
 *
 * Every change is previewed against the sprints of **every** served project,
 * not only this one: the remaining project takes what the others leave, so a
 * share moved here moves its figures too.
 */
export function AllocationVersionsDrawer({ open, teamId, assignment, assigned, asOf, onShow, onClose }: Props) {
  const canEdit = useAuthStore((s) => s.canEdit())
  const projectId = assignment.project_id
  const { data: versions = [] } = useAllocationVersions(teamId, open ? projectId : null)
  const { data: members } = useTeamMembers(teamId)
  const add = useAddAllocation(teamId)
  const update = useUpdateAllocation(teamId)
  const remove = useDeleteAllocation(teamId)

  const [active, setActive] = useState<VersionAction | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [redateTo, setRedateTo] = useState('')
  const [baseline, setBaseline] = useState('')
  const [error, setError] = useState<string | null>(null)

  const nameOf = (id: string) => members?.find((m) => m.system_id === id)?.name ?? '…'
  const order = (members ?? []).map((m) => m.system_id)
  const draftDate = draft?.effectiveFrom || asOf
  const { data: teamOn } = useTeamOn(teamId, open && canEdit ? draftDate : '')
  const remaining = remainingOption(
    assigned.filter((a) => activeOn(a, draftDate)),
    teamOn?.member_loads ?? [],
    projectId,
  )

  const target = active && active.kind !== 'add' ? versions.find((v) => v.system_id === active.id) : undefined
  const current = active?.kind === 'add' ? JSON.stringify(draft) : active?.kind === 'redate' ? redateTo : ''
  const dirty = active !== null && active.kind !== 'delete' && current !== baseline

  const reset = () => {
    setActive(null)
    setDraft(null)
    setError(null)
  }
  const guard = useDiscardGuard({ open, onClose: () => { reset(); onClose() }, isDirty: dirty })

  const activate = (action: VersionAction) => {
    setError(null)
    if (action.kind === 'add') {
      // Pre-filled from the version in force on the start date: a scope change
      // is almost always a small edit to what is already there.
      const start = asOf
      const base = inForce(versions, start)
      const next: Draft = { effectiveFrom: start, allocation: base ? allocationOf(base) : allocationOf(assignment), note: '' }
      setDraft(next)
      setBaseline(JSON.stringify(next))
    } else if (action.kind === 'redate') {
      const version = versions.find((v) => v.system_id === action.id)
      const from = version && !isSinceEver(version.effective_from) ? version.effective_from : ''
      setRedateTo(from)
      setBaseline(from)
    }
    setActive(action)
  }

  const fields = draft ? allocationFields(draft.allocation, order, nameOf) : null
  const change = changeFor(active, draft, fields?.ok ? fields.fields : null, redateTo)
  const preview = useAllocationChangePreview(teamId, projectId, change)
  const pending = add.isPending || update.isPending || remove.isPending

  const fail = (err: unknown) => {
    const code = assignmentErrorCode(err)
    if (code === 'STALE' || code === 'IF_MATCH_REQUIRED') {
      setError('This version changed while you had it open. The list is up to date now — check it and try again.')
    } else if (code !== null) {
      setError(errorDetail(err)?.message ?? 'The change was refused.')
    } else {
      setError('Could not save the change — please try again.')
    }
  }

  const save = async () => {
    if (!active || change === null) return
    setError(null)
    try {
      if (active.kind === 'add' && draft && fields?.ok) {
        const replaced = versions.find((v) => v.effective_from === draft.effectiveFrom)
        await add.mutateAsync({
          projectId,
          body: { ...fields.fields, effective_from: draft.effectiveFrom, note: draft.note.trim() || null },
          etag: replaced?.etag,
        })
        reset()
        onShow(draft.effectiveFrom)
      } else if (active.kind === 'redate' && target) {
        await update.mutateAsync({
          projectId,
          versionId: target.system_id,
          etag: target.etag ?? '',
          body: { effective_from: redateTo },
        })
        reset()
        onShow(redateTo)
      } else if (active.kind === 'delete' && target) {
        await remove.mutateAsync({ projectId, versionId: target.system_id, etag: target.etag ?? '' })
        reset()
      }
    } catch (err) {
      fail(err)
    }
  }

  const rows: VersionRow[] = versions.map((version, index) => ({
    id: version.system_id,
    effectiveFrom: version.effective_from,
    until:
      index + 1 < versions.length
        ? dayBefore(versions[index + 1].effective_from)
        : (assignment.active_to ?? null),
    summary: describeAllocation(version, nameOf),
    note: version.note,
    sameAsPrevious: version.same_as_previous ?? false,
  }))
  const shownId = inForce(versions, asOf)?.system_id ?? null

  const effectBox = (
    <ChangeEffect
      effect={preview.data ? toEffect(preview.data) : undefined}
      loading={preview.isFetching}
      error={preview.error ? previewError(preview.error) : null}
      unit="PD"
    />
  )

  const actions = (confirmLabel: string, destructive = false) => (
    <>
      {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
      <div className="flex justify-end gap-3">
        <button
          type="button"
          onClick={reset}
          className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-md hover:bg-gray-50 dark:hover:bg-gray-600"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={pending || change === null || (active?.kind === 'redate' && !dirty)}
          className={`px-4 py-2 text-sm font-medium text-white rounded-md disabled:opacity-50 ${destructive ? 'bg-red-600 hover:bg-red-700' : 'bg-blue-600 hover:bg-blue-700'}`}
        >
          {pending ? 'Saving…' : confirmLabel}
        </button>
      </div>
    </>
  )

  const onSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    void save()
  }

  let panel: React.ReactNode = null
  if (active?.kind === 'add' && draft) {
    const replaces = versions.some((v) => v.effective_from === draft.effectiveFrom)
    const set = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch })
    panel = (
      <form onSubmit={onSubmit} aria-label="New version" className="space-y-3">
        <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">New version</h3>
        <div>
          <label htmlFor="allocation-from" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
            From <span className="text-red-500">*</span>
          </label>
          <DateInput id="allocation-from" value={draft.effectiveFrom} onChange={(iso) => set({ effectiveFrom: iso })} className={INPUT} />
          {replaces && (
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              A version already starts on this date — saving replaces it.
            </p>
          )}
        </div>
        <ResourceAllocationField
          teamId={teamId}
          value={draft.allocation}
          onChange={(allocation) => set({ allocation })}
          remaining={remaining}
        />
        <p className="text-xs text-gray-400 dark:text-gray-500">A 0% share pauses the project from this date.</p>
        <div>
          <label htmlFor="allocation-note" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Note</label>
          <input
            id="allocation-note"
            value={draft.note}
            maxLength={100}
            onChange={(e) => set({ note: e.target.value })}
            placeholder="e.g. Billing ramps up"
            className={INPUT}
          />
        </div>
        {fields && !fields.ok && <p className="text-xs text-red-600">{fields.error}</p>}
        {effectBox}
        {actions('Save version')}
      </form>
    )
  } else if (active?.kind === 'redate' && target) {
    panel = (
      <form onSubmit={onSubmit} aria-label="Change date" className="space-y-3">
        <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
          Change the date of the version from {fmtStart(target.effective_from)}
        </h3>
        <div>
          <label htmlFor="allocation-redate" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
            Starts on
          </label>
          <DateInput id="allocation-redate" value={redateTo} onChange={setRedateTo} className={INPUT} />
        </div>
        {dirty ? effectBox : <p className="text-xs text-gray-400 dark:text-gray-500">Pick the date it should start on.</p>}
        {actions('Change date')}
      </form>
    )
  } else if (active?.kind === 'delete' && target) {
    const index = versions.indexOf(target)
    const previous = index > 0 ? versions[index - 1] : undefined
    panel = (
      <form onSubmit={onSubmit} aria-label="Delete version" className="space-y-3">
        <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
          Delete the version from {fmtStart(target.effective_from)}?
        </h3>
        {previous && (
          <div className="text-xs text-gray-600 dark:text-gray-300 space-y-1">
            <p>Its days go back to the version from {fmtStart(previous.effective_from)}:</p>
            <p className="pl-3"><span className="inline-block w-12 text-gray-400">before</span>{describeAllocation(target, nameOf)}</p>
            <p className="pl-3"><span className="inline-block w-12 text-gray-400">after</span>{describeAllocation(previous, nameOf)}</p>
          </div>
        )}
        {effectBox}
        <p className="text-xs text-gray-500 dark:text-gray-400">This can&rsquo;t be undone.</p>
        {actions('Delete version', true)}
      </form>
    )
  }

  return (
    <>
      <VersionsDrawer
        open={open}
        onRequestClose={guard.requestClose}
        title={`${assignment.project_name} — allocation versions`}
        versions={rows}
        showingId={shownId}
        onShow={(date) => onShow(isSinceEver(date) ? (assignment.active_from ?? date) : date)}
        canEdit={canEdit}
        active={active}
        onActivate={activate}
        panel={panel}
        earliestHint="The first version covers the whole period up to the next one. It can be changed but not deleted."
        contentProps={guard.contentProps}
        header={
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Served {periodText(assignment)}. Change the period from the ⋯ menu.
          </p>
        }
        formatStart={fmtStart}
      />
      {guard.confirm}
    </>
  )
}

/** The version in force on *date*: the latest starting on or before it, else the earliest. */
function inForce(versions: readonly AllocationVersion[], date: string): AllocationVersion | undefined {
  let chosen = versions[0]
  for (const version of versions) {
    if (version.effective_from <= date) chosen = version
  }
  return chosen
}

/**
 * The change the open panel describes, or `null` while it describes none yet.
 * The note changes no figure and is left out, so typing it asks nothing again.
 */
function changeFor(
  active: VersionAction | null,
  draft: Draft | null,
  fields: AllocationFields | null,
  redateTo: string,
): AllocationChange | null {
  if (active === null) return null
  if (active.kind === 'delete') return { action: 'delete', version_id: active.id }
  if (active.kind === 'redate') {
    return redateTo ? { action: 'edit', version_id: active.id, effective_from: redateTo } : null
  }
  if (!draft || draft.effectiveFrom === '' || fields === null) return null
  return { action: 'add', effective_from: draft.effectiveFrom, ...fields }
}

/** Every served project's sprints a change moves, as `ChangeEffect` lists them. */
export function toEffect(preview: AllocationChangePreview): Effect {
  return {
    changesAnything: preview.changes_anything,
    affectedFrom: preview.affected_from ?? null,
    affectedTo: preview.affected_to ?? null,
    hasCalendar: preview.has_calendar,
    rows: (preview.sprints ?? []).map((sprint) => ({
      key: `${sprint.project_id}-${sprint.sprint_id}`,
      label: `${sprint.project_name} · ${sprint.label}${coverageNote(sprint.before_coverage, sprint.after_coverage)}`,
      before: sprint.before_pd ?? 0,
      after: sprint.after_pd ?? 0,
      closed: sprint.pi_state === 'closed',
    })),
  }
}

function coverageNote(before: string, after: string): string {
  if (before === after) return after === 'part' ? ' (part)' : ''
  if (after === 'none') return ' (no longer served)'
  if (before === 'none') return ' (newly served)'
  return after === 'part' ? ' (part)' : ''
}

export function previewError(err: unknown): string {
  const code = assignmentErrorCode(err)
  if (code === 'ALLOCATION_VERSION_DATE_TAKEN') return 'Another version already starts on that date.'
  return errorDetail(err)?.message ?? 'Could not work out the effect of this change.'
}
