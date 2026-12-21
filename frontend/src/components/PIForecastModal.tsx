import { Fragment, useState, type ReactNode } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { Link } from 'react-router'
import { usePIForecast, useSavePIPlan } from '@/hooks/usePIForecast'
import { useIncrementTerm } from '@/hooks/useIncrementTerm'
import type { IncrementTerm } from '@/utils/incrementTerm'
import { paths } from '@/routes/paths'
import { toast } from '@/stores/toastStore'
import type { PIForecast, PIForecastTeam, PIForecastTeamSprint } from '@/types'
import { fmtDate, fmtDateTime } from '@/utils/dates'
import { fmtFactor, fmtPd, fmtPercent, fmtWhole } from '@/utils/format'
import {
  barMode,
  change,
  forTeam,
  liveTotals,
  load,
  planningBlock,
  shareRange,
  shareText,
  sumKnown,
  type PlanningBlock,
} from '@/utils/piForecast'
import { sprintDateRange, sprintLabel } from '@/utils/sprintLabels'

interface Props {
  readonly open: boolean
  readonly piId: string
  readonly projectId: string
  readonly piName: string
  /** Holding the edit lock on this PI: *Save plan again* shows on a PI in progress. */
  readonly canEdit: boolean
  /** Opens the Export PNG dialog on the Forecast layout (spec/png-export.md §4). */
  readonly onExportPng: () => void
  readonly onClose: () => void
}

const DASH = <span className="text-gray-300 dark:text-gray-600">—</span>
const CHART_HEIGHT = 180
/** The Show switch's value for the project as a whole. */
const ALL_TEAMS = 'all'
const STATUS_LABEL = { closed: 'Closed', running: 'Running', future: 'Not started' } as const
const STATUS_CLASS = {
  closed: 'text-green-700 dark:text-green-400',
  running: 'text-blue-700 dark:text-blue-400',
  future: 'text-gray-500 dark:text-gray-400',
} as const
const OVER = 'rounded-sm px-1 font-semibold text-orange-800 bg-orange-100 dark:text-orange-200 dark:bg-orange-900/40'
const UNCOMMITTED_FILL = 'repeating-linear-gradient(45deg,#fb923c 0 3px,#fed7aa 3px 6px)'

const num = (value: number | null | undefined, format: (v: number) => string): ReactNode =>
  value === null || value === undefined ? DASH : format(value)

/** `+2` / `−3` beside a live figure: its change since the plan was saved. */
function Change({ value, format }: { readonly value: number | null; readonly format: (v: number) => string }) {
  if (value === null) return null
  const up = value > 0
  return (
    <span
      className={`ml-1 text-[11px] font-semibold ${up ? 'text-green-700 dark:text-green-400' : 'text-orange-700 dark:text-orange-400'}`}
      aria-label={`${up ? 'up' : 'down'} ${format(Math.abs(value))} since the plan was saved`}
    >
      {up ? '+' : '−'}{format(Math.abs(value))}
    </span>
  )
}

function Tag({ tone, children }: { readonly tone: 'blue' | 'green' | 'gray'; readonly children: ReactNode }) {
  const tones = {
    blue: 'text-blue-900 bg-blue-100 dark:text-blue-200 dark:bg-blue-900/40',
    green: 'text-green-800 bg-green-100 dark:text-green-200 dark:bg-green-900/40',
    gray: 'text-gray-600 bg-gray-100 dark:text-gray-300 dark:bg-gray-700',
  }
  return <span className={`ml-2 rounded-sm px-1.5 py-px text-[11px] font-medium normal-case tracking-normal ${tones[tone]}`}>{children}</span>
}

const CELL = 'px-3 py-1.5 text-right text-[13px] tabular-nums'
const PI_CELL = `${CELL} bg-gray-50 dark:bg-gray-800/60 border-l border-gray-200 dark:border-gray-700`
const ROW_HEAD = 'px-3 py-1.5 pl-6 text-left text-[13px] font-normal text-gray-600 dark:text-gray-300 whitespace-nowrap'
const ROW_HEAD_STRONG = 'px-3 py-1.5 pl-6 text-left text-[13px] font-semibold text-gray-900 dark:text-gray-100 whitespace-nowrap'

