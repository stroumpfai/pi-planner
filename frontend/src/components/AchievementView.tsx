import { useCallback, useEffect, useMemo, useState } from 'react'
import { TimelineMinimap } from '@/components/TimelineMinimap'
import { useTeamAchievement } from '@/hooks/useTeamAchievement'
import type { CapacitySprint, ProjectAchievementRow, TeamAchievement } from '@/types'
import { monthlyAchievedPd } from '@/utils/achievementMinimap'
import {
  bestSprintIndex,
  frameMonthFor,
  sprintOffsetFor,
  windowHoldsMonth,
} from '@/utils/capacityMinimap'
import { COMPACT_SELECT } from '@/utils/compactSelect'
import { fmt1, sprintDateRange, sprintLabel } from '@/utils/sprintLabels'
import {
  DEFAULT_STRIP_MONTHS,
  addMonths,
  monthLabel,
  monthOf,
  monthsFrom,
  stripStartFor,
  type YearMonth,
} from '@/utils/timelineMonths'
import { todayIso } from '@/utils/workingDays'
import { formatSharesShown } from '@/utils/shares'

interface Props {
  readonly teamId: string
  /** Send the reader to Projects — where the calendar and every factor are set. */
  readonly onOpenProjects: () => void
  /** Open Edit team, where the forecast window is set. Absent for a reader. */
  readonly onEditTeam?: () => void
}

/** Six columns at a time, exactly as the Capacity view (teams.md §7.0.1). */
const COLUMNS = 6
/** The months the minimap's frame covers — fixed, as in the Capacity view. */
const FRAME_MONTHS = 6
const JUMP_BACK_MONTHS = 12
const JUMP_MONTHS = 36

const DASH = <span className="text-gray-300 dark:text-gray-600">—</span>

/** Points as they are, without float noise: 21 reads "21", 2.5 reads "2.5". */
const fmtPoints = (value: number): string => String(Math.round(value * 100) / 100)
/**
 * Rounded half-up for display only (forecast §3.1). `toFixed` rounds the binary
 * value, so 0.125 could read 0.12; the nudge keeps a written .5 going up.
 */
const halfUp = (decimals: number) => (value: number): string => {
  const scale = 10 ** decimals
  return (Math.round(value * scale + 1e-9) / scale).toFixed(decimals)
}
const fmtPd = halfUp(1)
const fmtWhole = halfUp(0)
const fmtFactor = halfUp(2)
const fmtPercent = (ratio: number): string => `${halfUp(0)(ratio * 100)}%`

const typeLabel = (type: ProjectAchievementRow['item_types_without_done_state'][number]): string => (type === 'bug' ? 'bugs' : 'stories')

/** The sprint running today, if the calendar has one: its Velocity is not final. */
const runningIndex = (sprints: readonly CapacitySprint[], today: string): number =>
  sprints.findIndex((s) => s.start_date !== null && s.end_date !== null && s.start_date <= today && today <= s.end_date)

/**
 * Each row's definition, shown as its hover text: the Brief's field descriptions
 * (spec/achievement-forecast.md §2). One table, so a label and its meaning cannot
 * drift apart between rows.
 */
const definitions = (window: number) => ({
  capacity:
    'Net capacity the project receives in the sprint: the team\'s person-days (working days − public holidays − absences − meetings, × focus) × the project\'s share.',
  effort: 'Estimated effort of the stories and bugs placed in the sprint. Effort = Committed + Uncommitted.',
  committed: 'Effort of the stories flagged Committed (the CSV import\'s Committed column). Bugs are never committed.',
  uncommitted:
    'Uncommitted = Effort − Committed: stories without the Committed flag, including those placed in future sprints, and every bug with an effort.',
  velocity: 'Effort of the stories and bugs completed inside the sprint\'s dates (State category done).',
  avgCapacity: `Average Capacity over the team's forecast window: this sprint and the ${window - 1} before it (${window} sprints, set in Edit team). Future sprints included.`,
  avgVelocity: `Average Velocity over the measured sprints of the forecast window (${window} sprints). A sprint not yet measured (running, future, or Velocity 0) takes the Ø velocity of the sprint before.`,
  predicted:
    'Predicted velocity based on capacity and average velocity. Predicted velocity = Capacity × Planning factor of the sprint before.',
  planningFactor: 'Factor to calculate future velocity for planning. Planning factor = Ø velocity ÷ Ø capacity.',
  available: 'Total available net capacity of the whole team in the sprint.',
  effortPd: 'Total of the Effort rows of all projects, each converted to person-days through its factor (units per PD).',
  achievedPd: 'Total of the Velocity rows of all projects, each converted to person-days through its factor (units per PD).',
  realisedOfEffort: 'How much of the plan got done. Realised of effort = Achieved [PD] ÷ Effort [PD], over all projects.',
  realisedOfAvailable:
    'How close reality is to the factors typed. Realised of available = Achieved [PD] ÷ Available [PD].',
})

