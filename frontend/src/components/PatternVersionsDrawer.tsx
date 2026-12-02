import { useState } from 'react'
import { ChangeEffect, type Effect } from '@/components/ChangeEffect'
import { DateInput } from '@/components/DateInput'
import { HalfDayToggles } from '@/components/HalfDayToggles'
import { VersionsDrawer, type VersionAction, type VersionRow } from '@/components/VersionsDrawer'
import { useDiscardGuard } from '@/hooks/useDiscardGuard'
import {
  useAddPatternVersion,
  useDeletePatternVersion,
  useMemberVersions,
  usePatternChangePreview,
  useUpdatePatternVersion,
} from '@/hooks/useTeamMembers'
import { errorDetail } from '@/services/api'
import { memberErrorCode } from '@/services/teamMembers'
import { useAuthStore } from '@/stores/authStore'
import type { PatternChange, PatternChangePreview, PatternVersion, TeamMember } from '@/types'
import { fmtDate } from '@/utils/dates'
import {
  FOCUS_STEPS,
  FULL_WEEK,
  dayBefore,
  describeHalves,
  halvesOf,
  type HalfDayKey,
  type HalfDayMap,
} from '@/utils/workingDays'

interface Props {
  readonly open: boolean
  readonly teamId: string
  /** The member as the view shows them, on the view's date. */
  readonly member: TeamMember
  /** The view's date: a new version starts there unless the user picks another. */
  readonly asOf: string
  /** Move the view to this date — "Show", and where a saved change lands. */
  readonly onShow: (date: string) => void
  readonly onClose: () => void
}

interface NewVersion {
  readonly effectiveFrom: string
  readonly halves: HalfDayMap
  readonly hoursPerDay: string
  readonly focus: string
  readonly note: string
}

const INPUT =
  'mt-1 block w-full rounded-md border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 shadow-sm focus:border-blue-500 focus:ring-blue-500 sm:text-sm'

/**
 * A member's working-pattern versions, and every change to them (teams.md §3.3, ADR 0019).
 *
 * This is where "Change from…" lives now, beside the history it adds to, and
 * where a version entered by mistake is taken back: moved to the date it should
 * have had, or deleted so the version before it holds again. Every change shows
 * its effect on each sprint before it is made.
 */
