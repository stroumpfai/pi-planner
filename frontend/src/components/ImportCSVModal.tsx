import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import type { AxiosError } from 'axios'
import { parseImportCSV, buildPreview, goneFeatureIds, completedOnFor, isoDateFor } from '@/utils/csvParser'
import type { ImportPreview, ParsedRow, ParseResult } from '@/utils/csvParser'
import { DATE_FORMAT_LABELS } from '@/utils/dateFormat'
import type { DateFormat, DateFormatDetection } from '@/utils/dateFormat'
import type { ProjectIds } from '@/utils/needsParent'
import { DateFormatChoice } from './DateFormatChoice'
import { NeedsParentReport } from './NeedsParentReport'
import type { DateSample } from './DateFormatChoice'
import { useCsvImport, useCsvDryRun } from '@/hooks/useCsvImport'
import { useIncrementTerm } from '@/hooks/useIncrementTerm'
import { DEFAULT_TERM, type IncrementTerm } from '@/utils/incrementTerm'
import { useAnyIterationPath } from '@/hooks/useSprints'
import type { CsvImportResult, CsvImportRequest, Feature, PBI, PI, PlannedChange } from '@/types'
import { DisclosureIcon } from './DisclosureIcon'

interface Props {
  readonly open: boolean
  readonly projectId: string
  readonly file: File | null
  readonly features: readonly Feature[]
  readonly pbis: readonly PBI[]
  readonly pis: readonly PI[]
  readonly onClose: () => void
}

type Step = 'preview' | 'reconcile' | 'review' | 'importing' | 'done' | 'error'

interface ServerError {
  row: number
  message: string
}

/** A Removed CSV row that matches an item already in the project. */
interface RemovalCandidate {
  userId: number
  title: string
  systemId: string
  isFeature: boolean
  parentSystemId: string | null  // for stories: the existing parent feature's system_id
  /** Where it lives, so a board item is never mistaken for a backlog stub. */
  piNames: string[]
  /** Stories deleted with it — its own, plus those of its continuations. */
  storyCount: number
  /** Continuations in later PIs, which are deleted with their origin. */
  continuationCount: number
}

/**
 * Every feature deleted along with this one: its continuations, transitively.
 *
 * A continuation is the same feature carried into a later PI, so it cannot
 * outlive its origin — the backend deletes the whole lineage. Counting it here is
 * what stops the confirmation understating the damage.
 */
function lineageOf(systemId: string, features: readonly Feature[]): Feature[] {
  const found: Feature[] = []
  const seen = new Set<string>([systemId])
  let frontier = [systemId]

  while (frontier.length > 0) {
    const next = features.filter(
      (f) => f.continued_from_feature_id !== null
        && frontier.includes(f.continued_from_feature_id)
        && !seen.has(f.system_id),
    )
    for (const f of next) seen.add(f.system_id)
    found.push(...next)
    frontier = next.map((f) => f.system_id)
  }
  return found
}

/** An existing story whose Parent names a different feature in this file. */
interface Reparent {
  storyId: number
  systemId: string
  title: string
  fromTitle: string
  toTitle: string
  /** Sitting in a group — the move takes it out of its sprint. */
  isPlaced: boolean
}

/**
 * Stories the file wants to move to a different feature.
 *
 * A member of the same continuation lineage does not count: that is a split
 * someone made on the board, and the CSV has no way to express it, so reading it
 * as a move would undo the split on every refresh. The backend applies the same
 * rule — this is here so the preview can offer the choice before it happens.
 */
function computeReparents(
  rows: readonly ParsedRow[],
  features: readonly Feature[],
  pbis: readonly PBI[],
): Reparent[] {
  const featureById = new Map<number, Feature>()
  for (const f of features) if (f.id != null) featureById.set(f.id, f)
  const featureBySysId = new Map(features.map((f) => [f.system_id, f]))
  const pbiById = new Map<number, PBI>()
  for (const p of pbis) if (p.id != null) pbiById.set(p.id, p)
  const fileFeatureTitles = new Map<number, string>()
  for (const r of rows) if (r.itemType === 'feature' && r.userId != null) fileFeatureTitles.set(r.userId, r.title)

  const moves: Reparent[] = []
  for (const row of rows) {
    if (row.itemType === 'feature' || row.userId === null || row.parentId === null) continue
    const pbi = pbiById.get(row.userId)
    if (!pbi) continue  // a new story, not a move

    const target = featureById.get(row.parentId)
    if (target) {
      // Already somewhere in the target's lineage? Then nothing has moved.
      const members = new Set([target.system_id, ...lineageOf(target.system_id, features).map((f) => f.system_id)])
      if (members.has(pbi.parent_feature_system_id)) continue
    } else if (!fileFeatureTitles.has(row.parentId)) {
      continue  // Parent resolves to nothing — the story stays where it is
    }

    moves.push({
      storyId: row.userId,
      systemId: pbi.system_id,
      title: pbi.title,
      fromTitle: featureBySysId.get(pbi.parent_feature_system_id)?.title ?? 'another feature',
      toTitle: target?.title ?? fileFeatureTitles.get(row.parentId) ?? 'a new feature',
      isPlaced: pbi.group_id != null,
    })
  }
  return moves
}

/** An ID the project holds under the other entity type. */
interface TypeChange {
  userId: number
  title: string
  /** story/bug → Feature. The reverse is reported but never applied. */
  promotion: boolean
  /** Sitting in a group — promoting it takes the sprint placement too. */
  isPlaced: boolean
}

function computeTypeChanges(
  rows: readonly ParsedRow[],
  features: readonly Feature[],
  pbis: readonly PBI[],
): TypeChange[] {
  const featureIds = new Set(features.map((f) => f.id).filter((id): id is number => id != null))
  const pbiById = new Map<number, PBI>()
  for (const p of pbis) if (p.id != null) pbiById.set(p.id, p)

  const changes: TypeChange[] = []
  for (const row of rows) {
    if (row.userId === null) continue
    const asStory = pbiById.get(row.userId)
    if (row.itemType === 'feature' && asStory) {
      changes.push({ userId: row.userId, title: row.title, promotion: true, isPlaced: asStory.group_id != null })
    } else if (row.itemType !== 'feature' && featureIds.has(row.userId)) {
      changes.push({ userId: row.userId, title: row.title, promotion: false, isPlaced: false })
    }
  }
  return changes
}

/**
 * One row of the request. `completed_on` is sent only when the file has a
 * completion column (`completionFormat` not undefined): leaving it out is what
 * tells the backend to keep every existing date, whereas a null clears one.
 * The Azure DevOps fields always travel; the request's `has_*_column` flags say
 * whether the backend reads them.
 */
function parsedRowToCsvRow(
  r: ParsedRow,
  completionFormat: DateFormat | null | undefined,
  readFormat: DateFormat | null,
) {
  const row = {
    row_number: r.rowNumber,
    item_type: r.itemType,
    user_id: r.userId,
    title: r.title,
    effort: r.effort,
    parent_id: r.parentId,
    state: r.state,
    iteration: r.iteration,
    area_path: r.areaPath,
    committed: r.committed,
    state_changed_on: isoDateFor(r.stateChange, readFormat),
    epic_title: r.epicTitle,
  }
  return completionFormat === undefined
    ? row
    : { ...row, completed_on: completedOnFor(r, completionFormat) }
}

