import { useState } from 'react'
import { ActionsMenu } from '@/components/ActionsMenu'
import { AllocationVersionsDrawer } from '@/components/AllocationVersionsDrawer'
import { AssignProjectModal } from '@/components/AssignProjectModal'
import { ChangePeriodDialog } from '@/components/ChangePeriodDialog'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { DateInput } from '@/components/DateInput'
import { EditAssignmentModal } from '@/components/EditAssignmentModal'
import { EndAndContinueDialog } from '@/components/EndAndContinueDialog'
import { PushProjectsModal } from '@/components/PushProjectsModal'
import { StalenessBadge } from '@/components/StalenessBadge'
import { useTeamMembers } from '@/hooks/useTeamMembers'
import { useOwnershipPreview, useTeamProjects, useUnassignProject } from '@/hooks/useTeamProjects'
import { useTeamOn } from '@/hooks/useTeams'
import { statusFor, useTeamCapacityStatus } from '@/hooks/useTeamPush'
import { assignmentErrorCode } from '@/services/teamProjects'
import { describeOwnership } from '@/utils/ownership'
import { useAuthStore } from '@/stores/authStore'
import type { TeamAssignment } from '@/types'
import { describeAllocation } from '@/utils/allocation'
import { activeOn, fmtStart, periodHint, periodText, phaseOn } from '@/utils/assignmentPeriod'
import { fmtDate } from '@/utils/dates'
import { groupLoads, overAllocated } from '@/utils/memberLoads'
import { fmtDays, formatLoad } from '@/utils/shares'
import { todayIso } from '@/utils/workingDays'

interface Props {
  readonly teamId: string
  readonly teamName: string
}

/** Which dialog the ⋯ menu, Edit or Versions opened, on which row. */
type Open =
  | { readonly kind: 'edit' | 'versions' | 'period' | 'continue' | 'remove'; readonly row: TeamAssignment }
  | null

/**
 * The projects this team serves, read on a date (teams.md §6.3, §7.0.1; ADR 0020).
 *
 * **Everything is as of a date.** An assignment has a period and dated
 * allocations, so "70% of the team" is only true between two dates. The date
 * picker moves the whole tab — allocations, loads, warnings — and each row's
 * history is in its Versions drawer. A project outside its period on that date
 * says so, with the allocation it will start with or ended on.
 *
 * **Shares over 100% are warned about, never blocked.** Teams really are
 * overcommitted, and a planner that refuses to represent the situation it exists
 * to reveal is worse than one that colours it amber. An overload a later version
 * brings is warned about ahead of time, with a way to look at that date.
 *
 * **The load is per member, not the team's shares summed.** A project can count
 * only some members (ADR 0009), and summing the team's shares would then read
 * 200% for a team where nobody is over.
 *
 * The staleness badge says how far each project has drifted from the team since
 * its last push (§6.6); this is the screen the push is launched from.
 */
const REMOVAL = { unassign: true } as const

