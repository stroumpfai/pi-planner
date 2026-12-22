import { Fragment, useMemo, useState } from 'react'
import { Link } from 'react-router'
import { useDiscardGuard } from '@/hooks/useDiscardGuard'
import * as Dialog from '@radix-ui/react-dialog'
import { OwnershipFields } from '@/components/OwnershipFields'
import { ResourceAllocationField } from '@/components/ResourceAllocationField'
import { useProjects } from '@/hooks/useProjects'
import { useTeamMembers } from '@/hooks/useTeamMembers'
import { useAssignProject } from '@/hooks/useTeamProjects'
import { useTeamOn, useTeams } from '@/hooks/useTeams'
import { DateInput } from '@/components/DateInput'
import { assignmentErrorCode, sprintConflicts, type SprintConflict } from '@/services/teamProjects'
import { errorDetail } from '@/services/api'
import type { TeamAssignment } from '@/types'
import {
  NEW_ALLOCATION,
  allocationFields,
  remainingOption,
  type Allocation,
} from '@/utils/allocation'
import { activeOn } from '@/utils/assignmentPeriod'
import { fmtDate } from '@/utils/dates'
import { parseAreaPaths } from '@/utils/ownership'
import { paths } from '@/routes/paths'
import { colourCollisions } from '@/utils/teamColorCollisions'
import { todayIso } from '@/utils/workingDays'

const DATE_INPUT =
  'mt-1 block w-full rounded-md border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 shadow-xs focus:border-blue-500 focus:ring-blue-500 sm:text-sm'

interface Props {
  readonly open: boolean
  readonly teamId: string
  readonly assigned: readonly TeamAssignment[]
  readonly onClose: () => void
}

/**
 * Assign a project to this team (teams.md §6.1, §6.3, §6.4).
 *
 * **A period is optional.** Left empty, the team serves the project since ever
 * and open-ended; dated, the project's sprints count only inside it, and the
 * team's calendar is made of the sprints of whichever projects it serves on each
 * date (ADR 0020).
 *
 * **`manual` is the default and changes nothing.** Available stays whatever a
 * human typed; the team's capacity appears beside it as a reference. `factor`
 * makes it derivable — and still writes nothing until someone pushes.
 *
 * **A project can have several teams** (ADR 0028), so a project another team
 * serves is offered like any other. What this team owns there is said with area
 * paths and the default-team box, and previewed before the save (ADR 0027).
 *
 * **A colour shared on the project is said, not refused** (ADR 0029): cards show
 * their owning team by colour, so two teams of one project with the same one are
 * named here, with a way to the other team's page.
 */