// ── Date format: remembered per project, per viewer ──────────────────────────

const dateFormatKey = (projectId: string) => `pi-planner:date-format:${projectId}`

/** The last answer given for this project, if it is one of this file's candidates. */
function loadDateFormat(projectId: string, candidates: readonly DateFormat[]): DateFormat | null {
  try {
    const stored = localStorage.getItem(dateFormatKey(projectId))
    return candidates.find((c) => c === stored) ?? null
  } catch {
    return null  // storage unavailable — the user simply chooses again
  }
}

function saveDateFormat(projectId: string, format: DateFormat): void {
  try {
    localStorage.setItem(dateFormatKey(projectId), format)
  } catch {
    // a convenience only; the choice still applies to this import
  }
}

/** The format the rows are read with: the detected one, or the user's answer. */
function effectiveFormat(detection: DateFormatDetection, chosen: DateFormat | null): DateFormat | null {
  if (detection.kind === 'one') return detection.format
  if (detection.kind === 'ambiguous') return chosen
  return null
}

/** Up to three distinct completion cells, to show how the chosen format reads them. */
function sampleDates(rows: readonly ParsedRow[], format: DateFormat | null): DateSample[] {
  const samples: DateSample[] = []
  const seen = new Set<string>()
  for (const row of rows) {
    if (row.completion === '' || seen.has(row.completion)) continue
    seen.add(row.completion)
    samples.push({ raw: row.completion, iso: format === null ? null : completedOnFor(row, format) })
    if (samples.length === 3) break
  }
  return samples
}

function featureCandidate(
  userId: number,
  feature: Feature,
  features: readonly Feature[],
  pbis: readonly PBI[],
  piName: (piId: string | null) => string,
): RemovalCandidate {
  const lineage = [feature, ...lineageOf(feature.system_id, features)]
  const doomed = new Set(lineage.map((f) => f.system_id))
  return {
    userId,
    title: feature.title,
    systemId: feature.system_id,
    isFeature: true,
    parentSystemId: null,
    piNames: lineage.filter((f) => f.location === 'pi').map((f) => piName(f.pi_id)),
    storyCount: pbis.filter((p) => doomed.has(p.parent_feature_system_id)).length,
    continuationCount: lineage.length - 1,
  }
}

function storyCandidate(
  userId: number,
  pbi: PBI,
  features: readonly Feature[],
  piName: (piId: string | null) => string,
): RemovalCandidate {
  const parent = features.find((f) => f.system_id === pbi.parent_feature_system_id)
  return {
    userId,
    title: pbi.title,
    systemId: pbi.system_id,
    isFeature: false,
    parentSystemId: pbi.parent_feature_system_id,
    piNames: parent?.location === 'pi' ? [piName(parent.pi_id)] : [],
    storyCount: 0,
    continuationCount: 0,
  }
}

/** What the project calls its increments (D6), for this dialog's many panels. */
const TermContext = createContext<IncrementTerm>(DEFAULT_TERM)

/** Match Removed rows (by ID) against items already in the project. */
function computeCandidates(
  removedItems: ParsedRow[],
  features: readonly Feature[],
  pbis: readonly PBI[],
  pis: readonly PI[],
  t: IncrementTerm,
): RemovalCandidate[] {
  const featureById = new Map<number, Feature>()
  for (const f of features) if (f.id != null) featureById.set(f.id, f)
  const pbiById = new Map<number, PBI>()
  for (const p of pbis) if (p.id != null) pbiById.set(p.id, p)
  const piName = (piId: string | null) =>
    pis.find((p) => p.system_id === piId)?.name ?? t.aOne

  const candidates: RemovalCandidate[] = []
  const seen = new Set<number>()
  for (const item of removedItems) {
    if (item.userId === null || seen.has(item.userId)) continue

    const feature = featureById.get(item.userId)
    const pbi = feature ? undefined : pbiById.get(item.userId)
    if (feature) {
      candidates.push(featureCandidate(item.userId, feature, features, pbis, piName))
    } else if (pbi) {
      candidates.push(storyCandidate(item.userId, pbi, features, piName))
    } else {
      continue
    }
    seen.add(item.userId)
  }
  // Features first, then stories
  return candidates.sort((a, b) => Number(b.isFeature) - Number(a.isFeature))
}

/** Items that will actually be destroyed, which is more than the rows ticked. */
function totalDeleted(candidates: RemovalCandidate[], selected: ReadonlySet<string>): number {
  return candidates
    .filter((c) => selected.has(c.systemId))
    .reduce((n, c) => n + 1 + c.continuationCount + c.storyCount, 0)
}

/** The business IDs the project already holds, which a Parent may name. */
function projectIds(features: readonly Feature[], pbis: readonly PBI[]): ProjectIds {
  const ids = (list: readonly (number | null | undefined)[]) =>
    new Set(list.filter((id): id is number => id != null))
  return {
    featureIds: ids(features.map((f) => f.id)),
    storyIds: ids(pbis.map((p) => p.id)),
    epicIds: ids(features.map((f) => f.epic_id)),
  }
}

// ── Sub-views ─────────────────────────────────────────────────────────────────

function PreviewTable({ preview }: { readonly preview: ImportPreview }) {
  return (
    <table className="w-full text-sm">
      <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
        <tr>
          <td className="py-1.5 text-gray-500">Rows in file</td>
          <td className="py-1.5 text-right font-medium text-gray-800 dark:text-gray-200">{preview.totalRows}</td>
        </tr>
        <tr>
          <td className="py-1.5 text-gray-500">Removed (filtered out)</td>
          <td className="py-1.5 text-right font-medium text-gray-800 dark:text-gray-200">{preview.removedRows}</td>
        </tr>
        {preview.epicCount > 0 && (
          <tr>
            <td className="py-1.5 text-gray-500">
              Epics
              <span className="block text-xs text-gray-400">not imported as items — their titles are stored on their features</span>
            </td>
            <td className="py-1.5 text-right font-medium text-gray-800 dark:text-gray-200 align-top">{preview.epicCount}</td>
          </tr>
        )}
        <tr>
          <td className="py-1.5 text-gray-500">Features to import</td>
          <td className="py-1.5 text-right font-medium text-gray-800 dark:text-gray-200">{preview.featureCount}</td>
        </tr>
        <tr>
          <td className="py-1.5 text-gray-500">Stories to import</td>
          <td className="py-1.5 text-right font-medium text-gray-800 dark:text-gray-200">{preview.storyCount}</td>
        </tr>
        {preview.needsParentCount > 0 && (
          <tr>
            <td className="py-1.5 text-amber-700 dark:text-amber-400 text-xs">
              {preview.needsParentCount} {preview.needsParentCount === 1 ? 'item needs' : 'items need'} a
              parent or an ID and won&apos;t be imported — the review lists them, to fix in your tracker
            </td>
            <td />
          </tr>
        )}
        {preview.hasStateColumn && preview.stateValues.length > 0 && (
          <tr>
            <td className="py-1.5 text-gray-500">
              States found{' '}
              <span className="block text-xs text-gray-400">{preview.stateValues.join(', ')}</span>
            </td>
            <td className="py-1.5 text-right font-medium text-gray-800 dark:text-gray-200 align-top">
              {preview.stateValues.length}
            </td>
          </tr>
        )}
        {!preview.hasStateColumn && (
          <tr>
            <td className="py-1.5 text-gray-400 text-xs" colSpan={2}>
              No State column in this file — existing States will be left unchanged.
            </td>
          </tr>
        )}
        <CompletionPreviewRows preview={preview} />
      </tbody>
    </table>
  )
}