function BlockHeader({ span, title, children }: { readonly span: number; readonly title: string; readonly children?: ReactNode }) {
  return (
    <tr>
      <th
        colSpan={span}
        scope="rowgroup"
        className="px-3 pt-3 pb-1 text-left text-[11px] font-semibold uppercase tracking-wider text-gray-600 dark:text-gray-300 border-t border-gray-200 dark:border-gray-700"
      >
        {title}
        {children}
      </th>
    </tr>
  )
}

interface RowProps {
  readonly label: string
  readonly strong?: boolean
  readonly cells: readonly ReactNode[]
  readonly total: ReactNode
  readonly swatch?: string
}

function Row({ label, strong, cells, total, swatch }: RowProps) {
  const weight = strong ? ' font-semibold' : ''
  return (
    <tr>
      <th scope="row" className={strong ? ROW_HEAD_STRONG : ROW_HEAD}>
        {swatch && <span aria-hidden="true" className="mr-1.5 inline-block h-2 w-2 rounded-xs" style={{ background: swatch }} />}
        {label}
      </th>
      {cells.map((cell, index) => (
        // Positional over the PI's sprints, which never reorder.
        <td key={index} className={CELL + weight}>{cell}</td>
      ))}
      <td className={PI_CELL + weight}>{total}</td>
    </tr>
  )
}

/** A team's share, available and forecast rows, with or without the change since the save. */
function TeamRows({
  figures, unit, saved, teamName,
}: {
  readonly figures: readonly (PIForecastTeamSprint | null)[]
  readonly unit: string
  /** Names the rows, where several teams' rows share one block. */
  readonly teamName?: string
  /** The saved figures to show the change against; absent in the PI Planning block. */
  readonly saved?: readonly (PIForecastTeamSprint | null)[]
}) {
  const available = sumKnown(figures.map((f) => f?.available_pd))
  const forecast = sumKnown(figures.map((f) => f?.forecast))
  const savedAvailable = saved ? sumKnown(saved.map((f) => f?.available_pd)) : null
  const savedForecast = saved ? sumKnown(saved.map((f) => f?.forecast)) : null
  const named = (label: string) => (teamName ? `${teamName} · ${label}` : label)
  return (
    <>
      <Row
        label={named('Share of team [%]')}
        cells={figures.map((f, i) => {
          const text = shareText(f)
          if (text === null) return DASH
          const before = saved ? shareText(saved[i]) : null
          const changed = saved && before !== null && before !== text
          return <span key={i} title={changed ? `Saved: ${before}` : undefined} className={changed ? OVER : undefined}>{text}</span>
        })}
        total={shareRange(figures) ?? DASH}
      />
      <Row
        label={named('Available [PD]')}
        cells={figures.map((f, i) => (
          <Fragment key={i}>
            {num(f?.available_pd, fmtPd)}
            {saved && <Change value={change(f?.available_pd, saved[i]?.available_pd, 1)} format={fmtPd} />}
          </Fragment>
        ))}
        total={<>{num(available, fmtPd)}{saved && <Change value={change(available, savedAvailable, 1)} format={fmtPd} />}</>}
      />
      <Row
        label={named(`Forecast [${unit}]`)}
        strong={!!saved}
        cells={figures.map((f, i) => (
          <Fragment key={i}>
            {num(f?.forecast, fmtWhole)}
            {saved && <Change value={change(f?.forecast, saved[i]?.forecast, 0)} format={fmtWhole} />}
          </Fragment>
        ))}
        total={<>{num(forecast, fmtWhole)}{saved && <Change value={change(forecast, savedForecast, 0)} format={fmtWhole} />}</>}
      />
    </>
  )
}

function planningTag(data: PIForecast, block: PlanningBlock, t: IncrementTerm): ReactNode {
  if (block.source === 'none') return <Tag tone="gray">No plan saved</Tag>
  if (block.source === 'live') {
    return <Tag tone="gray">{data.pi_state === 'draft' ? `Live · saved when the ${t.one} starts` : 'Live · no plan saved'}</Tag>
  }
  const baseline = data.baseline
  if (!baseline) return null
  const how = baseline.trigger === 'pi_started' ? `${t.One} started` : 'saved again'
  const changed = sprintsChangedNote(baseline.sprints_added ?? 0, baseline.sprints_removed ?? 0)
  return (
    <>
      <Tag tone="green">
        Saved {fmtDate(baseline.saved_at)} · {how}{baseline.saved_by ? ` · by ${baseline.saved_by}` : ''}
      </Tag>
      {changed && <span className="ml-2"><Tag tone="gray">{changed}</Tag></span>}
    </>
  )
}