export function AssignProjectModal({ open, teamId, assigned, onClose }: Props) {
  const { data: projects } = useProjects()
  const { data: members } = useTeamMembers(teamId)
  const assign = useAssignProject(teamId)

  const [projectId, setProjectId] = useState('')
  const [activeFrom, setActiveFrom] = useState('')
  const [activeTo, setActiveTo] = useState('')
  const [allocation, setAllocation] = useState<Allocation>(NEW_ALLOCATION)
  const [source, setSource] = useState<'manual' | 'factor'>('manual')
  const [unitsPerPd, setUnitsPerPd] = useState('1')
  const [areaPaths, setAreaPaths] = useState('')
  const [isDefault, setIsDefault] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [conflicts, setConflicts] = useState<readonly SprintConflict[]>([])

  // A project this team serves already is left out: a team serves a project once.
  const options = useMemo(() => {
    const taken = new Set(assigned.map((a) => a.project_id))
    return (projects ?? []).filter((p) => !taken.has(p.system_id))
  }, [projects, assigned])

  // What the remaining capacity would take on the day the project starts.
  const startsOn = activeFrom || todayIso()
  const { data: teamOn } = useTeamOn(teamId, open ? startsOn : '')
  const loads = teamOn?.member_loads ?? []
  const remaining = remainingOption(assigned.filter((a) => activeOn(a, startsOn)), loads)
  // Teams of the chosen project that have this team's colour: their cards would look alike.
  const { data: teams } = useTeams()
  const self = teams?.find((t) => t.system_id === teamId)
  const sameColour = colourCollisions(teams ?? [], teamId, self?.color, projectId === '' ? [] : [projectId])

  const backwards = activeFrom !== '' && activeTo !== '' && activeTo < activeFrom

  const close = () => {
    setProjectId('')
    setActiveFrom('')
    setActiveTo('')
    setAllocation(NEW_ALLOCATION)
    setSource('manual')
    setUnitsPerPd('1')
    setAreaPaths('')
    setIsDefault(false)
    setError(null)
    setConflicts([])
    onClose()
  }

  const onSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    setError(null)
    setConflicts([])
    if (projectId === '') {
      setError('Choose a project to assign.')
      return
    }
    if (backwards) {
      setError('The period cannot end before it starts.')
      return
    }
    const nameOf = (id: string) => members?.find((m) => m.system_id === id)?.name ?? 'a member'
    const allocated = allocationFields(allocation, (members ?? []).map((m) => m.system_id), nameOf)
    if (!allocated.ok) {
      setError(allocated.error)
      return
    }
    try {
      await assign.mutateAsync({
        project_id: projectId,
        active_from: activeFrom || null,
        active_to: activeTo || null,
        ...allocated.fields,
        available_source: source,
        units_per_pd: Number(unitsPerPd),
        area_paths: parseAreaPaths(areaPaths),
        // Unticked is "leave it": the first team on a project becomes its default anyway.
        ...(isDefault ? { is_default: true } : {}),
      })
      close()
    } catch (err) {
      const code = assignmentErrorCode(err)
      if (
        code === 'TEAM_ALREADY_ASSIGNED' ||
        code === 'TOO_MANY_TEAMS' ||
        code === 'AREA_PATH_TAKEN' ||
        code === 'PROJECT_LIMIT_REACHED' ||
        code === 'REMAINING_TAKEN' ||
        code === 'SPRINT_DATES_MISALIGNED' ||
        code === 'PERIOD_ENDS_BEFORE_START'
      ) {
        setError(errorDetail(err)?.message ?? 'That project cannot be assigned.')
        // Retrying cannot fix misalignment, so name the sprints that have to move.
        setConflicts(sprintConflicts(err))
      } else {
        setError('Could not assign the project — please try again.')
      }
    }
  }

  // Esc, an outside click and Cancel ask first when something was entered (UX backlog #6).
  const guard = useDiscardGuard({ open, onClose: close, values: { projectId, activeFrom, activeTo, allocation, source, unitsPerPd, areaPaths, isDefault } })

  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) guard.requestClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/40 z-40" />
        <Dialog.Content {...guard.contentProps}
          aria-describedby={undefined}
          className="fixed z-50 left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 bg-white dark:bg-gray-800 rounded-lg shadow-xl p-6 w-full max-w-md max-h-[90vh] overflow-y-auto"
        >
          <Dialog.Title className="text-base font-semibold text-gray-900 dark:text-gray-100">
            Assign project
          </Dialog.Title>

          <form onSubmit={onSubmit} className="mt-4 space-y-4">
            <div>
              <label htmlFor="assign-project" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                Project <span className="text-red-500">*</span>
              </label>
              <select
                id="assign-project"
                name="project_id"
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="mt-1 block w-full rounded-md border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 shadow-xs focus:border-blue-500 focus:ring-blue-500 sm:text-sm"
              >
                <option value="">Choose a project…</option>
                {options.map((project) => (
                  <option key={project.system_id} value={project.system_id}>{project.name}</option>
                ))}
              </select>
              {self && sameColour.length > 0 && (
                <p role="status" className="mt-1 text-xs text-amber-700 dark:text-amber-400">
                  {self.name} has the same colour as{' '}
                  {sameColour.map((other, i) => (
                    <Fragment key={other.system_id}>
                      {i > 0 && (i === sameColour.length - 1 ? ' and ' : ', ')}
                      {/* A new tab: following it here would drop what the form holds. The link
                          lands on the team's page, so the note says where its colour is set there. */}
                      <Link
                        to={paths.team(other.system_id)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-medium underline hover:no-underline"
                      >
                        {other.name}
                      </Link>
                    </Fragment>
                  ))}{' '}
                  on this project, so their cards will look alike on the board. You can still
                  assign it; a team&rsquo;s colour is changed with Edit team, in its Achievement view.
                </p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="assign-from" className="block text-sm font-medium text-gray-700 dark:text-gray-300">From</label>
                <DateInput id="assign-from" value={activeFrom} onChange={setActiveFrom} className={DATE_INPUT} />
              </div>
              <div>
                <label htmlFor="assign-to" className="block text-sm font-medium text-gray-700 dark:text-gray-300">Until</label>
                <DateInput id="assign-to" value={activeTo} onChange={setActiveTo} className={DATE_INPUT} />
              </div>
              <p className="col-span-2 -mt-2 text-xs text-gray-400 dark:text-gray-500">
                Leave either empty for since ever / open. Outside the period this project&rsquo;s sprints are left alone.
              </p>
            </div>

            <ResourceAllocationField
              teamId={teamId}
              value={allocation}
              onChange={setAllocation}
              remaining={remaining}
            />

            <fieldset>
              <legend className="text-sm font-medium text-gray-700 dark:text-gray-300">Available</legend>
              <label className="mt-2 flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300">
                <input
                  type="radio"
                  name="available_source"
                  value="manual"
                  checked={source === 'manual'}
                  onChange={() => setSource('manual')}
                  className="mt-1"
                />
                <span>
                  Typed by hand
                  <span className="block text-xs text-gray-400 dark:text-gray-500">
                    Nothing changes; the team&rsquo;s capacity is shown beside it as a reference.
                  </span>
                </span>
              </label>
              <label className="mt-2 flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300">
                <input
                  type="radio"
                  name="available_source"
                  value="factor"
                  checked={source === 'factor'}
                  onChange={() => setSource('factor')}
                  className="mt-1"
                />
                <span>
                  Derived from the team
                  <span className="block text-xs text-gray-400 dark:text-gray-500">
                    Still written only by an explicit update, never as a side effect.
                  </span>
                </span>
              </label>
            </fieldset>

            {source === 'factor' && (
              <div>
                <label htmlFor="assign-units" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                  Effort units per person-day
                </label>
                <input
                  id="assign-units"
                  name="units_per_pd"
                  type="number"
                  step="any"
                  value={unitsPerPd}
                  onChange={(e) => setUnitsPerPd(e.target.value)}
                  className="mt-1 block w-32 rounded-md border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 shadow-xs focus:border-blue-500 focus:ring-blue-500 sm:text-sm"
                />
                <p className="mt-1 text-xs text-gray-400 dark:text-gray-500">
                  Yours entirely — the app cannot tell points from hours and does not guess. Set 1.0
                  for a project measured in days. A wrong factor shows up as wrong numbers in the
                  review, before anything is written.
                </p>
              </div>
            )}

            <OwnershipFields
              idPrefix="assign"
              teamId={teamId}
              projectId={projectId}
              areaPaths={areaPaths}
              onAreaPaths={setAreaPaths}
              isDefault={isDefault}
              onDefault={setIsDefault}
            />

            {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
            {conflicts.length > 0 && (
              <ul className="text-xs text-red-600 dark:text-red-400 space-y-1 pl-4 list-disc">
                {conflicts.map((c) => (
                  <li key={`${c.pi_name}-${c.sprint_number}-${c.other_project_id}-${c.other_pi_name}-${c.other_sprint_number}`}>
                    Sprint {c.sprint_number} of {c.pi_name} runs {fmtDate(c.start_date)} to {fmtDate(c.end_date)},
                    but sprint {c.other_sprint_number} of {c.other_project_name}&rsquo;s {c.other_pi_name} runs {fmtDate(c.other_start_date)}{' '}
                    to {fmtDate(c.other_end_date)}.
                  </li>
                ))}
              </ul>
            )}

            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={guard.requestClose}
                className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-md hover:bg-gray-50 dark:hover:bg-gray-600"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={assign.isPending}
                className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md disabled:opacity-50"
              >
                {assign.isPending ? 'Assigning…' : 'Assign project'}
              </button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
      {guard.confirm}
    </Dialog.Root>
  )
}
