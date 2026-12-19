import type { ReactNode } from 'react'
import { fmtDate } from '@/utils/dates'
import { todayIso } from '@/utils/workingDays'

/** One sprint whose figure a change moves. */
export interface EffectRow {
  readonly key: string
  readonly label: string
  readonly before: number
  readonly after: number
  /** Its PI is closed: the change restates it, but it is not recomputed. */
  readonly closed: boolean
}

/** What a dated-version change does, in the shape every versioned thing can give. */
export interface Effect {
  readonly changesAnything: boolean
  /** Inclusive. `null` reaches back without limit — the earliest version changed. */
  readonly affectedFrom: string | null
  /** Inclusive. `null` runs on indefinitely. */
  readonly affectedTo: string | null
  /** `false` when there is no sprint calendar to measure the change against. */
  readonly hasCalendar: boolean
  readonly rows: readonly EffectRow[]
}

interface Props {
  readonly effect: Effect | undefined
  readonly loading: boolean
  readonly error: string | null
  /** The unit the rows are in, e.g. "PD". */
  readonly unit: string
  /** Anything the caller needs said under the table, e.g. "not counted in team totals". */
  readonly footnote?: ReactNode
}

/**
 * "Effect on capacity" — shown before a dated version is added, moved or deleted
 * (ADR 0019).
 *
 * Generic on purpose: a working pattern and, later, a team's project share are
 * both dated versions, and their changes are confirmed the same way. The caller
 * turns its own preview into an `Effect`; this box only says what it means.
 *
 * Both warnings are warnings, never blocks: a change reaching into the past is
 * allowed, but sprints in closed PIs keep the figures they were closed with.
 */
export function ChangeEffect({ effect, loading, error, unit, footnote }: Props) {
  if (error) {
    return <Box><p role="alert" className="text-xs text-red-600">{error}</p></Box>
  }
  if (!effect) {
    return <Box><p className="text-xs text-gray-400 dark:text-gray-500">Working out the effect…</p></Box>
  }

  if (!effect.changesAnything) {
    return (
      <Box busy={loading}>
        <p className="text-xs text-gray-600 dark:text-gray-300">
          No day changes — every figure stays as it is.
        </p>
      </Box>
    )
  }

  const today = todayIso()
  const reachesPast = effect.affectedFrom === null || effect.affectedFrom < today
  const closed = effect.rows.filter((row) => row.closed).length

  return (
    <Box busy={loading}>
      <p className="text-xs text-gray-600 dark:text-gray-300">{spanText(effect)}</p>

      {effect.hasCalendar ? (
        effect.rows.length > 0 ? (
          <table className="mt-2 w-full text-xs">
            <thead className="sr-only">
              <tr><th>Sprint</th><th>Before</th><th>After</th><th>Change</th></tr>
            </thead>
            <tbody>
              {effect.rows.map((row) => {
                const delta = row.after - row.before
                return (
                  <tr key={row.key}>
                    <td className="py-0.5 pr-3 text-gray-700 dark:text-gray-200">
                      {row.label}
                      {row.closed && <span className="ml-1 text-amber-600 dark:text-amber-400">(closed)</span>}
                    </td>
                    <td className="py-0.5 text-right tabular-nums text-gray-500 dark:text-gray-400">{fmt(row.before)}</td>
                    <td className="py-0.5 px-1 text-gray-400" aria-hidden>→</td>
                    <td className="py-0.5 text-right tabular-nums text-gray-900 dark:text-gray-100">{fmt(row.after)} {unit}</td>
                    <td className={`py-0.5 pl-2 text-right tabular-nums ${delta < 0 ? 'text-red-600' : 'text-green-700 dark:text-green-400'}`}>
                      ({delta > 0 ? '+' : '−'}{fmt(Math.abs(delta))})
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        ) : (
          <p className="mt-1 text-xs text-gray-400 dark:text-gray-500">No sprint&rsquo;s figure moves.</p>
        )
      ) : (
        <p className="mt-1 text-xs text-gray-400 dark:text-gray-500">
          This team serves no project yet, so there are no sprints to show it against.
        </p>
      )}

      {footnote && <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">{footnote}</p>}

      {(reachesPast || closed > 0) && (
        <p className="mt-2 text-xs text-amber-600 dark:text-amber-400">
          ⚠ {closed > 0
            ? `${closed === 1 ? '1 sprint is' : `${closed} sprints are`} in a closed increment and will not be recomputed.`
            : 'This reaches into the past: sprints in closed increments are not recomputed.'}
        </p>
      )}
    </Box>
  )
}

function Box({ children, busy = false }: { readonly children: ReactNode; readonly busy?: boolean }) {
  return (
    <section
      aria-label="Effect on capacity"
      aria-busy={busy}
      className={`rounded-lg bg-band/40 px-3 py-2 ${busy ? 'opacity-60' : ''}`}
    >
      <h4 className="text-[11px] font-medium uppercase tracking-wide text-gray-400 dark:text-gray-500 mb-1">
        Effect on capacity
      </h4>
      {children}
    </section>
  )
}

function spanText({ affectedFrom, affectedTo }: Effect): string {
  if (affectedFrom === null && affectedTo === null) return 'Changes every day.'
  if (affectedFrom === null) return `Changes every day up to ${fmtDate(affectedTo)}.`
  if (affectedTo === null) return `Changes every day from ${fmtDate(affectedFrom)} on.`
  if (affectedFrom === affectedTo) return `Changes ${fmtDate(affectedFrom)}.`
  return `Changes ${fmtDate(affectedFrom)} – ${fmtDate(affectedTo)}.`
}

function fmt(value: number): string {
  return value.toFixed(1)
}