/**
 * Why the saved plan has gaps: sprints added since it was saved are not in it,
 * and sprints removed since are gone from it (plan-sprint-cadence.md, D3).
 */
export function sprintsChangedNote(added: number, removed: number): string | null {
  const parts: string[] = []
  if (added > 0) parts.push(`${added} sprint${added === 1 ? '' : 's'} added since, not in the plan`)
  if (removed > 0) parts.push(`${removed} sprint${removed === 1 ? '' : 's'} removed since`)
  return parts.length > 0 ? parts.join(' · ') : null
}

/** One bar per sprint: planned until it closes, then achieved, against the forecast line. */
function Chart({ data, block }: { readonly data: PIForecast; readonly block: PlanningBlock }) {
  const live = liveTotals(data)
  const saved = block.source === 'saved' ? block.forecast : null
  const heights = data.sprints.flatMap((_, i) => [
    data.plan[i] ?? 0,
    data.achieved[i]?.achieved ?? 0,
    live.forecast[i] ?? 0,
    saved?.[i] ?? 0,
  ])
  const top = Math.max(1, ...heights) * 1.1
  const px = (value: number) => Math.round((value / top) * CHART_HEIGHT)

  return (
    <tr aria-hidden="true">
      <td />
      {data.sprints.map((sprint, i) => {
        const forecast = live.forecast[i]
        const savedForecast = saved?.[i] ?? null
        const plan = data.plan[i]
        const done = data.achieved[i]
        return (
          <td key={sprint.sprint_id} className="px-3 pb-1">
            <div className="relative flex flex-col-reverse items-center border-b border-gray-300 dark:border-gray-600" style={{ height: CHART_HEIGHT }}>
              {barMode(sprint.status) === 'achieved' ? (
                <>
                  <div data-bar="committed" className="w-[55%] rounded-b-sm bg-blue-700" style={{ height: px(done?.committed ?? 0) }} />
                  <div data-bar="uncommitted" className="w-[55%] rounded-t-sm" style={{ height: px(done?.uncommitted ?? 0), background: UNCOMMITTED_FILL }} />
                </>
              ) : (
                plan !== null && plan !== undefined && plan > 0 && (
                  <div
                    data-bar="planned"
                    data-over={forecast !== null && plan > forecast ? 'true' : undefined}
                    className={`w-[55%] rounded-t-sm border-[1.5px] border-dashed ${
                      forecast !== null && plan > forecast
                        ? 'border-orange-600 bg-orange-100 dark:bg-orange-900/40'
                        : 'border-blue-700 bg-blue-100 dark:bg-blue-900/40'
                    }`}
                    style={{ height: px(plan) }}
                  />
                )
              )}
              {savedForecast !== null && forecast !== null && change(forecast, savedForecast, 0) !== null && (
                <div className="absolute left-2 right-2 border-t-2 border-dotted border-gray-500" style={{ bottom: px(savedForecast) }} />
              )}
              {forecast !== null && (
                <>
                  <div className="absolute left-2 right-2 border-t-[3px] border-gray-900 dark:border-gray-100" style={{ bottom: px(forecast) }} />
                  <div className="absolute right-0 text-xs font-semibold text-gray-900 dark:text-gray-100" style={{ bottom: px(forecast) + 4 }}>
                    {fmtWhole(forecast)}
                  </div>
                </>
              )}
            </div>
          </td>
        )
      })}
      <td className="bg-gray-50 dark:bg-gray-800/60 border-l border-gray-200 dark:border-gray-700" />
    </tr>
  )
}

/** For every role: exporting reads, it never writes. */
function ExportPngButton({ onClick }: { readonly onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="self-start rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 px-2.5 py-1 text-xs text-gray-700 dark:text-gray-200 hover:border-gray-400"
    >
      Export PNG…
    </button>
  )
}