type Definitions = ReturnType<typeof definitions>

/**
 * What a team achieved, per sprint (spec/team-achievement.md §5).
 *
 * The Capacity view's counterpart: the same columns from the served projects'
 * calendar, the same minimap, the other half of the question. Per project it
 * reads Capacity, Effort (by placement, split into committed and uncommitted),
 * Velocity (by completion date) and the forecast averaged over the team's
 * window (spec/achievement-forecast.md); the team block converts the factor
 * projects into person-days and sets them against effort and availability.
 *
 * Unknown is never zero here: an undated sprint, a project with no done State, a
 * Committed figure with no matching sprint all read "—".
 */
export function AchievementView({ teamId, onOpenProjects, onEditTeam }: Props) {
  const { data, isLoading, isError } = useTeamAchievement(teamId)
  const [offset, setOffset] = useState(0)

  // Window and minimap state follow the Capacity view one for one (§7.4, §7.6):
  // opening on today, re-anchoring once the sprints arrive, and pinning a month
  // the reader named while the table still reaches it.
  const [minimapStart, setMinimapStart] = useState<YearMonth>(() => monthOf(todayIso()))
  const [stripMonths, setStripMonths] = useState(DEFAULT_STRIP_MONTHS)
  const [named, setNamed] = useState<YearMonth | null>(null)

  const sprints = useMemo(() => data?.sprints ?? [], [data])
  const months = useMemo(() => monthsFrom(minimapStart, stripMonths), [minimapStart, stripMonths])

  // The bars: achieved PD per month, a straddling sprint split by its days (§5.2).
  const density = useMemo(
    () => monthlyAchievedPd(sprints, data?.team.achieved_pd ?? [], months),
    [sprints, data, months],
  )

  const frameStart = useMemo(() => {
    const windowed = sprints.slice(offset, offset + COLUMNS)
    if (named && windowHoldsMonth(windowed, named)) return named
    return frameMonthFor(sprints, offset, monthOf(todayIso()))
  }, [sprints, offset, named])

  const showMonth = useCallback(
    (target: YearMonth) => {
      const index = bestSprintIndex(sprints, target)
      if (index < 0) return
      const next = sprintOffsetFor(index, sprints.length, COLUMNS)
      setOffset(next)
      setNamed(target)
      const anchor = windowHoldsMonth(sprints.slice(next, next + COLUMNS), target)
        ? target
        : frameMonthFor(sprints, next, target)
      setMinimapStart((current) => stripStartFor(current, anchor, stripMonths, FRAME_MONTHS))
    },
    [sprints, stripMonths],
  )

  useEffect(() => {
    setMinimapStart((current) => stripStartFor(current, frameStart, stripMonths, FRAME_MONTHS))
  }, [frameStart, stripMonths])

  if (isLoading) {
    return <p className="p-6 text-sm text-gray-400 dark:text-gray-500">Computing achievement…</p>
  }

  if (isError) {
    return (
      <div className="p-6">
        <div role="alert" className="text-center py-16 text-gray-500 dark:text-gray-400 bg-canvas shadow-soft rounded-xl">
          <p className="text-sm">The achievement report could not be loaded. Try again in a moment.</p>
        </div>
      </div>
    )
  }

  if (!data || !data.has_projects) {
    return (
      <div className="p-6">
        <div className="text-center py-16 text-gray-400 dark:text-gray-500 bg-canvas shadow-soft rounded-xl">
          <p className="text-sm">
            This team serves no project yet, so it has no sprint calendar to measure against. Assign a
            project to give the team a sprint calendar.
          </p>
          <button
            type="button"
            onClick={onOpenProjects}
            className="mt-3 text-sm text-blue-600 hover:text-blue-800 dark:text-blue-400 font-medium"
          >
            Assign a project
          </button>
        </div>
      </div>
    )
  }

  const window = data.sprints.slice(offset, offset + COLUMNS)
  const indices = window.map((_, index) => offset + index)
  const atStart = offset === 0
  const atEnd = offset + COLUMNS >= data.sprints.length
  const running = runningIndex(data.sprints, todayIso())
  const tips = definitions(data.forecast_sprints)

  const excluded = data.projects.filter((p) => !p.in_pd_total)
  const hasTotal = data.projects.some((p) => p.in_pd_total)

  return (
    <div className="p-6 space-y-4">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => {
            setNamed(null)
            setOffset(Math.max(0, offset - COLUMNS))
          }}
          disabled={atStart}
          aria-label="Earlier sprints"
          className="px-3 py-1 text-sm rounded-lg bg-canvas shadow-soft-sm text-gray-600 dark:text-gray-300 disabled:opacity-30 hover:shadow-soft-hover"
        >
          ‹
        </button>
        <button
          type="button"
          onClick={() => {
            setNamed(null)
            setOffset(Math.min(Math.max(0, data.sprints.length - COLUMNS), offset + COLUMNS))
          }}
          disabled={atEnd}
          aria-label="Later sprints"
          className="px-3 py-1 text-sm rounded-lg bg-canvas shadow-soft-sm text-gray-600 dark:text-gray-300 disabled:opacity-30 hover:shadow-soft-hover"
        >
          ›
        </button>
        <p className="text-xs text-gray-400 dark:text-gray-500">
          Velocity counts the effort of stories and bugs completed inside a sprint&rsquo;s dates.
        </p>
        <p className="ml-auto whitespace-nowrap text-xs text-gray-600 dark:text-gray-300">
          Forecast window: <strong>{windowLabel(data.forecast_sprints)}</strong>
          {onEditTeam && (
            <>
              {' · '}
              <button
                type="button"
                onClick={onEditTeam}
                className="text-blue-600 hover:text-blue-800 dark:text-blue-400 font-medium"
              >
                Edit team
              </button>
            </>
          )}
        </p>
      </div>

      {/* The teams.md §7.4 strip a third time: a bar is achieved PD in that month. */}
      <div className="bg-canvas shadow-soft rounded-xl p-4">
        <TimelineMinimap
          windowStart={minimapStart}
          frameStart={frameStart}
          frameMonths={FRAME_MONTHS}
          density={density}
          describeDensity={(value) =>
            value > 0 ? `${fmt1(value)} person-days achieved` : 'nothing achieved'
          }
          onFrameStart={showMonth}
          stripMonths={stripMonths}
          onStripMonths={setStripMonths}
          hint={
            <>
              <p>Achieved</p>
              <p className="text-gray-500 dark:text-gray-400">person-days</p>
            </>
          }
        >
          <label className="flex items-baseline gap-1 text-[11px] text-gray-400 dark:text-gray-500">
            Jump to
            <select
              aria-label="Jump to month"
              value={`${frameStart.year}-${String(frameStart.month).padStart(2, '0')}`}
              onChange={(event) => showMonth(monthOf(`${event.target.value}-01`))}
              className="min-w-0 flex-1 rounded border-0 bg-transparent py-0.5 pl-1 text-[11px] text-gray-600 dark:text-gray-300 hover:bg-band/60 focus:ring-1 focus:ring-blue-500"
              style={COMPACT_SELECT}
            >
              {monthsFrom(addMonths(monthOf(todayIso()), -JUMP_BACK_MONTHS), JUMP_MONTHS).map(
                (month) => (
                  <option
                    key={`${month.year}-${month.month}`}
                    value={`${month.year}-${String(month.month).padStart(2, '0')}`}
                  >
                    {monthLabel(month)}
                  </option>
                ),
              )}
            </select>
          </label>
        </TimelineMinimap>

        <p className="sr-only" aria-live="polite">
          {window.length > 0
            ? `Showing ${window[0].label} to ${window[window.length - 1].label}`
            : 'No sprints to show'}
        </p>
      </div>

      <div className="overflow-x-auto bg-canvas shadow-soft rounded-xl">
        <table className="w-full text-sm" aria-label="Achievement per sprint">
          <thead>
            <tr className="bg-band/40">
              <th scope="col" className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 w-48">
                Project
              </th>
              {window.map((sprint, position) => (
                <th key={sprint.sprint_id} scope="col" className="px-3 py-3 text-left">
                  <span className="block text-xs font-medium text-gray-700 dark:text-gray-200">
                    {sprintLabel(sprint.pi_name, sprint.sprint_number)}
                  </span>
                  <span className="block text-[11px] text-gray-400 dark:text-gray-500">
                    {sprintDateRange(sprint.start_date, sprint.end_date)}
                  </span>
                  {indices[position] === running && (
                    <span className="mt-0.5 inline-block rounded-full bg-amber-100 px-1.5 text-[10px] font-medium text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">
                      running
                    </span>
                  )}
                </th>
              ))}
            </tr>
          </thead>

          {data.projects.map((project) => (
            <ProjectBlock
              key={project.project_id}
              project={project}
              indices={indices}
              window={data.forecast_sprints}
              tips={tips}
            />
          ))}

          {hasTotal && <TeamBlock team={data.team} indices={indices} sprints={data.sprints} tips={tips} />}
        </table>
      </div>

      <Notes
        data={data}
        excluded={excluded}
        hasTotal={hasTotal}
        running={indices.includes(running) ? data.sprints[running] : null}
        onOpenProjects={onOpenProjects}
      />
    </div>
  )
}