/**
 * What the file says about completion dates. Every case gets a line, so a file
 * that dates nothing never reads as an import that failed to.
 */
function CompletionPreviewRows({ preview }: { readonly preview: ImportPreview }) {
  if (!preview.hasCompletionColumns) {
    return (
      <tr>
        <td className="py-1.5 text-gray-400 dark:text-gray-500 text-xs" colSpan={2}>
          No Closed Date column — completion dates are left as they are.
        </td>
      </tr>
    )
  }
  const detection = preview.dateFormat
  if (detection.kind === 'no_dates' || preview.completionCount === 0) {
    return (
      <tr>
        <td className="py-1.5 text-gray-500 dark:text-gray-400 text-xs" colSpan={2}>
          No completion dates in this file
        </td>
      </tr>
    )
  }
  return (
    <>
      <tr>
        <td className="py-1.5 text-gray-500 dark:text-gray-400">Completion dates in the file</td>
        <td className="py-1.5 text-right font-medium text-gray-800 dark:text-gray-100">
          {preview.completionCount}
        </td>
      </tr>
      {detection.kind === 'one' && (
        <tr>
          <td className="py-1.5 text-gray-500 dark:text-gray-400 text-xs" colSpan={2}>
            Dates read as {DATE_FORMAT_LABELS[detection.format]}
            {detection.decidedBy !== null && ` (${detection.decidedBy} settles it)`}
          </td>
        </tr>
      )}
    </>
  )
}

/**
 * Completion-date counts from the dry run or the import. A date on a row whose
 * State is not done is ignored by the backend; naming those rows is what explains
 * the gap between "dates in the file" and "dates set".
 */
function CompletionOutcome({ result }: { readonly result: CsvImportResult }) {
  const set = result.completion_dates_set ?? 0
  const contradictions = result.completion_date_contradiction_rows ?? []
  if (set === 0 && contradictions.length === 0) return null

  return (
    <div className="mt-3 space-y-1">
      {set > 0 && (
        <p className="text-xs text-gray-600 dark:text-gray-300">
          {set} completion {set === 1 ? 'date' : 'dates'} set
        </p>
      )}
      {contradictions.length > 0 && (
        <p className="text-xs text-amber-700 bg-amber-50 border border-amber-100 dark:text-amber-300 dark:bg-amber-900/30 dark:border-amber-800 rounded-sm px-2 py-1">
          Completion date ignored — State isn&apos;t done ({contradictions.length === 1 ? 'row' : 'rows'}{' '}
          {contradictions.join(', ')})
        </p>
      )}
    </div>
  )
}

/** The Parent-changed opt-in. Off by default: a move can pull a story off a board. */
function ReparentPanel({
  moves, apply, onToggle,
}: {
  readonly moves: Reparent[]
  readonly apply: boolean
  readonly onToggle: (v: boolean) => void
}) {
  const placed = moves.filter((m) => m.isPlaced).length
  return (
    <div className="mt-4 border border-gray-200 dark:border-gray-700 rounded-md p-3">
      <label className="flex items-start gap-2 cursor-pointer">
        <input
          type="checkbox"
          className="mt-0.5 accent-blue-600"
          checked={apply}
          onChange={(e) => onToggle(e.target.checked)}
        />
        <span className="text-xs text-gray-700 dark:text-gray-300">
          <span className="font-medium">
            {moves.length} {moves.length === 1 ? 'story has' : 'stories have'} moved to a different
            feature in this file
          </span>
          <span className="block text-gray-500 mt-0.5">
            Tick to apply the moves. Left unticked they stay where they are, and the planner keeps
            a hierarchy the source no longer has.
          </span>
        </span>
      </label>

      <ul className="mt-2 space-y-0.5 max-h-28 overflow-y-auto">
        {moves.slice(0, 8).map((m) => (
          <li key={m.systemId} className="text-xs text-gray-500">
            <span className="font-mono text-gray-400">[{m.storyId}]</span> {m.title}:{' '}
            {m.fromTitle} → <span className="text-gray-700 dark:text-gray-300">{m.toTitle}</span>
          </li>
        ))}
        {moves.length > 8 && (
          <li className="text-xs text-gray-400">…and {moves.length - 8} more</li>
        )}
      </ul>

      {apply && placed > 0 && (
        <p className="mt-2 text-xs text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20 border border-amber-100 dark:border-amber-900/50 rounded-sm px-2 py-1">
          {placed} of {moves.length === 1 ? 'these' : 'them'} {placed === 1 ? 'is' : 'are'} placed in
          a sprint and will lose that placement.
        </p>
      )}
    </div>
  )
}

/**
 * Iteration placement opt-out. On by default: re-placing on the board what Azure
 * DevOps already schedules is the reason to import the column at all.
 */
function IterationPanel({
  rowCount, anyPathSet, apply, onToggle,
}: {
  readonly rowCount: number
  /** Whether a PI or sprint has a path to match; undefined while loading. */
  readonly anyPathSet: boolean | undefined
  readonly apply: boolean
  readonly onToggle: (v: boolean) => void
}) {
  const t = useContext(TermContext)
  return (
    <div className="mt-4 border border-gray-200 dark:border-gray-700 rounded-md p-3">
      <label className="flex items-start gap-2 cursor-pointer">
        <input
          type="checkbox"
          className="mt-0.5 accent-blue-600"
          checked={apply}
          onChange={(e) => onToggle(e.target.checked)}
        />
        <span className="text-xs text-gray-700 dark:text-gray-300">
          <span className="font-medium">Place items on the {t.One} board from Iteration Path</span>
          <span className="block text-gray-500 mt-0.5">
            {rowCount} {rowCount === 1 ? 'row has' : 'rows have'} an Iteration Path. A path matching
            {t.aOne} or sprint (set in Edit {t.One}) places the item there; anything else stays where it
            is, and new items go to the backlog. Untick to leave every placement alone.
          </span>
        </span>
      </label>
      {apply && anyPathSet === false && (
        <p className="mt-2 text-xs text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20 border border-amber-100 dark:border-amber-900/50 rounded-sm px-2 py-1">
          No {t.one} or sprint in this project has an iteration path yet, so nothing can be placed.
          Set them in Edit {t.One} first.
        </p>
      )}
    </div>
  )
}