export function TeamProjectsView({ teamId, teamName }: Props) {
  const today = todayIso()
  const [asOf, setAsOf] = useState(today)
  const { data: assignments, isLoading } = useTeamProjects(teamId, asOf)
  const { data: statuses } = useTeamCapacityStatus()
  const canEdit = useAuthStore((s) => s.canEdit())
  const unassign = useUnassignProject(teamId)
  const { data: teamOn } = useTeamOn(teamId, asOf)
  const { data: members } = useTeamMembers(teamId)

  const [assigning, setAssigning] = useState(false)
  const [pushing, setPushing] = useState(false)
  const [open, setOpen] = useState<Open>(null)
  const [removeError, setRemoveError] = useState<string | null>(null)

  const rows = assignments ?? []
  const served = rows.filter((row) => activeOn(row, asOf))
  const loads = teamOn?.member_loads ?? []
  const loadGroups = groupLoads(loads)
  const over = overAllocated(loads)
  const upcoming = teamOn?.upcoming_overloads ?? []
  const nameOf = (id: string) => members?.find((m) => m.system_id === id)?.name ?? '…'
  // What the remaining project takes on the date: each member's leftover after
  // the other projects, which is exactly `remaining_days` once one project takes it.
  const leftovers = loads.filter((load) => (load.remaining_days ?? 0) > 0)
  const leftoverTotal = leftovers.reduce((sum, load) => sum + (load.remaining_days ?? 0), 0)
  const leftoverSplit = leftovers
    .map((load) => `${load.name} ${fmtDays(load.remaining_days ?? 0)} of ${fmtDays(load.contracted_days)} d/wk`)
    .join(', ')
  // The row a dialog was opened on, refreshed: a drawer stays open across saves.
  const current = open ? (rows.find((r) => r.project_id === open.row.project_id) ?? open.row) : null

  // What leaving the project would do to its items' owners, read while the
  // confirmation is open (ADR 0027).
  const removal = useOwnershipPreview(
    teamId,
    open?.kind === 'remove' ? open.row.project_id : '',
    open?.kind === 'remove' ? REMOVAL : null,
  )
  const removalLines = removal.data ? describeOwnership(removal.data) : []

  const confirmRemove = async () => {
    if (!current) return
    setRemoveError(null)
    try {
      await unassign.mutateAsync({ projectId: current.project_id, etag: current.etag ?? '' })
      setOpen(null)
    } catch (err) {
      setRemoveError(
        assignmentErrorCode(err) === 'STALE'
          ? 'This assignment changed while the dialog was open — the list has been refreshed.'
          : 'Could not remove the project — please try again.',
      )
    }
  }

  const menu = (row: TeamAssignment) => [
    { label: 'Change period…', onSelect: () => setOpen({ kind: 'period', row }) },
    { label: 'End and continue with another project…', onSelect: () => setOpen({ kind: 'continue', row }) },
    {
      label: 'Remove…',
      destructive: true,
      onSelect: () => { setRemoveError(null); setOpen({ kind: 'remove', row }) },
    },
  ]

  return (
    <div className="p-6 space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Projects</h2>
        {canEdit && (
          <button
            type="button"
            onClick={() => setAssigning(true)}
            className="px-3 py-1.5 text-xs rounded-lg bg-canvas shadow-soft-sm text-blue-600 hover:shadow-soft-hover"
          >
            + Assign project
          </button>
        )}
        {/* The only way a team's number reaches a project. Never a side effect of
            editing the team — that write would land in a project someone else may
            be holding the lock on (§6.4). */}
        {canEdit && rows.length > 0 && (
          <button
            type="button"
            onClick={() => setPushing(true)}
            className="px-3 py-1.5 text-xs rounded-lg bg-blue-600 text-white hover:bg-blue-700"
          >
            Update projects
          </button>
        )}
        <p className="ml-auto text-xs text-gray-400 dark:text-gray-500">
          {served.length === 1 ? '1 project served' : `${served.length} projects served`} on {fmtDate(asOf)}
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <div>
          <label htmlFor="projects-as-of" className="block text-xs font-medium text-gray-500 dark:text-gray-400">
            Allocation as of
          </label>
          <DateInput
            id="projects-as-of"
            value={asOf}
            onChange={(iso) => setAsOf(iso || today)}
            className="mt-1 w-36 rounded-md border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 shadow-xs focus:border-blue-500 focus:ring-blue-500 sm:text-sm"
          />
        </div>
        <button
          type="button"
          onClick={() => setAsOf(today)}
          className="px-3 py-2 text-xs rounded-lg bg-canvas shadow-soft-sm text-gray-600 dark:text-gray-300 hover:shadow-soft-hover"
        >
          Today
        </button>
        <p className="text-xs text-gray-400 dark:text-gray-500 flex-1 min-w-[16rem]">
          The table, the loads and the warnings read the allocation in force on this date. Each
          project&rsquo;s history is in its <span className="font-medium">Versions</span> drawer.
        </p>
      </div>

      {over.length > 0 && (
        <p
          role="status"
          className="text-xs text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20 rounded-lg px-3 py-2"
        >
          ⚠ Over-allocated on {fmtDate(asOf)}: {over.map((load) => `${load.name} ${formatLoad(load)}`).join(', ')}. You
          can still save; the numbers will be optimistic.
        </p>
      )}
      {upcoming.map((item) => (
        <p
          key={`${item.member_id}-${item.from_date}`}
          role="status"
          className="flex flex-wrap items-center gap-2 text-xs text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20 rounded-lg px-3 py-2"
        >
          <span>⚠ From {fmtDate(item.from_date)} {item.name} is at {Math.round(item.share_pct)}%.</span>
          <button
            type="button"
            onClick={() => setAsOf(item.from_date)}
            className="underline hover:no-underline"
          >
            Show {fmtDate(item.from_date)}
          </button>
        </p>
      ))}

      {isLoading ? (
        <p className="text-sm text-gray-400 dark:text-gray-500">Loading projects…</p>
      ) : rows.length === 0 ? (
        <div className="text-center py-16 text-gray-400 dark:text-gray-500 bg-canvas shadow-soft rounded-xl">
          <p className="text-sm">
            This team serves no project yet. Its capacity is counted in the sprints of the projects it
            serves, date by date.
          </p>
        </div>
      ) : (
        <>
          {served.length === 0 && (
            <p role="status" className="text-xs text-gray-500 dark:text-gray-400 bg-band/40 rounded-lg px-3 py-2">
              No project assigned on {fmtDate(asOf)} — the team&rsquo;s capacity goes nowhere that day.
            </p>
          )}
          <Timeline rows={rows} asOf={asOf} />
          <ul className="w-fit max-w-full divide-y divide-white/60 shadow-soft rounded-xl bg-canvas">
            {rows.map((row) => {
              const phase = phaseOn(row, asOf)
              const hint = periodHint(row, asOf)
              const allocation = describeAllocation(row, nameOf)
              return (
                <li key={row.project_id} className="px-4 py-3 flex items-center gap-4 hover:bg-band/40">
                  <div className="flex-1 min-w-0 max-w-xl">
                    <p className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">{row.project_name}</p>
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      <span className="sr-only">Period: </span>
                      {periodText(row)}
                      {hint && <span className="ml-1 text-gray-400 dark:text-gray-500">· {hint}</span>}
                    </p>
                    {phase === 'active' ? (
                      <p className="text-xs text-gray-700 dark:text-gray-200 truncate" title={row.remaining ? leftoverSplit || undefined : undefined}>
                        {allocation}
                        {row.remaining && ` · ≈ ${fmtDays(leftoverTotal)} d/wk on this date`}
                        {row.note && <span className="ml-1 text-gray-400 dark:text-gray-500">“{row.note}”</span>}
                      </p>
                    ) : (
                      <p className="text-xs text-gray-400 dark:text-gray-500 truncate">
                        {phase === 'upcoming'
                          ? `Not assigned yet on this date · from ${fmtStart(row.active_from)}: ${allocation}`
                          : `Ended on ${fmtDate(row.active_to)} · last: ${allocation}`}
                      </p>
                    )}
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      conversion{' '}
                      {row.available_source === 'factor'
                        ? `${row.units_per_pd} ${row.effort_unit} per PD`
                        : `— Available typed by hand (${row.effort_unit})`}
                    </p>
                    {(row.is_default || (row.area_paths ?? []).length > 0) && (
                      <p className="text-xs text-gray-500 dark:text-gray-400 truncate" title={(row.area_paths ?? []).join('\n') || undefined}>
                        owns{' '}
                        {[
                          ...(row.is_default ? ['everything unclaimed (default team)'] : []),
                          ...((row.area_paths ?? []).length > 0 ? [(row.area_paths ?? []).join(', ')] : []),
                        ].join(' · ')}
                      </p>
                    )}
                  </div>

                  <StalenessBadge status={statusFor(statuses, row.project_id, teamId)} />

                  <div className="flex items-center gap-3 shrink-0">
                    <button
                      type="button"
                      onClick={() => setOpen({ kind: 'versions', row })}
                      aria-label={`Versions of ${row.project_name}`}
                      className="text-xs text-blue-500 hover:text-blue-700"
                    >
                      Versions ({row.allocation_count ?? 1})
                    </button>
                    {canEdit && (
                      <>
                        <button
                          type="button"
                          onClick={() => setOpen({ kind: 'edit', row })}
                          aria-label={`Edit ${row.project_name}`}
                          className="text-xs text-blue-500 hover:text-blue-700"
                        >
                          Edit
                        </button>
                        <ActionsMenu label={`Actions for ${row.project_name}`} actions={menu(row)} />
                      </>
                    )}
                  </div>
                </li>
              )
            })}
            {loadGroups.length > 0 && (
              <li className="px-4 py-2 flex items-start justify-between gap-4 bg-band/30">
                <span className="text-xs text-gray-500 dark:text-gray-400">Load on {fmtDate(asOf)}</span>
                <span className="text-xs text-right space-y-0.5">
                  {loadGroups.map((group) => (
                    <span
                      key={group.sharePct}
                      className={`block font-medium ${
                        group.sharePct > 100
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-gray-600 dark:text-gray-300'
                      }`}
                    >
                      {group.sharePct}%
                      {loadGroups.length > 1 && (
                        <span className="font-normal text-gray-500 dark:text-gray-400">
                          {' '}— {group.names.join(', ')}
                        </span>
                      )}
                    </span>
                  ))}
                </span>
              </li>
            )}
          </ul>
        </>
      )}

      <AssignProjectModal open={assigning} teamId={teamId} assigned={rows} onClose={() => setAssigning(false)} />

      {pushing && (
        <PushProjectsModal
          open
          teamId={teamId}
          teamName={teamName}
          assignments={rows}
          onClose={() => setPushing(false)}
        />
      )}

      {open?.kind === 'edit' && current && (
        <EditAssignmentModal open teamId={teamId} assignment={current} assigned={rows} onClose={() => setOpen(null)} />
      )}

      {open?.kind === 'versions' && current && (
        <AllocationVersionsDrawer
          open
          teamId={teamId}
          assignment={current}
          assigned={rows}
          asOf={asOf}
          onShow={setAsOf}
          onClose={() => setOpen(null)}
        />
      )}

      {open?.kind === 'period' && current && (
        <ChangePeriodDialog open teamId={teamId} assignment={current} onClose={() => setOpen(null)} />
      )}

      {open?.kind === 'continue' && current && (
        <EndAndContinueDialog
          open
          teamId={teamId}
          assignment={current}
          assigned={rows}
          asOf={asOf}
          onClose={() => setOpen(null)}
        />
      )}

      {open?.kind === 'remove' && current && (
        <ConfirmDialog
          open
          destructive
          title={`Remove ${current.project_name} and its whole history?`}
          description={
            'This deletes the assignment with its period and every allocation version — use it for an ' +
            'assignment entered by mistake. To stop serving the project from a date, use Change period… ' +
            'instead. Where other teams serve the project too, this team’s Available leaves its sprints; ' +
            'a project left with no team keeps the Available it holds now. ' +
            (removalLines.length > 0 ? `${removalLines.join(' ')} ` : '') +
            'This can’t be undone.'
          }
          confirmLabel="Remove"
          error={removeError}
          confirmDisabled={unassign.isPending}
          onConfirm={confirmRemove}
          onCancel={() => setOpen(null)}
        />
      )}
    </div>
  )
}