/** "remaining capacity" for a project that only ever takes the rest, "share …" otherwise. */
const shareLabel = (shares: string): string =>
  shares === 'remaining' ? 'remaining capacity' : `share ${shares}`

/** "last 5 sprints", or "last sprint" for a window of one. */
const windowLabel = (window: number): string => (window === 1 ? 'last sprint' : `last ${window} sprints`)

interface RowSpec {
  readonly label: string
  readonly tip: string
  readonly values: readonly (number | null)[]
  readonly render: (value: number) => string
  /** A detail row, indented under the row it belongs to. */
  readonly sub?: boolean
  /** A headline figure: Effort, Velocity, Predicted velocity. */
  readonly strong?: boolean
}

const Row = ({ spec, indices, team = false }: { spec: RowSpec; indices: readonly number[]; team?: boolean }) => (
  <tr className={team ? 'bg-band/20' : 'hover:bg-band/20'}>
    <th
      scope="row"
      title={spec.tip}
      className={`${spec.sub ? 'pl-12 font-normal text-gray-500 dark:text-gray-400' : 'pl-8 font-medium text-gray-600 dark:text-gray-300'} pr-4 py-1.5 text-left text-xs cursor-help whitespace-nowrap`}
    >
      {spec.label}
    </th>
    {indices.map((index) => {
      const value = spec.values[index]
      return (
        <td
          key={index}
          className={`px-3 py-1.5 text-xs ${
            spec.strong || team
              ? 'font-medium text-gray-900 dark:text-gray-100'
              : 'text-gray-700 dark:text-gray-200'
          }`}
        >
          {value === null || value === undefined ? DASH : spec.render(value)}
        </td>
      )
    })}
  </tr>
)