/** Where iteration placement landed, and the paths it could not match. */
function IterationOutcome({ result }: { readonly result: CsvImportResult }) {
  const t = useContext(TermContext)
  const placed = result.items_placed ?? 0
  const skipped = result.placements_skipped ?? 0
  const unmatched = result.unmatched_iterations ?? []
  const unmatchedRows = unmatched.reduce((n, u) => n + u.rows, 0)
  if (placed === 0 && skipped === 0 && unmatched.length === 0) return null

  return (
    <div className="mt-3 space-y-1">
      {placed > 0 && (
        <p className="text-xs text-gray-500">
          {placed} {placed === 1 ? 'item' : 'items'} placed on the {t.One} board from Iteration Path
        </p>
      )}
      {skipped > 0 && (
        <p className="text-xs text-amber-600 dark:text-amber-400">
          {skipped} {skipped === 1 ? 'placement' : 'placements'} left alone — see the reasons
          under &quot;Left alone&quot;
        </p>
      )}
      {unmatched.length > 0 && (
        <div className="text-xs text-gray-600 dark:text-gray-300 bg-gray-50 dark:bg-gray-900/40 border border-gray-200 dark:border-gray-700 rounded-sm px-2 py-1">
          <p>
            {unmatchedRows} {unmatchedRows === 1 ? 'row has an Iteration Path' : 'rows have Iteration Paths'}{' '}
            matching no {t.one} or sprint — not placed:
          </p>
          <ul className="mt-0.5 max-h-20 overflow-y-auto">
            {unmatched.slice(0, 8).map((u) => (
              <li key={u.path} className="font-mono text-gray-500">
                {u.path} <span className="font-sans text-gray-400">({u.rows})</span>
              </li>
            ))}
            {unmatched.length > 8 && (
              <li className="text-gray-400">…and {unmatched.length - 8} more</li>
            )}
          </ul>
        </div>
      )}
    </div>
  )
}

/**
 * Who the file's items belong to, by the teams' area path rules (ADR 0027).
 *
 * Shown in the review and again in the result, because the rules are applied by
 * the import: an Area Path no rule covers is listed once, like an unmatched
 * iteration — it is the list to fix the rules from, and such an item stays with
 * its feature's team or the default team. Nothing is drawn on a project whose
 * teams have no area paths.
 */
function OwnershipOutcome({ result, done = false }: { readonly result: CsvImportResult; readonly done?: boolean }) {
  const ownership = result.ownership
  if (!ownership) return null
  const teams = ownership.teams ?? []
  const unmatched = ownership.unmatched_area_paths ?? []
  const changed = ownership.owners_changed ?? 0
  if (teams.length === 0 && unmatched.length === 0 && changed === 0) return null
  const unmatchedRows = unmatched.reduce((n, u) => n + u.rows, 0)
  const without = ownership.rows_without_area_path ?? 0

  return (
    <section aria-label="Ownership" className="mt-3 space-y-1">
      <h3 className="text-xs font-semibold text-gray-700 dark:text-gray-300">Ownership</h3>
      {teams.length > 0 && (
        <p className="text-xs text-gray-500">
          By Area Path:{' '}
          {teams.map((team) => `${team.team_name} ${team.items}`).join(' · ')}
          {without > 0 && ` · no Area Path ${without}`}
        </p>
      )}
      {changed > 0 && (
        <p className="text-xs text-gray-500">
          {changed} {changed === 1 ? 'item' : 'items'} {done ? 'changed' : (changed === 1 ? 'changes' : 'change')} team
        </p>
      )}
      {unmatched.length > 0 && (
        <div className="text-xs text-gray-600 dark:text-gray-300 bg-gray-50 dark:bg-gray-900/40 border border-gray-200 dark:border-gray-700 rounded-sm px-2 py-1">
          <p>
            {unmatchedRows} {unmatchedRows === 1 ? 'row has an Area Path' : 'rows have Area Paths'}{' '}
            no team’s rule covers — {unmatchedRows === 1 ? 'it stays' : 'they stay'} with the feature’s team or the default team:
          </p>
          <ul className="mt-0.5 max-h-20 overflow-y-auto">
            {unmatched.slice(0, 8).map((u) => (
              <li key={u.path} className="font-mono text-gray-500">
                {u.path} <span className="font-sans text-gray-400">({u.rows})</span>
              </li>
            ))}
            {unmatched.length > 8 && (
              <li className="text-gray-400">…and {unmatched.length - 8} more</li>
            )}
          </ul>
        </div>
      )}
    </section>
  )
}

/** Type-change opt-in. Promotions are applicable; demotions are only reported. */
function TypeChangePanel({
  changes, apply, onToggle,
}: {
  readonly changes: TypeChange[]
  readonly apply: boolean
  readonly onToggle: (v: boolean) => void
}) {
  const t = useContext(TermContext)
  const promotions = changes.filter((c) => c.promotion)
  const demotions = changes.filter((c) => !c.promotion)
  const placed = promotions.filter((c) => c.isPlaced).length

  return (
    <div className="mt-4 border border-gray-200 dark:border-gray-700 rounded-md p-3">
      {promotions.length > 0 && (
        <label className="flex items-start gap-2 cursor-pointer">
          <input
            type="checkbox"
            className="mt-0.5 accent-blue-600"
            checked={apply}
            onChange={(e) => onToggle(e.target.checked)}
          />
          <span className="text-xs text-gray-700 dark:text-gray-300">
            <span className="font-medium">
              {promotions.length} {promotions.length === 1 ? 'story is' : 'stories are'} a feature in
              this file
            </span>
            <span className="block text-gray-500 mt-0.5">
              Tick to convert {promotions.length === 1 ? 'it' : 'them'}. Left unticked
              {promotions.length === 1 ? ' it stays' : ' they stay'} a story and the row is skipped.
            </span>
          </span>
        </label>
      )}

      <ul className={`space-y-0.5 max-h-24 overflow-y-auto ${promotions.length > 0 ? 'mt-2' : ''}`}>
        {promotions.slice(0, 6).map((c) => (
          <li key={`p-${c.userId}`} className="text-xs text-gray-500">
            <span className="font-mono text-gray-400">[{c.userId}]</span> {c.title}: story → feature
          </li>
        ))}
      </ul>

      {apply && placed > 0 && (
        <p className="mt-2 text-xs text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20 border border-amber-100 dark:border-amber-900/50 rounded-sm px-2 py-1">
          {placed} of {promotions.length === 1 ? 'these' : 'them'} {placed === 1 ? 'is' : 'are'}{' '}
          placed in a sprint. A feature is not placed in a sprint, so that placement goes.
        </p>
      )}

      {demotions.length > 0 && (
        <p className={`text-xs text-gray-600 dark:text-gray-300 bg-gray-50 dark:bg-gray-900/40 border border-gray-200 dark:border-gray-700 rounded-sm px-2 py-1 ${promotions.length > 0 ? 'mt-2' : ''}`}>
          {demotions.length} {demotions.length === 1 ? 'feature is' : 'features are'} a story in this
          file ({demotions.map((c) => c.userId).join(', ')}). Not converted — a feature can hold
          stories, groups and later-{t.one} parts with nowhere to go. Change it in the app first if you
          want the move.
        </p>
      )}
    </div>
  )
}

function ErrorList({ errors }: { readonly errors: { row: number; message: string }[] }) {
  return (
    <ul className="space-y-1 mt-3 max-h-48 overflow-y-auto">
      {errors.map((e) => (
        <li key={e.row} className="text-xs text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-900/30 border border-red-100 dark:border-red-900/50 rounded-sm px-2 py-1">
          <span className="font-mono font-medium">Row {e.row}:</span> {e.message}
        </li>
      ))}
    </ul>
  )
}

function ImportingLabel() {
  return (
    <span className="flex items-center gap-2">
      <span className="inline-block w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />{' '}Importing…
    </span>
  )
}