const MONTHS = 12
const BEFORE = 3

/**
 * A year around the as-of date, one bar per project over its period: what is
 * served when, at a glance. Decorative — the rows below say the same in words.
 */
function Timeline({ rows, asOf }: { readonly rows: readonly TeamAssignment[]; readonly asOf: string }) {
  const [year, month] = asOf.split('-').map(Number)
  const start = Date.UTC(year, month - 1 - BEFORE, 1)
  const end = Date.UTC(year, month - 1 - BEFORE + MONTHS, 1)
  const span = end - start
  const at = (iso: string) => Math.min(1, Math.max(0, (Date.parse(iso) - start) / span))
  const months = Array.from({ length: MONTHS }, (_, i) => {
    const d = new Date(Date.UTC(year, month - 1 - BEFORE + i, 1))
    return d.toLocaleString('en', { month: 'short', timeZone: 'UTC' })
  })
  const marker = at(asOf)

  return (
    <div aria-hidden="true" className="max-w-3xl bg-canvas shadow-soft rounded-xl px-4 py-3 text-[10px] text-gray-400 dark:text-gray-500">
      <div className="ml-24 grid" style={{ gridTemplateColumns: `repeat(${MONTHS}, 1fr)` }}>
        {months.map((label, i) => <span key={i}>{label}</span>)}
      </div>
      {rows.map((row) => {
        const left = row.active_from ? at(row.active_from) : 0
        const right = row.active_to ? at(row.active_to) : 1
        return (
          <div key={row.project_id} className="flex items-center gap-2 mt-1">
            <span className="shrink-0 truncate text-gray-600 dark:text-gray-300" style={{ width: '5.5rem' }}>
              {row.project_name}
            </span>
            <div className="relative flex-1 h-3 rounded-sm bg-band/40">
              {right > left && (
                <div
                  className="absolute top-0 h-3 rounded-sm bg-blue-200 dark:bg-blue-900/60"
                  style={{ left: `${left * 100}%`, width: `${(right - left) * 100}%` }}
                  title={periodText(row)}
                />
              )}
              <div className="absolute -top-0.5 h-4 w-px bg-blue-600" style={{ left: `${marker * 100}%` }} />
            </div>
          </div>
        )
      })}
    </div>
  )
}