interface ProjectBlockProps {
  readonly project: ProjectAchievementRow
  readonly indices: readonly number[]
  /** The team's forecast window, in sprints. */
  readonly window: number
  readonly tips: Definitions
}

/**
 * One project's nine rows, in its own unit (forecast §2): the plan, what
 * happened, and the forecast drawn from them. Always computable, no factor needed.
 */
function ProjectBlock({ project, indices, window, tips }: ProjectBlockProps) {
  const unit = project.effort_unit
  const last = `last ${window}`
  const rows: RowSpec[] = [
    { label: 'Capacity [PD]', tip: tips.capacity, values: project.pd_given, render: fmtPd },
    { label: `Effort [${unit}]`, tip: tips.effort, values: project.effort, render: fmtPoints, strong: true },
    { label: `Committed [${unit}]`, tip: tips.committed, values: project.committed, render: fmtPoints, sub: true },
    { label: `Uncommitted [${unit}]`, tip: tips.uncommitted, values: project.uncommitted, render: fmtPoints, sub: true },
    { label: `Velocity [${unit}]`, tip: tips.velocity, values: project.achieved, render: fmtPoints, strong: true },
    { label: `Ø capacity [PD] · ${last}`, tip: tips.avgCapacity, values: project.avg_capacity, render: fmtPd, sub: true },
    { label: `Ø velocity [${unit}] · ${last}`, tip: tips.avgVelocity, values: project.avg_velocity, render: fmtPd, sub: true },
    {
      label: `Predicted velocity [${unit}]`,
      tip: tips.predicted,
      values: project.predicted_velocity,
      render: fmtWhole,
      sub: true,
      strong: true,
    },
    { label: 'Planning factor', tip: tips.planningFactor, values: project.planning_factor, render: fmtFactor, sub: true },
  ]

  return (
    <tbody aria-label={project.name} className="divide-y divide-white/60 dark:divide-white/5">
      <tr className="bg-band/20">
        <th
          scope="rowgroup"
          colSpan={indices.length + 1}
          className="px-4 pt-4 pb-1.5 text-left text-sm font-semibold text-gray-900 dark:text-gray-100"
        >
          {project.name}
          <span className="ml-3 text-xs font-normal text-gray-500 dark:text-gray-400">
            {shareLabel(formatSharesShown(project.shares_shown, project))}
            {!project.in_pd_total && ' · manual, not in the PD total'}
          </span>
        </th>
      </tr>
      {rows.map((spec) => (
        <Row key={spec.label} spec={spec} indices={indices} />
      ))}
    </tbody>
  )
}