function ResultRow({ label, value }: { readonly label: string; readonly value: number }) {
  return (
    <tr>
      <td className="py-1 text-gray-500">{label}</td>
      <td className="py-1 text-right font-medium text-gray-800 dark:text-gray-200">{value}</td>
    </tr>
  )
}

/** Per-item Keep/Remove list for items already in the project re-imported as "Removed". */
function ReconcileList({
  candidates,
  selected,
  forced,
  onToggle,
}: {
  readonly candidates: RemovalCandidate[]
  readonly selected: Set<string>
  readonly forced: Set<string>          // stories forced to Remove because their feature is removed
  readonly onToggle: (systemId: string, remove: boolean) => void
}) {
  const t = useContext(TermContext)
  return (
    <ul className="space-y-1.5 max-h-64 overflow-y-auto">
      {candidates.map((c) => {
        const isForced = forced.has(c.systemId)
        const willRemove = isForced || selected.has(c.systemId)
        return (
          <li
            key={c.systemId}
            className={`flex items-center justify-between gap-3 p-2.5 rounded-lg border ${willRemove ? 'border-red-300 dark:border-red-700 bg-red-50 dark:bg-red-900/30' : 'border-gray-200 dark:border-gray-700'}`}
          >
            <div className="min-w-0">
              <p className="text-sm text-gray-900 dark:text-gray-100 truncate">
                <span className="font-mono text-xs text-gray-500">[{c.userId}]</span> {c.title}
              </p>
              <p className="text-xs text-gray-400">
                {c.isFeature ? 'Feature' : 'Story'}
                {c.piNames.length > 0 && ` on ${[...new Set(c.piNames)].join(', ')}`}
                {c.piNames.length === 0 && ' in the backlog'}
                {isForced && ' — removed with its parent feature'}
              </p>
              {(c.storyCount > 0 || c.continuationCount > 0) && (
                <p className={`text-xs ${willRemove ? 'text-red-600 dark:text-red-400' : 'text-gray-400'}`}>
                  takes {c.continuationCount > 0 && (
                    <>{c.continuationCount} later-{t.one} {c.continuationCount === 1 ? 'part' : 'parts'}
                      {c.storyCount > 0 && ' and '}</>
                  )}
                  {c.storyCount > 0 && `${c.storyCount} ${c.storyCount === 1 ? 'story' : 'stories'}`}
                </p>
              )}
            </div>
            <label className="flex items-center gap-1.5 shrink-0 text-xs text-gray-600 dark:text-gray-300">
              <input
                type="checkbox"
                className="accent-red-600"
                checked={willRemove}
                disabled={isForced}
                onChange={(e) => onToggle(c.systemId, e.target.checked)}
              />
              <span>Remove</span>
            </label>
          </li>
        )
      })}
    </ul>
  )
}


const ACTION_LABEL: Record<string, string> = {
  created: 'New',
  updated: 'Updated',
  moved: 'Moved',
  retyped: 'Converted',
  deleted: 'Deleted',
  placed: 'Placed',
  skipped: 'Left alone',
}

const ACTION_TONE: Record<string, string> = {
  created: 'text-green-700 dark:text-green-400 bg-green-50 dark:bg-green-900/20',
  updated: 'text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-900/30',
  moved: 'text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-900/30',
  retyped: 'text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-900/30',
  deleted: 'text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-900/30',
  placed: 'text-indigo-700 bg-indigo-50',
  skipped: 'text-gray-600 dark:text-gray-300 bg-gray-100 dark:bg-gray-700',
}

const ACTION_ORDER = ['deleted', 'retyped', 'moved', 'created', 'placed', 'updated', 'skipped']

/**
 * What the import will do, from having done it and rolled back.
 *
 * An update that changes no field is still listed, as "no change" — a refresh
 * where most rows are untouched is the common case, and saying so is most of the
 * reassurance this screen exists to give.
 */
function ReviewList({ plan, truncated }: { readonly plan: PlannedChange[]; readonly truncated: boolean }) {
  const [showUnchanged, setShowUnchanged] = useState(false)

  // A refresh is mostly rows that match what the project already holds. Listing
  // each one buries the handful that do something — in a real file, two moves
  // among a hundred and eighty "no change" lines.
  const isUnchanged = (c: PlannedChange) =>
    c.action === 'updated' && (c.changes ?? []).length === 0
  const changed = plan.filter((c) => !isUnchanged(c))
  const unchanged = plan.filter(isUnchanged)

  const counts = new Map<string, number>()
  for (const c of changed) counts.set(c.action, (counts.get(c.action) ?? 0) + 1)
  const ordered = [...changed].sort(
    (a, b) => ACTION_ORDER.indexOf(a.action) - ACTION_ORDER.indexOf(b.action),
  )

  if (plan.length === 0) {
    return <p className="text-sm text-gray-500">This file changes nothing.</p>
  }

  return (
    <>
      <div className="flex flex-wrap gap-1.5 mb-3">
        {ACTION_ORDER.filter((a) => counts.has(a)).map((action) => (
          <span key={action} className={`text-xs rounded-full px-2 py-0.5 ${ACTION_TONE[action]}`}>
            {counts.get(action)} {ACTION_LABEL[action].toLowerCase()}
          </span>
        ))}
        {unchanged.length > 0 && (
          <span className="text-xs rounded-full px-2 py-0.5 text-gray-600 dark:text-gray-300 bg-gray-100 dark:bg-gray-700">
            {unchanged.length} unchanged
          </span>
        )}
      </div>

      {ordered.length === 0 ? (
        <p className="text-sm text-gray-500">
          Every row in this file matches what the project already holds.
        </p>
      ) : (
        <ul className="divide-y divide-gray-100 dark:divide-gray-700 max-h-104 overflow-y-auto border border-gray-200 dark:border-gray-700 rounded-md">
          {ordered.map((c, i) => (
            <ChangeRow key={`${c.action}-${c.user_id ?? 'x'}-${i}`} change={c} />
          ))}
        </ul>
      )}

      {unchanged.length > 0 && (
        <>
          <button
            type="button"
            onClick={() => setShowUnchanged((v) => !v)}
            className="mt-2 inline-flex items-center gap-1 text-xs text-gray-500 hover:text-gray-700 dark:hover:text-gray-200"
            aria-expanded={showUnchanged}
          >
            <DisclosureIcon open={showUnchanged} />
            {unchanged.length}{' '}
            {unchanged.length === 1 ? 'row' : 'rows'} unchanged
          </button>
          {showUnchanged && (
            <ul className="mt-1 divide-y divide-gray-100 dark:divide-gray-700 max-h-56 overflow-y-auto border border-gray-200 dark:border-gray-700 rounded-md">
              {unchanged.map((c, i) => (
                <ChangeRow key={`unchanged-${c.user_id ?? 'x'}-${i}`} change={c} />
              ))}
            </ul>
          )}
        </>
      )}

      {truncated && (
        <p className="text-xs text-gray-400 mt-2">
          Showing the first {plan.length}. The counts above cover the whole file.
        </p>
      )}
    </>
  )
}

/**
 * One planned change, over two lines.
 *
 * The outcome goes underneath rather than after the title: these titles are long
 * and differ from each other at the end, so a single truncated line loses both the
 * part that identifies the item and the part that says what happens to it.
 */