export function PatternVersionsDrawer({ open, teamId, member, asOf, onShow, onClose }: Props) {
  const canEdit = useAuthStore((s) => s.canEdit())
  const { data: versions = [] } = useMemberVersions(teamId, open ? member.system_id : null)
  const add = useAddPatternVersion(teamId)
  const update = useUpdatePatternVersion(teamId)
  const remove = useDeletePatternVersion(teamId)

  const [active, setActive] = useState<VersionAction | null>(null)
  const [draft, setDraft] = useState<NewVersion | null>(null)
  const [redateTo, setRedateTo] = useState('')
  // What the open panel started from, to tell an edited panel from one only opened.
  const [baseline, setBaseline] = useState('')
  const [error, setError] = useState<string | null>(null)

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
      // Pre-filled from the version in force on the start date: a contract change
      // is almost always a small edit to what is already there.
      const base = inForce(versions, asOf) ?? member.effective_version ?? null
      const next: NewVersion = {
        effectiveFrom: asOf,
        halves: base ? halvesOf(base) : FULL_WEEK,
        hoursPerDay: String(base?.hours_per_day ?? 8),
        focus: String(base?.focus ?? 1),
        note: '',
      }
      setDraft(next)
      setBaseline(JSON.stringify(next))
    } else if (action.kind === 'redate') {
      const version = versions.find((v) => v.system_id === action.id)
      setRedateTo(version?.effective_from ?? '')
      setBaseline(version?.effective_from ?? '')
    }
    setActive(action)
  }

  const change = changeFor(active, draft, redateTo)
  const preview = usePatternChangePreview(teamId, member.system_id, change)
  const pending = add.isPending || update.isPending || remove.isPending

  const fail = (err: unknown) => {
    const code = memberErrorCode(err)
    if (code === 'STALE' || code === 'IF_MATCH_REQUIRED') {
      setError('This version changed while you had it open. The list is up to date now — check it and try again.')
    } else if (
      code === 'PATTERN_VERSION_LIMIT_REACHED' ||
      code === 'PATTERN_VERSION_DATE_TAKEN' ||
      code === 'EARLIEST_VERSION_NOT_DELETABLE'
    ) {
      setError(errorDetail(err)?.message ?? 'The change was refused.')
    } else {
      setError('Could not save the change — please try again.')
    }
  }

  const save = async () => {
    if (!active || change === null) return
    setError(null)
    try {
      if (active.kind === 'add' && draft) {
        const replaced = versions.find((v) => v.effective_from === draft.effectiveFrom)
        await add.mutateAsync({
          memberId: member.system_id,
          body: {
            ...draft.halves,
            effective_from: draft.effectiveFrom,
            hours_per_day: Number(draft.hoursPerDay),
            focus: Number(draft.focus),
            note: draft.note.trim() || null,
          },
          etag: replaced?.etag,
        })
        reset()
        onShow(draft.effectiveFrom)
      } else if (active.kind === 'redate' && target) {
        await update.mutateAsync({
          memberId: member.system_id,
          versionId: target.system_id,
          etag: target.etag ?? '',
          body: { effective_from: redateTo },
        })
        reset()
        onShow(redateTo)
      } else if (active.kind === 'delete' && target) {
        await remove.mutateAsync({
          memberId: member.system_id,
          versionId: target.system_id,
          etag: target.etag ?? '',
        })
        reset()
      }
    } catch (err) {
      fail(err)
    }
  }

  const rows: VersionRow[] = versions.map((version, index) => ({
    id: version.system_id,
    effectiveFrom: version.effective_from,
    until: index + 1 < versions.length ? dayBefore(versions[index + 1].effective_from) : null,
    summary: summarise(version),
    note: version.note,
    sameAsPrevious: version.same_as_previous ?? false,
  }))

  const effectBox = (
    <ChangeEffect
      effect={preview.data ? toEffect(preview.data) : undefined}
      loading={preview.isFetching}
      error={preview.error ? previewError(preview.error) : null}
      unit="PD"
      footnote={
        member.counts_towards_capacity === false
          ? `${member.name} is not counted towards the team's capacity, so no team total moves.`
          : undefined
      }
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
    const set = (patch: Partial<NewVersion>) => setDraft({ ...draft, ...patch })
    panel = (
      <form onSubmit={onSubmit} aria-label="New version" className="space-y-3">
        <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">New version</h3>
        <div>
          <label htmlFor="version-from" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
            From <span className="text-red-500">*</span>
          </label>
          <DateInput id="version-from" value={draft.effectiveFrom} onChange={(iso) => set({ effectiveFrom: iso })} className={INPUT} />
          {replaces && (
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              A version already starts on this date — saving replaces it.
            </p>
          )}
        </div>
        <HalfDayToggles
          halves={draft.halves}
          ownerLabel={`New version for ${member.name}`}
          showDayLabels
          onToggle={(key: HalfDayKey, next) => set({ halves: { ...draft.halves, [key]: next } })}
        />
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="version-hours" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Hours per day</label>
            <input
              id="version-hours"
              type="number"
              step="any"
              value={draft.hoursPerDay}
              onChange={(e) => set({ hoursPerDay: e.target.value })}
              className={INPUT}
            />
          </div>
          <div>
            <label htmlFor="version-focus" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Focus</label>
            <select id="version-focus" value={draft.focus} onChange={(e) => set({ focus: e.target.value })} className={INPUT}>
              {FOCUS_STEPS.map((step) => (
                <option key={step} value={step}>{step.toFixed(2)}</option>
              ))}
            </select>
          </div>
        </div>
        <div>
          <label htmlFor="version-note" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Note</label>
          <input
            id="version-note"
            value={draft.note}
            maxLength={100}
            onChange={(e) => set({ note: e.target.value })}
            placeholder="e.g. 80% from September"
            className={INPUT}
          />
        </div>
        {!validHours(draft.hoursPerDay) && (
          <p className="text-xs text-red-600">Hours per day must be between 1 and 12.</p>
        )}
        {effectBox}
        {actions('Save version')}
      </form>
    )
  } else if (active?.kind === 'redate' && target) {
    panel = (
      <form onSubmit={onSubmit} aria-label="Change date" className="space-y-3">
        <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
          Change the date of the version from {fmtDate(target.effective_from)}
        </h3>
        <div>
          <label htmlFor="version-redate" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
            Starts on
          </label>
          <DateInput id="version-redate" value={redateTo} onChange={setRedateTo} className={INPUT} />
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
          Delete the version from {fmtDate(target.effective_from)}?
        </h3>
        {previous && (
          <div className="text-xs text-gray-600 dark:text-gray-300 space-y-1">
            <p>Its days go back to the version from {fmtDate(previous.effective_from)}:</p>
            <p className="pl-3"><span className="inline-block w-12 text-gray-400">before</span>{summarise(target)}</p>
            <p className="pl-3"><span className="inline-block w-12 text-gray-400">after</span>{summarise(previous)}</p>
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
        title={`${member.name} — working-pattern versions`}
        versions={rows}
        showingId={member.effective_version?.system_id ?? null}
        onShow={onShow}
        canEdit={canEdit}
        active={active}
        onActivate={activate}
        panel={panel}
        earliestHint="The first version defines where the history begins, and covers every date before it. It can be changed but not deleted."
        contentProps={guard.contentProps}
      />
      {guard.confirm}
    </>
  )
}

/** The version in force on *date*: the latest starting on or before it, else the earliest. */
function inForce(versions: readonly PatternVersion[], date: string): PatternVersion | undefined {
  let chosen = versions[0]
  for (const version of versions) {
    if (version.effective_from <= date) chosen = version
  }
  return chosen
}

function summarise(version: PatternVersion): string {
  return `${describeHalves(halvesOf(version))} · ${version.hours_per_day} h · focus ${version.focus.toFixed(2)}`
}

function validHours(text: string): boolean {
  const hours = Number(text)
  return text.trim() !== '' && hours >= 1 && hours <= 12
}

/**
 * The change the open panel describes, or `null` while it describes none yet.
 *
 * The note is left out of an add's preview: it changes no figure, and leaving
 * it in would ask the server again on every key typed into it.
 */
function changeFor(
  active: VersionAction | null,
  draft: NewVersion | null,
  redateTo: string,
): PatternChange | null {
  if (active === null) return null
  if (active.kind === 'delete') return { action: 'delete', version_id: active.id }
  if (active.kind === 'redate') {
    return redateTo ? { action: 'redate', version_id: active.id, effective_from: redateTo } : null
  }
  if (!draft || draft.effectiveFrom === '' || !validHours(draft.hoursPerDay)) return null
  return {
    action: 'add',
    effective_from: draft.effectiveFrom,
    ...draft.halves,
    hours_per_day: Number(draft.hoursPerDay),
    focus: Number(draft.focus),
  }
}

function toEffect(preview: PatternChangePreview): Effect {
  return {
    changesAnything: preview.changes_anything,
    affectedFrom: preview.affected_from ?? null,
    affectedTo: preview.affected_to ?? null,
    hasCalendar: preview.has_calendar,
    rows: (preview.sprints ?? []).map((sprint) => ({
      key: sprint.sprint_id,
      label: sprint.label,
      before: sprint.before_pd,
      after: sprint.after_pd,
      closed: sprint.pi_state === 'closed',
    })),
  }
}

function previewError(err: unknown): string {
  const code = memberErrorCode(err)
  if (code === 'PATTERN_VERSION_DATE_TAKEN') return 'Another version already starts on that date.'
  return errorDetail(err)?.message ?? 'Could not work out the effect of this change.'
}