interface TeamBlockProps {
  readonly team: TeamAchievement['team']
  readonly sprints: readonly CapacitySprint[]
  readonly indices: readonly number[]
  readonly tips: Definitions
}

/** The team rows in PD: factor projects converted, set against effort and availability (§3.6). */
function TeamBlock({ team, indices, tips }: TeamBlockProps) {
  const rows: RowSpec[] = [
    { label: 'Available [PD]', tip: tips.available, values: team.available_pd, render: fmtPd },
    { label: 'Effort [PD]', tip: tips.effortPd, values: team.effort_pd, render: fmtPd },
    { label: 'Achieved [PD]', tip: tips.achievedPd, values: team.achieved_pd, render: fmtPd },
    { label: 'Realised of effort [%]', tip: tips.realisedOfEffort, values: team.realised_of_effort, render: fmtPercent },
    { label: 'Realised of available [%]', tip: tips.realisedOfAvailable, values: team.realised, render: fmtPercent },
  ]

  return (
    <tbody aria-label="Team" className="divide-y divide-white/60 dark:divide-white/5">
      <tr className="bg-band/40 border-t-2 border-gray-700 dark:border-gray-300">
        <th
          scope="rowgroup"
          colSpan={indices.length + 1}
          className="px-4 pt-4 pb-1.5 text-left text-sm font-semibold text-gray-900 dark:text-gray-100"
        >
          Team
        </th>
      </tr>
      {rows.map((spec) => (
        <Row key={spec.label} spec={spec} indices={indices} team />
      ))}
    </tbody>
  )
}

interface NotesProps {
  readonly data: TeamAchievement
  readonly excluded: readonly ProjectAchievementRow[]
  readonly hasTotal: boolean
  /** The running sprint, when it is among the shown columns. */
  readonly running: CapacitySprint | null
  readonly onOpenProjects: () => void
}

/**
 * What the table must not hide (§5.5) and why the total is what it is (§5.3).
 * Each line appears only when it has something to say.
 */
function Notes({ data, excluded, hasTotal, running, onOpenProjects }: NotesProps) {
  const outside = data.projects.filter((p) => p.outside_calendar_points > 0)
  const undated = data.projects.filter((p) => p.done_undated_count > 0)
  const noDone = data.projects.filter((p) => p.item_types_without_done_state.length > 0)

  const factorButton = (
    <button
      type="button"
      onClick={onOpenProjects}
      className="ml-1 text-blue-600 hover:text-blue-800 dark:text-blue-400 font-medium"
    >
      Set a factor in Projects
    </button>
  )

  return (
    <div className="space-y-2 text-xs text-gray-500 dark:text-gray-400 px-1">
      {running && (
        <p role="note">
          {sprintLabel(running.pi_name, running.sprint_number)} is running: its Velocity is not final, so it
          stays out of the averages and its Ø velocity is carried over from the sprint before.
        </p>
      )}
      {!hasTotal && data.projects.length > 0 && (
        <p role="note">
          No team total in person-days: every project here is <em>manual</em>, and converting its points
          through a factor nobody set would claim one point is one person-day.
          {factorButton}
        </p>
      )}
      {hasTotal && excluded.length > 0 && (
        <p role="note">
          Not in the PD total: {excluded.map((p) => p.name).join(', ')} — manual, so no factor converts
          its points to person-days. Its own rows and forecast still count.
          {factorButton}
        </p>
      )}

      {outside.length > 0 && (
        <p role="note">
          Outside the calendar:{' '}
          {outside.map((p) => `${fmtPoints(p.outside_calendar_points)} ${p.effort_unit} (${p.name})`).join(', ')}{' '}
          — completed in no sprint, so counted in no column.
        </p>
      )}

      {undated.length > 0 && (
        <p role="note">
          Done but undated:{' '}
          {undated
            .map((p) => `${p.done_undated_count} ${p.done_undated_count === 1 ? 'item' : 'items'} (${p.name})`)
            .join(', ')}
          . A CSV import with a Closed Date, or editing the item, gives them a completion date.
        </p>
      )}

      {noDone.length > 0 && (
        <p role="note">
          No done State:{' '}
          {noDone
            .map((p) => `${p.name} (${p.item_types_without_done_state.map(typeLabel).join(', ')})`)
            .join('; ')}
          . Those rows read — until a State is marked done in Edit Project → Manage States.
        </p>
      )}
    </div>
  )
}