/**
 * Whose figures the modal shows, on a project several teams serve (ADR 0028).
 *
 * **All teams** is the project: every team's forecast summed, against everything
 * placed. **One team** is that team's forecast against the items it owns.
 */
function ShowSwitch({
  teams, show, onShow,
}: {
  readonly teams: readonly PIForecastTeam[]
  readonly show: string
  readonly onShow: (show: string) => void
}) {
  const option = 'flex items-center gap-2 text-sm text-gray-700 dark:text-gray-200'
  return (
    <fieldset>
      <legend className="text-[11px] font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Show</legend>
      <div className="mt-1 flex flex-col gap-1">
        <label className={option}>
          <input type="radio" name="forecast-show" checked={show === ALL_TEAMS} onChange={() => onShow(ALL_TEAMS)} />
          All teams
        </label>
        {teams.map((team) => (
          <label key={team.team_id} className={option}>
            <input type="radio" name="forecast-show" checked={show === team.team_id} onChange={() => onShow(team.team_id)} />
            <span className="truncate">{team.team_name}</span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}

function SidePanel({
  data, block, team, allTeams, show, onShow, t, onExportPng,
}: {
  readonly data: PIForecast
  readonly block: PlanningBlock
  readonly t: IncrementTerm
  /** The one team shown; undefined for All teams, and for a project no team serves. */
  readonly team: PIForecastTeam | undefined
  /** Every team serving the project, whatever is shown: the switch lists them. */
  readonly allTeams: readonly PIForecastTeam[]
  readonly show: string
  readonly onShow: (show: string) => void
  readonly onExportPng: () => void
}) {
  const unit = data.effort_unit
  const live = liveTotals(data)
  const forecast = sumKnown(live.forecast)
  const available = sumKnown(live.available)
  const planned = sumKnown(data.plan)
  const room = forecast !== null ? forecast - (planned ?? 0) : null
  const basis = team?.basis

  if (allTeams.length === 0) {
    return (
      <aside className="w-64 shrink-0 p-5 border-r border-gray-200 dark:border-gray-700 flex flex-col gap-4 text-sm text-gray-600 dark:text-gray-300">
        <p>No team serves this project, so there is no forecast. Plan and Done still read from the board.</p>
        <div className="mt-auto">
          <ExportPngButton onClick={onExportPng} />
        </div>
      </aside>
    )
  }

  return (
    <aside className="w-64 shrink-0 p-5 border-r border-gray-200 dark:border-gray-700 flex flex-col gap-4">
      {allTeams.length > 1 && <ShowSwitch teams={allTeams} show={show} onShow={onShow} />}
      <div>
        <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100">{team ? team.team_name : 'All teams'}</h3>
        <p className="text-xs text-gray-500 dark:text-gray-400">
          {team ? `${shareRange(team.live) ?? '—'}% of the team` : `${allTeams.length} teams`} · unit {unit}
        </p>
      </div>
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">{t.One} forecast</p>
        <p className="text-3xl font-bold text-gray-900 dark:text-gray-100">
          {num(forecast, fmtWhole)} <span className="text-sm font-medium text-gray-500">{unit}</span>
        </p>
        <p className="text-xs text-gray-600 dark:text-gray-300">from {num(available, fmtPd)} PD available</p>
        {block.source === 'saved' && (
          <p className="text-xs text-gray-500 dark:text-gray-400">
            {num(sumKnown(block.forecast), fmtWhole)} {unit} from {num(sumKnown(block.available), fmtPd)} PD when saved
          </p>
        )}
      </div>
      <dl className="grid grid-cols-[1fr_auto] gap-y-1 text-sm">
        <dt className="text-gray-600 dark:text-gray-300">Planned</dt>
        <dd className="font-semibold">{planned === null ? DASH : `${fmtWhole(planned)} ${unit}`}</dd>
        <dt className="text-gray-600 dark:text-gray-300">{room !== null && room < 0 ? 'Over the forecast' : `Room left in ${t.one}`}</dt>
        <dd className={`font-bold ${room !== null && room < 0 ? 'text-orange-700 dark:text-orange-400' : 'text-green-700 dark:text-green-400'}`}>
          {room === null ? DASH : `${fmtWhole(Math.abs(room))} ${unit}`}
        </dd>
      </dl>
      {!team && (
        <div className="rounded-lg bg-blue-50 dark:bg-blue-900/30 p-3 text-xs leading-relaxed text-blue-900 dark:text-blue-200">
          <b>Basis</b> · each team’s own
          <ul className="mt-1 space-y-0.5">
            {allTeams.map((each) => (
              <li key={each.team_id} className="flex justify-between gap-2">
                <span className="truncate">{each.team_name}</span>
                <span className="shrink-0 font-semibold">
                  {each.basis && each.basis.planning_factor !== null
                    ? `${fmtFactor(each.basis.planning_factor)} ${unit}/PD`
                    : 'not measured'}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {team && (
      <div className="rounded-lg bg-blue-50 dark:bg-blue-900/30 p-3 text-xs leading-relaxed text-blue-900 dark:text-blue-200">
        <b>Basis</b> · forecast window {team.forecast_sprints} sprint{team.forecast_sprints === 1 ? '' : 's'}
        <br />
        {basis && basis.planning_factor !== null ? (
          <>
            Ø {num(basis.avg_capacity, fmtPd)} PD → Ø {num(basis.avg_velocity, fmtWhole)} {unit} ={' '}
            <b>{fmtFactor(basis.planning_factor)} {unit}/PD</b>
          </>
        ) : (
          'No closed sprint measured yet.'
        )}
        <div className="mt-2">
          <Link
            to={paths.team(team.team_id, 'achievement')}
            className="inline-block rounded-md border border-blue-300 bg-white dark:bg-gray-800 px-2.5 py-1 text-blue-700 dark:text-blue-300"
          >
            Change window
          </Link>
        </div>
      </div>
      )}
      <div className="mt-auto flex flex-col gap-2">
        <ExportPngButton onClick={onExportPng} />
        {team && (
          <Link to={paths.team(team.team_id, 'capacity')} className="text-xs text-blue-700 hover:text-blue-900 dark:text-blue-400">
            Team Capacity
          </Link>
        )}
      </div>
    </aside>
  )
}

function ForecastTable({
  data, block, piName, t, canSave, saving, onSave,
}: {
  readonly data: PIForecast
  readonly block: PlanningBlock
  readonly t: IncrementTerm
  readonly piName: string
  readonly canSave: boolean
  readonly saving: boolean
  readonly onSave: () => void
}) {
  const unit = data.effort_unit
  const span = data.sprints.length + 2
  const saved = block.source === 'saved'
  const savedFor = (teamId: string) => block.teams.find((t) => t.teamId === teamId)?.figures
  const plannedTotal = sumKnown(block.plan)
  const forecastTotal = sumKnown(block.forecast)
  const piLoad = load(plannedTotal, forecastTotal)
  const several = data.teams.length > 1
  const unowned = data.unowned_plan ?? []
  const loadCell = (value: number | null) =>
    value === null ? DASH : <span className={value > 1 ? OVER : undefined}>{fmtPercent(value)}</span>

  return (
    <table className="w-full table-fixed border-collapse" aria-label={`${piName} forecast and plan per sprint`}>
      <colgroup>
        <col className="w-44" />
        {data.sprints.map((s) => <col key={s.sprint_id} />)}
        <col className="w-24" />
      </colgroup>
      <thead>
        <tr>
          <th scope="col" className="px-3 pb-2 text-left text-[11px] font-medium text-gray-500">{piName}</th>
          {data.sprints.map((sprint) => (
            <th key={sprint.sprint_id} scope="col" className="px-3 pb-2 text-left font-normal align-top">
              <span className="block text-sm font-semibold text-gray-900 dark:text-gray-100">{sprintLabel(piName, sprint.sprint_number)}</span>
              <span className="block text-xs text-gray-500 dark:text-gray-400">{sprintDateRange(sprint.start_date, sprint.end_date)}</span>
              <span className={`block mt-1 text-[11px] font-semibold ${STATUS_CLASS[sprint.status]}`}>{STATUS_LABEL[sprint.status]}</span>
            </th>
          ))}
          <th scope="col" className="px-3 pb-2 text-right font-normal align-top bg-gray-50 dark:bg-gray-800/60 border-l border-gray-200 dark:border-gray-700">
            <span className="block text-sm font-semibold text-gray-900 dark:text-gray-100">{t.One}</span>
            <span className="block text-xs text-gray-500">Σ {data.sprints.length} sprints</span>
          </th>
        </tr>
        <Chart data={data} block={block} />
      </thead>

      {data.teams.map((team) => (
        <tbody key={team.team_id}>
          <BlockHeader span={span} title={data.teams.length > 1 ? `Forecast · ${team.team_name}` : 'Forecast'}>
            <Tag tone="blue">{saved ? 'Live · change since the plan was saved' : 'Live'}</Tag>
          </BlockHeader>
          <TeamRows figures={team.live} unit={unit} saved={saved ? savedFor(team.team_id) ?? [] : undefined} />
        </tbody>
      ))}
      {data.teams.length === 0 && (
        <tbody>
          <BlockHeader span={span} title="Forecast"><Tag tone="gray">No team serves this project</Tag></BlockHeader>
        </tbody>
      )}

      <tbody>
        <BlockHeader span={span} title={`${t.One} Planning`}>
          {planningTag(data, block, t)}
          {canSave && (
            <button
              type="button"
              onClick={onSave}
              disabled={saving}
              className="ml-2 rounded-sm border border-blue-300 bg-white dark:bg-gray-800 px-2 py-px text-[11px] font-medium normal-case tracking-normal text-blue-700 dark:text-blue-300 disabled:opacity-40"
            >
              {saving ? 'Saving…' : data.baseline ? 'Save plan again' : 'Save plan'}
            </button>
          )}
        </BlockHeader>
        {block.teams.map((team) => (
          <TeamRows
            key={team.teamId}
            figures={team.figures}
            unit={unit}
            teamName={several ? team.teamName : undefined}
          />
        ))}
        <Row
          label={`Plan [${unit}]`}
          strong
          cells={block.plan.map((value) => num(value, fmtWhole))}
          total={num(plannedTotal, fmtWhole)}
        />
        {/* Whose plan it is: each team's own items, and what no team owns. */}
        {several && block.teams.filter((team) => team.plan.length > 0).map((team) => (
          <Row
            key={team.teamId}
            label={`· ${team.teamName}`}
            cells={block.plan.map((_, i) => num(team.plan[i], fmtWhole))}
            total={num(sumKnown(team.plan), fmtWhole)}
          />
        ))}
        {several && block.source === 'live' && sumKnown(unowned) !== null && (
          <Row
            label="· No team"
            cells={block.plan.map((_, i) => num(unowned[i], fmtWhole))}
            total={num(sumKnown(unowned), fmtWhole)}
          />
        )}
        <Row
          label="Load [%]"
          cells={block.plan.map((value, i) => loadCell(load(value, block.forecast[i])))}
          total={loadCell(piLoad)}
        />
      </tbody>

      <tbody>
        <BlockHeader span={span} title="Done">
          <Tag tone="blue">
            {data.last_csv_import_at ? `Live · last CSV import ${fmtDateTime(data.last_csv_import_at)}` : 'Live · no CSV import yet'}
          </Tag>
        </BlockHeader>
        <Row
          label={`Achieved [${unit}]`}
          strong
          cells={data.achieved.map((a) => num(a?.achieved, fmtWhole))}
          total={num(sumKnown(data.achieved.map((a) => a?.achieved)), fmtWhole)}
        />
        {several && data.teams.filter((team) => (team.achieved ?? []).length > 0).map((team) => (
          <Row
            key={team.team_id}
            label={`· ${team.team_name}`}
            cells={data.achieved.map((_, i) => num(team.achieved?.[i]?.achieved, fmtWhole))}
            total={num(sumKnown((team.achieved ?? []).map((a) => a?.achieved)), fmtWhole)}
          />
        ))}
        <Row
          label={`Committed [${unit}]`}
          swatch="#1d4ed8"
          cells={data.achieved.map((a) => num(a?.committed, fmtWhole))}
          total={num(sumKnown(data.achieved.map((a) => a?.committed)), fmtWhole)}
        />
        <Row
          label={`Uncommitted [${unit}]`}
          swatch="#fb923c"
          cells={data.achieved.map((a) => num(a?.uncommitted, fmtWhole))}
          total={num(sumKnown(data.achieved.map((a) => a?.uncommitted)), fmtWhole)}
        />
      </tbody>
    </table>
  )
}

function Legend() {
  const item = 'flex items-center gap-1.5'
  return (
    <div className="flex flex-wrap gap-4 text-xs text-gray-600 dark:text-gray-300">
      <span className={item}><span className="h-3 w-3 rounded-xs border-[1.5px] border-dashed border-blue-700 bg-blue-100 dark:bg-blue-900/40" />Planned</span>
      <span className={item}><span className="h-3 w-3 rounded-xs bg-blue-700" />Done committed</span>
      <span className={item}><span className="h-3 w-3 rounded-xs" style={{ background: UNCOMMITTED_FILL }} />Done uncommitted</span>
      <span className={item}><span className="w-4 border-t-[3px] border-gray-900 dark:border-gray-100" />Forecast</span>
      <span className={item}><span className="w-4 border-t-2 border-dotted border-gray-500" />Forecast when saved</span>
    </div>
  )
}

/**
 * The PI forecast modal (spec/pi-plan-baseline.md §2, design B1a).
 *
 * Three blocks under one chart: the live Forecast, with its change since the plan
 * was saved; the PI Planning block, saved once the PI started (live while it is a
 * draft); and the live Done block, filled sprint by sprint by the CSV import.
 * Every role opens it; only *Save plan again* needs the edit lock.
 */
export function PIForecastModal({ open, piId, projectId, piName, canEdit, onExportPng, onClose }: Props) {
  const { data: project, isLoading, isError } = usePIForecast(piId, open)
  const save = useSavePIPlan(piId, projectId)
  const t = useIncrementTerm(projectId)
  // Whose figures: the project's, or one team's. A team that left falls back to all.
  const [show, setShow] = useState(ALL_TEAMS)
  const allTeams = project?.teams ?? []
  const shown = allTeams.length > 1 ? allTeams.find((team) => team.team_id === show) : allTeams[0]
  const data = project && shown && allTeams.length > 1 ? forTeam(project, shown.team_id) : project
  const block = data ? planningBlock(data) : null
  const canSave = canEdit && project?.pi_state === 'in_progress'

  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) onClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/30 z-40" />
        <Dialog.Content className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 bg-white dark:bg-gray-900 rounded-lg shadow-xl p-6 w-[min(1280px,calc(100vw-2rem))] max-h-[92vh] overflow-y-auto">
          <div className="flex items-start justify-between gap-4 mb-4">
            <div>
              <Dialog.Title className="text-base font-semibold text-gray-900 dark:text-gray-100">
                {piName}: forecast vs plan
              </Dialog.Title>
              <Dialog.Description className="text-xs text-gray-500 dark:text-gray-400 max-w-3xl">
                A sprint that is not over shows its planned effort against the forecast; a closed sprint shows what was
                done, committed and uncommitted. The {t.One} column sums each row; its Done figures count closed sprints only.
              </Dialog.Description>
            </div>
            <Dialog.Close className="text-sm text-gray-500 hover:text-gray-800 dark:hover:text-gray-200" aria-label="Close">
              ✕
            </Dialog.Close>
          </div>

          {isLoading && <p className="text-sm text-gray-400">Computing the forecast…</p>}
          {isError && <p role="alert" className="text-sm text-red-600">The forecast could not be loaded. Try again in a moment.</p>}
          {data && block && (
            <div className="space-y-3">
              <Legend />
              <section className="flex border border-gray-200 dark:border-gray-700 rounded-xl overflow-hidden">
                <SidePanel
                  data={data}
                  block={block}
                  team={shown}
                  allTeams={allTeams}
                  show={shown && allTeams.length > 1 ? shown.team_id : ALL_TEAMS}
                  onShow={setShow}
                  t={t}
                  onExportPng={onExportPng}
                />
                <div className="flex-1 min-w-0 p-5 overflow-x-auto">
                  <ForecastTable
                    data={data}
                    block={block}
                    piName={piName}
                    t={t}
                    canSave={canSave}
                    saving={save.isPending}
                    onSave={() => save.mutate(undefined, {
                      onSuccess: () => toast.success(`Saved the plan of ${piName}`),
                      onError: () => toast.error('The plan could not be saved'),
                    })}
                  />
                </div>
              </section>
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