function ChangeRow({ change: c }: { readonly change: PlannedChange }) {
  const outcome = c.action === 'updated'
    ? ((c.changes ?? []).length === 0 ? 'no change' : (c.changes ?? []).join(', '))
    : c.detail

  return (
    <li className="flex items-start gap-2 px-2.5 py-2">
      <span className={`text-[10px] uppercase tracking-wide rounded-sm px-1 py-0.5 shrink-0 mt-0.5 w-19 text-center ${ACTION_TONE[c.action]}`}>
        {ACTION_LABEL[c.action]}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-xs text-gray-800 dark:text-gray-200 line-clamp-2 wrap-break-word">
          {c.user_id != null && <span className="font-mono text-gray-400">[{c.user_id}] </span>}
          {c.title}
        </span>
        {outcome != null && outcome !== '' && (
          <span className="block text-xs text-gray-500 mt-0.5">{outcome}</span>
        )}
      </span>
    </li>
  )
}

// ── Main modal ────────────────────────────────────────────────────────────────

export function ImportCSVModal({ open, projectId, file, features, pbis, pis, onClose }: Props) {
  const term = useIncrementTerm(projectId)
  const [step, setStep] = useState<Step>('preview')
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [parsed, setParsed] = useState<ParseResult | null>(null)
  const [candidates, setCandidates] = useState<RemovalCandidate[]>([])
  const [removeSelection, setRemoveSelection] = useState<Set<string>>(new Set())
  const [reparents, setReparents] = useState<Reparent[]>([])
  const [applyReparenting, setApplyReparenting] = useState(false)
  const [typeChanges, setTypeChanges] = useState<TypeChange[]>([])
  const [applyTypeChanges, setApplyTypeChanges] = useState(false)
  const [applyIterations, setApplyIterations] = useState(true)
  const [result, setResult] = useState<CsvImportResult | null>(null)
  const [serverErrors, setServerErrors] = useState<ServerError[]>([])

  const [plan, setPlan] = useState<CsvImportResult | null>(null)
  /** The user's answer when several date formats fit the file. */
  const [chosenFormat, setChosenFormat] = useState<DateFormat | null>(null)

  const importMutation = useCsvImport(projectId)
  const dryRunMutation = useCsvDryRun(projectId)
  const anyPathSet = useAnyIterationPath(pis)

  // Project data is read when the file is parsed, but must not re-trigger the
  // parse: a successful import invalidates the features/pbis queries, and the
  // resulting new array identities would otherwise reset the modal back to the
  // preview step and hide the "Import complete" summary.
  const projectItems = useRef({ features, pbis })
  projectItems.current = { features, pbis }
  const projectPIs = useRef(pis)
  projectPIs.current = pis
  const termRef = useRef(term)
  termRef.current = term
  const projectIdRef = useRef(projectId)
  projectIdRef.current = projectId

  // Parse the file whenever a new one is selected and the modal opens
  useEffect(() => {
    if (!open || !file) return
    setStep('preview')
    setPreview(null)
    setParsed(null)
    setCandidates([])
    setRemoveSelection(new Set())
    setReparents([])
    setApplyReparenting(false)
    setTypeChanges([])
    setApplyTypeChanges(false)
    setApplyIterations(true)
    setPlan(null)
    setResult(null)
    setServerErrors([])
    setChosenFormat(null)

    file.text().then((text) => {
      const parseResult: ParseResult = parseImportCSV(text)
      setParsed(parseResult)
      const { features: f, pbis: p } = projectItems.current
      // A Parent resolves against the project as well as the file, so the preview
      // has to know what the project holds or it would set aside rows that import.
      const nextPreview = buildPreview(parseResult, projectIds(f, p))
      setPreview(nextPreview)
      // No default format — but the last answer for this project is a fair guess
      // at the next export from the same machine.
      if (nextPreview.hasCompletionColumns && nextPreview.dateFormat.kind === 'ambiguous') {
        setChosenFormat(loadDateFormat(projectIdRef.current, nextPreview.dateFormat.candidates))
      }
      setCandidates(computeCandidates(parseResult.removedItems, f, p, projectPIs.current, termRef.current))
      setReparents(computeReparents(parseResult.rows, f, p))
      setTypeChanges(computeTypeChanges(parseResult.rows, f, p))
    })
  }, [open, file])

  // Stories whose parent feature is being removed are deleted via cascade — show them
  // as forced Remove (disabled) so the list stays truthful.
  const forced = useMemo(() => {
    const removedFeatureSysIds = new Set(
      candidates.filter((c) => c.isFeature && removeSelection.has(c.systemId)).map((c) => c.systemId),
    )
    const f = new Set<string>()
    for (const c of candidates) {
      if (!c.isFeature && c.parentSystemId && removedFeatureSysIds.has(c.parentSystemId)) {
        f.add(c.systemId)
      }
    }
    return f
  }, [candidates, removeSelection])

  // A Removed feature the user keeps takes its child rows back into the import; the
  // children of one that goes are set aside and reported (ADR 0017).
  const keptRemovedFeatureIds = useMemo(() => {
    const kept = new Set<number>()
    for (const c of candidates) {
      if (c.isFeature && !removeSelection.has(c.systemId)) kept.add(c.userId)
    }
    return kept
  }, [candidates, removeSelection])

  const rowsToImport: ParsedRow[] = parsed?.rows ?? []

  // Child rows that import only because their feature is being kept — worth naming,
  // since the preview counted them as set aside.
  const keptChildCount = rowsToImport.filter(
    (r) => r.itemType !== 'feature' && r.parentId !== null && keptRemovedFeatureIds.has(r.parentId),
  ).length

  function toggleRemove(systemId: string, remove: boolean) {
    setRemoveSelection((prev) => {
      const next = new Set(prev)
      if (remove) next.add(systemId)
      else next.delete(systemId)
      return next
    })
  }

  function selectAllToRemove() {
    setRemoveSelection(new Set(candidates.map((c) => c.systemId)))
  }

  const hasCompletionColumns = preview?.hasCompletionColumns ?? false
  // State Change Date is read under the same format as the completion dates.
  const readsDates = hasCompletionColumns || (parsed?.hasStateChangeDateColumn ?? false)
  const readFormat = preview === null ? null : effectiveFormat(preview.dateFormat, chosenFormat)
  // Several formats fit and none is chosen: the file cannot be read yet.
  const needsFormat =
    readsDates && preview?.dateFormat.kind === 'ambiguous' && chosenFormat === null

  const dateSamples = useMemo(
    () => (parsed === null ? [] : sampleDates(parsed.rows, readFormat)),
    [parsed, readFormat],
  )

  function chooseFormat(format: DateFormat) {
    setChosenFormat(format)
    saveDateFormat(projectId, format)
  }

  /** The exact body both the dry run and the import are given, so what was
   *  reviewed is what runs. */
  function buildRequest(): CsvImportRequest {
    return {
      rows: rowsToImport.map((r) =>
        parsedRowToCsvRow(r, hasCompletionColumns ? readFormat : undefined, readFormat)),
      // Forced children are handled by cascade, but including them is harmless and explicit.
      removals: Array.from(new Set([...removeSelection, ...forced])),
      // A file with no State column must leave every State untouched.
      has_state_column: preview?.hasStateColumn ?? false,
      // Likewise a file with neither Closed Date nor Resolved Date leaves every date.
      has_completion_columns: hasCompletionColumns,
      apply_reparenting: applyReparenting,
      apply_type_changes: applyTypeChanges,
      // Likewise a file with no Iteration Path column leaves every placement.
      has_iteration_column: preview?.hasIterationColumn ?? false,
      apply_iterations: (preview?.hasIterationColumn ?? false) && applyIterations,
      // What the backend needs to tell a missing parent from a wrong one (ADR 0017).
      epic_ids: parsed?.epicIds ?? [],
      removed_feature_ids: parsed === null ? [] : goneFeatureIds(parsed, keptRemovedFeatureIds),
      // Azure DevOps fields stored as they are; a column the file lacks is left alone.
      has_area_path_column: parsed?.hasAreaPathColumn ?? false,
      has_committed_column: parsed?.hasCommittedColumn ?? false,
      has_state_change_date_column: parsed?.hasStateChangeDateColumn ?? false,
    }
  }

  function reportFailure(err: unknown) {
    const detail = (err as AxiosError<{ detail?: { errors?: ServerError[] } }>)
      ?.response?.data?.detail
    setServerErrors(detail?.errors ?? [])
    setStep('error')
  }

  async function showPlan() {
    setStep('review')
    setPlan(null)
    try {
      setPlan(await dryRunMutation.mutateAsync(buildRequest()))
    } catch (err) {
      reportFailure(err)
    }
  }

  async function runImport() {
    setStep('importing')
    try {
      setResult(await importMutation.mutateAsync(buildRequest()))
      setStep('done')
    } catch (err) {
      reportFailure(err)
    }
  }

  function handleConfirm() {
    // Reconcile only when there are matched items to decide on.
    if (candidates.length > 0) {
      setStep('reconcile')
      return
    }
    void showPlan()
  }

  function handleClose() {
    setStep('preview')
    setPreview(null)
    setParsed(null)
    setCandidates([])
    setRemoveSelection(new Set())
    setReparents([])
    setApplyReparenting(false)
    setTypeChanges([])
    setApplyTypeChanges(false)
    setApplyIterations(true)
    setPlan(null)
    setResult(null)
    setServerErrors([])
    setChosenFormat(null)
    onClose()
  }

  const allRemoved = new Set([...removeSelection, ...forced])
  const removeCount = allRemoved.size
  // Ticking one feature can destroy dozens of items; the row count alone hides that.
  const deleteTotal = totalDeleted(candidates, allRemoved)

  // 'importing' has no screen of its own — it keeps whichever step launched it on
  // display, with a spinner in the Confirm button. Reconcile is reached only when
  // there are candidates, so that alone says which screen to hold.
  const importing = step === 'importing'
  const showReconcile = step === 'reconcile'
  const showPreview = step === 'preview'
  const showReview = step === 'review' || importing

  return (
    <TermContext.Provider value={term}>
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) handleClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/40 z-40" />
        <Dialog.Content
          aria-describedby={undefined}
          className={`fixed z-50 left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 bg-white dark:bg-gray-800 rounded-lg shadow-xl p-6 w-full ${showReview ? 'max-w-2xl' : 'max-w-md'}`}
        >

          {/* ── Preview ────────────────────────────────────────────────────── */}
          {showPreview && (
            <>
              <Dialog.Title className="text-base font-semibold text-gray-900 dark:text-gray-100 mb-4">
                Import CSV
              </Dialog.Title>

              {preview === null ? (
                <p className="text-sm text-gray-400">Parsing file…</p>
              ) : (
                <>
                  <PreviewTable preview={preview} />

                  {readsDates && preview.dateFormat.kind === 'ambiguous' && (
                    <DateFormatChoice
                      candidates={preview.dateFormat.candidates}
                      value={chosenFormat}
                      onChange={chooseFormat}
                      samples={dateSamples}
                    />
                  )}

                  {preview.hasIterationColumn && preview.iterationCount > 0 && !preview.hasErrors && (
                    <IterationPanel
                      rowCount={preview.iterationCount}
                      anyPathSet={anyPathSet}
                      apply={applyIterations}
                      onToggle={setApplyIterations}
                    />
                  )}

                  {typeChanges.length > 0 && !preview.hasErrors && (
                    <TypeChangePanel
                      changes={typeChanges}
                      apply={applyTypeChanges}
                      onToggle={setApplyTypeChanges}
                    />
                  )}

                  {reparents.length > 0 && !preview.hasErrors && (
                    <ReparentPanel
                      moves={reparents}
                      apply={applyReparenting}
                      onToggle={setApplyReparenting}
                    />
                  )}

                  {candidates.length > 0 && !preview.hasErrors && (
                    <p className="mt-4 text-xs text-gray-600 dark:text-gray-300 bg-amber-50 dark:bg-amber-900/20 border border-amber-100 dark:border-amber-900/50 rounded-sm px-2 py-1.5">
                      {candidates.length} removed {candidates.length === 1 ? 'item' : 'items'} already exist in this project — you&apos;ll choose what to do next.
                    </p>
                  )}

                  {preview.hasErrors && (
                    <div className="mt-4">
                      <p className="text-sm font-medium text-red-700 dark:text-red-400">
                        {preview.errors.length} validation {preview.errors.length === 1 ? 'error' : 'errors'} — fix the CSV and re-select the file
                      </p>
                      <ErrorList errors={preview.errors} />
                    </div>
                  )}
                </>
              )}

              {needsFormat && !(preview?.hasErrors ?? false) && (
                <p id="date-format-required" className="mt-4 text-xs text-gray-500 dark:text-gray-400 text-right">
                  Choose the date format to continue.
                </p>
              )}

              <div className="flex justify-end gap-3 mt-6">
                <button
                  type="button"
                  onClick={handleClose}
                  disabled={importing}
                  className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-md hover:bg-gray-50 dark:hover:bg-gray-600 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirm}
                  disabled={preview === null || preview.hasErrors || needsFormat}
                  aria-describedby={needsFormat ? 'date-format-required' : undefined}
                  className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {candidates.length > 0 ? 'Next' : 'Review changes'}
                </button>
              </div>
            </>
          )}

          {/* ── Reconcile ──────────────────────────────────────────────────── */}
          {showReconcile && (
            <>
              <Dialog.Title className="text-base font-semibold text-gray-900 dark:text-gray-100 mb-1">
                Removed items already in the project
              </Dialog.Title>
              <p className="text-xs text-gray-500 mb-3">
                These items are marked &quot;Removed&quot; in the file and already exist. Kept by default — tick to delete permanently.
              </p>

              <div className="flex justify-end mb-2">
                <button
                  type="button"
                  onClick={selectAllToRemove}
                  className="text-xs font-medium text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300"
                >
                  Select all to remove
                </button>
              </div>

              <ReconcileList
                candidates={candidates}
                selected={removeSelection}
                forced={forced}
                onToggle={toggleRemove}
              />

              {removeCount > 0 && (
                <p className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 rounded-md px-3 py-2 mt-4">
                  {removeCount} ticked {removeCount === 1 ? 'item' : 'items'} will delete{' '}
                  <strong>{deleteTotal} {deleteTotal === 1 ? 'item' : 'items'} in total</strong> — a
                  feature takes its stories, and the parts of it carried into later {term.many}. This cannot
                  be undone.
                </p>
              )}

              {keptChildCount > 0 && (
                <p className="text-xs text-gray-600 dark:text-gray-300 bg-gray-50 dark:bg-gray-900/40 border border-gray-200 dark:border-gray-700 rounded-md px-3 py-2 mt-2">
                  {keptChildCount} child {keptChildCount === 1 ? 'row' : 'rows'} from this file
                  {keptChildCount === 1 ? ' belongs' : ' belong'} to a kept feature and will be imported too.
                </p>
              )}

              <div className="flex justify-end gap-3 mt-6">
                <button
                  type="button"
                  onClick={() => setStep('preview')}
                  disabled={importing}
                  className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-md hover:bg-gray-50 dark:hover:bg-gray-600 disabled:opacity-50"
                >
                  Back
                </button>
                <button
                  type="button"
                  onClick={showPlan}
                  className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md"
                >
                  Review changes
                </button>
              </div>
            </>
          )}

          {/* ── Review ─────────────────────────────────────────────────────── */}
          {showReview && (
            <>
              <Dialog.Title className="text-base font-semibold text-gray-900 dark:text-gray-100 mb-1">
                What this import will do
              </Dialog.Title>
              <p className="text-xs text-gray-500 mb-3">
                Worked out by running the import against the project and rolling it back —
                this is the outcome, not an estimate.
              </p>

              {plan === null ? (
                <p className="text-sm text-gray-400">Working it out…</p>
              ) : (
                <>
                  <NeedsParentReport projectId={projectId} rows={plan.needs_parent ?? []} />
                  <ReviewList plan={plan.plan ?? []} truncated={plan.plan_truncated ?? false} />
                  <CompletionOutcome result={plan} />
                  <IterationOutcome result={plan} />
                  <OwnershipOutcome result={plan} />
                </>
              )}

              <div className="flex justify-end gap-3 mt-6">
                <button
                  type="button"
                  onClick={() => setStep(candidates.length > 0 ? 'reconcile' : 'preview')}
                  disabled={importing}
                  className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-md hover:bg-gray-50 dark:hover:bg-gray-600 disabled:opacity-50"
                >
                  Back
                </button>
                <button
                  type="button"
                  onClick={runImport}
                  disabled={plan === null || importing}
                  className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {importing ? <ImportingLabel /> : 'Confirm Import'}
                </button>
              </div>
            </>
          )}

          {/* ── Done ───────────────────────────────────────────────────────── */}
          {step === 'done' && result && (
            <>
              <Dialog.Title className="text-base font-semibold text-gray-900 dark:text-gray-100 mb-4">
                Import complete
              </Dialog.Title>

              <table className="w-full text-sm mb-2">
                <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                  <ResultRow label="Features created" value={result.created_features} />
                  <ResultRow label="Stories created" value={result.created_stories} />
                  {result.updated_features > 0 && (
                    <ResultRow label="Features updated" value={result.updated_features} />
                  )}
                  {result.updated_stories > 0 && (
                    <ResultRow label="Stories updated" value={result.updated_stories} />
                  )}
                  {result.removed_features > 0 && (
                    <ResultRow label="Features removed" value={result.removed_features} />
                  )}
                  {result.removed_stories > 0 && (
                    <ResultRow label="Stories removed" value={result.removed_stories} />
                  )}
                </tbody>
              </table>

              <CompletionOutcome result={result} />
              <IterationOutcome result={result} />
              <OwnershipOutcome result={result} done />

              {(result.items_retyped ?? 0) > 0 && (
                <p className="text-xs text-gray-500 mt-2">
                  {result.items_retyped} {result.items_retyped === 1 ? 'story' : 'stories'} converted
                  to {result.items_retyped === 1 ? 'a feature' : 'features'}
                </p>
              )}

              {(result.items_retype_skipped ?? 0) > 0 && (
                <p className="text-xs text-amber-600 dark:text-amber-400 mt-2">
                  {result.items_retype_skipped}{' '}
                  {result.items_retype_skipped === 1 ? 'story is' : 'stories are'} a feature in the
                  file — left as {result.items_retype_skipped === 1 ? 'a story' : 'stories'}
                </p>
              )}

              {(result.items_retype_blocked ?? 0) > 0 && (
                <p className="text-xs text-amber-600 dark:text-amber-400 mt-2">
                  {result.items_retype_blocked}{' '}
                  {result.items_retype_blocked === 1 ? 'feature is' : 'features are'} a story in the
                  file — features are never converted automatically
                </p>
              )}

              {(result.stories_reparented ?? 0) > 0 && (
                <p className="text-xs text-gray-500 mt-2">
                  {result.stories_reparented}{' '}
                  {result.stories_reparented === 1 ? 'story' : 'stories'} moved to the feature the
                  file names
                </p>
              )}

              {(result.stories_reparent_skipped ?? 0) > 0 && (
                <p className="text-xs text-amber-600 dark:text-amber-400 mt-2">
                  {result.stories_reparent_skipped}{' '}
                  {result.stories_reparent_skipped === 1 ? 'story sits' : 'stories sit'} under a
                  different feature than the file says — left as {result.stories_reparent_skipped === 1 ? 'it is' : 'they are'}
                </p>
              )}

              {(result.stories_parented_from_project ?? 0) > 0 && (
                <p className="text-xs text-gray-500 mt-2">
                  {result.stories_parented_from_project}{' '}
                  {result.stories_parented_from_project === 1 ? 'story' : 'stories'} linked to a
                  feature already in the project, not listed in this file
                </p>
              )}

              {(result.placeholder_moves ?? 0) > 0 && (
                <p className="text-xs text-gray-500 mt-2">
                  {result.placeholder_moves}{' '}
                  {result.placeholder_moves === 1 ? 'story' : 'stories'} moved out of
                  &quot;Unassigned&quot; to the feature the file names
                </p>
              )}

              {(result.placeholders_deleted ?? 0) > 0 && (
                <p className="text-xs text-gray-500 mt-2">
                  {result.placeholders_deleted} empty &quot;Unassigned&quot;{' '}
                  {result.placeholders_deleted === 1 ? 'placeholder' : 'placeholders'} deleted
                </p>
              )}

              <div className="mt-4">
                <NeedsParentReport projectId={projectId} rows={result.needs_parent ?? []} done />
              </div>

              <div className="flex justify-end mt-6">
                <button
                  type="button"
                  onClick={handleClose}
                  className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md"
                >
                  Close
                </button>
              </div>
            </>
          )}

          {/* ── Error ──────────────────────────────────────────────────────── */}
          {step === 'error' && (
            <>
              <Dialog.Title className="text-base font-semibold text-red-700 dark:text-red-400 mb-4">
                Import failed
              </Dialog.Title>

              {serverErrors.length > 0 ? (
                <ErrorList errors={serverErrors} />
              ) : (
                <p className="text-sm text-gray-600 dark:text-gray-300">An unexpected error occurred. Please try again.</p>
              )}

              <div className="flex justify-end mt-6">
                <button
                  type="button"
                  onClick={handleClose}
                  className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-md hover:bg-gray-50 dark:hover:bg-gray-600"
                >
                  Close
                </button>
              </div>
            </>
          )}

        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
    </TermContext.Provider>
  )
}
