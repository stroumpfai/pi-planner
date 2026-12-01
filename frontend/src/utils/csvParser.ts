import Papa from 'papaparse'
import { EFFORT_VALUES } from '@/constants/effort'
import {
  detectDateFormat, toIsoDate,
  type DateCell, type DateFormat, type DateFormatDetection,
} from '@/utils/dateFormat'
import { parentlessRows, type ProjectIds } from '@/utils/needsParent'

// ── Types ─────────────────────────────────────────────────────────────────────

export type ItemType = 'feature' | 'story' | 'bug'

export interface ParsedRow {
  rowNumber: number       // 1-based file line number (header = 1, first data row = 2)
  itemType: ItemType
  userId: number | null
  title: string
  effort: number | null
  parentId: number | null
  state: string           // raw State cell, trimmed; '' when blank
  /** Raw, trimmed `Closed Date` cell, else `Resolved Date`, else ''. Never `Changed Date`.
   *  Still in the exporting machine's format — read it with `completedOnFor`. */
  completion: string
  /** Raw, trimmed `Iteration Path` cell; '' when blank or when the column is absent. */
  iteration: string
  /** Raw, trimmed `Area Path` cell; '' when blank or when the column is absent. */
  areaPath: string
  /** `Committed` reads Yes. False when blank or when the column is absent. */
  committed: boolean
  /** Raw, trimmed `State Change Date` cell, in the file's format — read it with `isoDateFor`. */
  stateChange: string
  /** Feature rows only: the title of the Epic its Parent names, when the file lists
   *  that Epic. Null when it does not, which keeps the title the planner has. */
  epicTitle: string | null
}

export interface ParseError {
  row: number
  message: string
}

export interface ParseResult {
  /**
   * Every active (non-Removed) row in the file. Child rows of a Removed feature are
   * among them: the import sets them aside and reports them, unless the reconcile
   * step keeps their feature (see `goneFeatureIds`).
   */
  rows: ParsedRow[]
  totalRows: number       // all data rows before any filtering
  removedCount: number    // rows dropped because State is 'Removed' (any case)
  removedItems: ParsedRow[]         // Removed rows that carry a valid ID (candidates for deletion)
  removedFeatureIds: number[]       // IDs of the Removed rows that are features
  hasStateColumn: boolean // false when the file has no State header at all
  /** True when the header has `Closed Date` or `Resolved Date`: the import then owns
   *  every row's completion date (a blank pair clears it). False leaves them alone. */
  hasCompletionColumns: boolean
  /** True when the header has `Iteration Path`: the import may then place items on the
   *  PI board. False leaves every placement alone. */
  hasIterationColumn: boolean
  /** Which Azure DevOps-only columns the header has. Each false leaves that field alone
   *  on every item. Parent is not optional: a file without it is refused. */
  hasAreaPathColumn: boolean
  hasCommittedColumn: boolean
  hasStateChangeDateColumn: boolean
  /** Epic rows: never imported as items, only read for their titles. */
  epicCount: number
  /** The Epic rows' IDs: a story whose Parent is one of them has no feature. */
  epicIds: number[]
  /** The file's one date format, judged from every cell of every `*Date` column. */
  dateFormat: DateFormatDetection
  errors: ParseError[]
}

export interface ImportPreview {
  totalRows: number
  removedRows: number
  featureCount: number    // features that will import (rows set aside not counted)
  storyCount: number      // stories and bugs that will import
  /** Rows set aside because their parent is missing or wrong (ADR 0017). */
  needsParentCount: number
  hasStateColumn: boolean
  stateValues: string[]   // distinct States found, first-seen spelling, in discovery order
  hasCompletionColumns: boolean
  dateFormat: DateFormatDetection
  completionCount: number // imported rows carrying a completion date
  hasIterationColumn: boolean
  iterationCount: number  // imported rows with a non-blank Iteration Path
  epicCount: number       // Epic rows, read for the titles of their features' Epic
  errors: ParseError[]
  hasErrors: boolean
}

// ── Column name constants ─────────────────────────────────────────────────────

const COL_STATE = 'State'
const COL_ID = 'ID'
const COL_TYPE = 'Work Item Type'
/** `Title 1`, `Title 2`, … — one per level of the Azure DevOps tree query. */
const COL_TITLE = /^Title (\d+)$/
const COL_EFFORT = 'Effort'
const COL_PARENT = 'Parent'
const COL_CLOSED_DATE = 'Closed Date'
const COL_RESOLVED_DATE = 'Resolved Date'
const COL_ITERATION = 'Iteration Path'
const COL_AREA_PATH = 'Area Path'
const COL_COMMITTED = 'Committed'
const COL_STATE_CHANGE_DATE = 'State Change Date'
const TYPE_EPIC = 'Epic'

/** Any column whose header ends in "Date" is a date column, and evidence for the
 *  file's format even when it is never imported (`Changed Date`, `Created Date`…). */
const DATE_COLUMN = /date$/i

const ITEM_TYPE_MAP: Record<string, ItemType> = {
  'Feature': 'feature',
  'Product Backlog Item': 'story',
  'Bug': 'bug',
}

const USER_ID_MIN = 1
const USER_ID_MAX = 999_999

// ── Field parsers ─────────────────────────────────────────────────────────────

/** The header's title columns, shallowest level first. */
function titleColumns(fields: readonly string[]): string[] {
  return fields
    .filter((f) => COL_TITLE.test(f))
    .sort((a, b) => Number(COL_TITLE.exec(a)?.[1]) - Number(COL_TITLE.exec(b)?.[1]))
}

/**
 * A tree query writes each title into the column for the item's depth, so the title
 * is the deepest non-empty one. The same rule reads both exports: with Epic rows a
 * feature sits in `Title 2` and its stories in `Title 3`; without, they are one
 * column shallower. A story with no parent is at the top in either.
 */
function resolveTitle(raw: Record<string, string>, columns: readonly string[]): string {
  for (let i = columns.length - 1; i >= 0; i--) {
    const title = (raw[columns[i]] ?? '').trim()
    if (title !== '') return title
  }
  return ''
}

function parseUserId(
  raw: string,
  rowNumber: number,
  errors: ParseError[],
): number | null {
  const s = raw.trim()
  if (s === '') return null
  if (!/^\d+$/.test(s)) {
    errors.push({ row: rowNumber, message: `ID "${s}" is not a valid integer` })
    return null
  }
  const n = Number.parseInt(s, 10)
  if (n < USER_ID_MIN || n > USER_ID_MAX) {
    errors.push({ row: rowNumber, message: `ID ${n} is out of range (1–999 999)` })
    return null
  }
  return n
}

function parseEffort(
  raw: string,
  rowNumber: number,
  errors: ParseError[],
): number | null {
  const s = raw.trim().replace(',', '.')  // accept "0,5" (comma decimal, quoted CSV cell)
  if (s === '') return null
  const n = Number(s)
  if (Number.isNaN(n)) {
    errors.push({ row: rowNumber, message: `effort "${raw.trim()}" is not a valid number` })
    return null
  }
  if (!(EFFORT_VALUES as readonly number[]).includes(n)) {
    errors.push({
      row: rowNumber,
      message: `effort ${n} is not an allowed value (${EFFORT_VALUES.join(', ')})`,
    })
    return null
  }
  return n
}

/**
 * The forms Azure DevOps writes into a Parent cell.
 *
 * Exports differ by query and by tenant: a bare ID, an ID with the parent's title
 * after it, sometimes with a `#`. All of those identify a parent. A cell holding
 * only a title identifies nothing, and is the case this pattern exists to reject
 * — `Number.parseInt` returned null for it, which read as "no parent".
 *
 * The trailing `\b` is what separates `101: Auth` (a parent) from `101abc` (a
 * typo): digits have to end at a boundary, not run into other word characters.
 */
const PARENT_ID = /^#?(\d+)\b/

/** Extract a parent ID without judgement — for Removed rows, which are not imported. */
function parseParentIdLenient(raw: string): number | null {
  const match = PARENT_ID.exec(raw.trim())
  return match ? Number.parseInt(match[1], 10) : null
}

/**
 * A blank Parent reads as no parent, which the import sets aside and reports
 * (ADR 0017). Anything else is held to the same rule as the ID column: it must
 * name an ID in range, or the file itself is wrong.
 */
function parseParentId(
  raw: string,
  rowNumber: number,
  errors: ParseError[],
): number | null {
  const s = raw.trim()
  if (s === '') return null

  const match = PARENT_ID.exec(s)
  if (!match) {
    errors.push({ row: rowNumber, message: `Parent "${s}" does not name an ID` })
    return null
  }

  const n = Number.parseInt(match[1], 10)
  if (n < USER_ID_MIN || n > USER_ID_MAX) {
    errors.push({ row: rowNumber, message: `Parent ID ${n} is out of range (1–999 999)` })
    return null
  }
  return n
}

/**
 * The completion date as written in the file: `Closed Date`, falling back to
 * `Resolved Date` when that is blank. `Changed Date` is never used — it records the
 * last edit, not the finish (spec §4.3).
 */
function resolveCompletion(raw: Record<string, string>): string {
  const closed = (raw[COL_CLOSED_DATE] ?? '').trim()
  return closed === '' ? (raw[COL_RESOLVED_DATE] ?? '').trim() : closed
}

/** Every non-empty cell of every date column, in file order — Removed rows included,
 *  since they come from the same export. */
function collectDateCells(
  dataRows: readonly Record<string, string>[],
  fields: readonly string[],
): DateCell[] {
  const dateColumns = fields.filter((f) => DATE_COLUMN.test(f.trim()))
  const cells: DateCell[] = []
  dataRows.forEach((raw, index) => {
    for (const column of dateColumns) {
      const value = (raw[column] ?? '').trim()
      if (value !== '') cells.push({ row: index + 2, column, value })
    }
  })
  return cells
}

/**
 * A row's completion date as `YYYY-MM-DD`, read under the file's format. Null when
 * the row has no completion cell, no format has been settled, or the cell cannot be
 * read under that format.
 */
export function completedOnFor(row: ParsedRow, format: DateFormat | null): string | null {
  return isoDateFor(row.completion, format)
}

/** A raw date cell as `YYYY-MM-DD` under the file's format; null as for `completedOnFor`. */
export function isoDateFor(cell: string, format: DateFormat | null): string | null {
  if (cell === '' || format === null) return null
  return toIsoDate(cell, format)
}

/** Parse an ID without surfacing errors — used for Removed rows, which aren't imported. */
function parseUserIdLenient(raw: string): number | null {
  const s = raw.trim()
  if (!/^\d+$/.test(s)) return null
  const n = Number.parseInt(s, 10)
  return n >= USER_ID_MIN && n <= USER_ID_MAX ? n : null
}

// ── Main parser ───────────────────────────────────────────────────────────────

export function parseImportCSV(text: string): ParseResult {
  const parsed = Papa.parse<Record<string, string>>(text, {
    header: true,
    skipEmptyLines: true,
  })

  const errors: ParseError[] = []

  // Surface papaparse structural errors as row 0 (file-level)
  for (const e of parsed.errors) {
    errors.push({ row: e.row == null ? 0 : e.row + 2, message: e.message })
  }

  const allDataRows = parsed.data
  const totalRows = allDataRows.length

  // A file with no State column says nothing about State, so the import must leave it
  // alone rather than read every row as blank and clear the whole project.
  const fields = parsed.meta.fields ?? []
  const hasStateColumn = fields.includes(COL_STATE)

  // Same three-way rule as State, over the two completion columns taken together.
  const hasCompletionColumns =
    fields.includes(COL_CLOSED_DATE) || fields.includes(COL_RESOLVED_DATE)

  const hasIterationColumn = fields.includes(COL_ITERATION)
  const titles = titleColumns(fields)

  // Epics are not items here. Read first, so a feature finds its Epic's title
  // wherever in the file the Epic row sits.
  const epicTitles = new Map<number, string>()
  const epicIds: number[] = []
  let epicCount = 0
  for (const raw of allDataRows) {
    if ((raw[COL_TYPE] ?? '').trim() !== TYPE_EPIC) continue
    epicCount++
    const id = parseUserIdLenient(raw[COL_ID] ?? '')
    const title = resolveTitle(raw, titles)
    if (id !== null) epicIds.push(id)
    if (id !== null && title !== '') epicTitles.set(id, title)
  }

  // Every story belongs to a feature and every feature to an Epic, so a file that
  // can't say which is refused rather than imported with every row set aside.
  if (fields.length > 0 && !fields.includes(COL_PARENT)) {
    errors.push({
      row: 0,
      message: 'The file has no Parent column — add it to the export: every story needs its feature, and every feature its Epic',
    })
  }

  // One file, one format: judged from the whole file before any row is read.
  const dateFormat = detectDateFormat(collectDateCells(allDataRows, fields))
  if (dateFormat.kind === 'none') {
    for (const cell of dateFormat.offending) {
      errors.push({
        row: cell.row,
        message: `${cell.column} "${cell.value}": no single date format reads every date in this file`,
      })
    }
  }

  const rows: ParsedRow[] = []
  const removedItems: ParsedRow[] = []
  let removedCount = 0

  allDataRows.forEach((raw, index) => {
    const rowNumber = index + 2  // +1 for 0-based, +1 for header row
    if ((raw[COL_TYPE] ?? '').trim() === TYPE_EPIC) return

    // Filter removed items (case-insensitive). Capture those with a valid ID so the
    // caller can reconcile them against items already in the project.
    if ((raw[COL_STATE] ?? '').trim().toLowerCase() === 'removed') {
      removedCount++
      const itemType = ITEM_TYPE_MAP[(raw[COL_TYPE] ?? '').trim()]
      const userId = parseUserIdLenient(raw[COL_ID] ?? '')
      if (itemType !== undefined && userId !== null) {
        removedItems.push({
          rowNumber,
          itemType,
          userId,
          title: resolveTitle(raw, titles),
          effort: null,
          parentId: parseParentIdLenient(raw[COL_PARENT] ?? ''),
          state: '',
          completion: '',
          iteration: '',
          areaPath: '',
          committed: false,
          stateChange: '',
          epicTitle: null,
        })
      }
      return
    }

    const rawType = (raw[COL_TYPE] ?? '').trim()
    const itemType = ITEM_TYPE_MAP[rawType]

    if (itemType === undefined) {
      errors.push({ row: rowNumber, message: `unknown Work Item Type "${rawType}"` })
      return
    }

    const title = resolveTitle(raw, titles)
    if (title === '') {
      errors.push({ row: rowNumber, message: 'missing title' })
    }

    const userId = parseUserId(raw[COL_ID] ?? '', rowNumber, errors)
    const effort = parseEffort(raw[COL_EFFORT] ?? '', rowNumber, errors)
    const parentId = parseParentId(raw[COL_PARENT] ?? '', rowNumber, errors)

    rows.push({
      rowNumber,
      itemType,
      userId,
      title,
      effort,
      parentId,
      state: (raw[COL_STATE] ?? '').trim(),
      completion: resolveCompletion(raw),
      iteration: (raw[COL_ITERATION] ?? '').trim(),
      areaPath: (raw[COL_AREA_PATH] ?? '').trim(),
      committed: /^(yes|true|1)$/i.test((raw[COL_COMMITTED] ?? '').trim()),
      stateChange: (raw[COL_STATE_CHANGE_DATE] ?? '').trim(),
      epicTitle: itemType === 'feature' && parentId !== null
        ? epicTitles.get(parentId) ?? null
        : null,
    })
  })

  const removedFeatureIds = removedItems
    .filter((r) => r.itemType === 'feature')
    .map((r) => r.userId as number)

  // Intra-file duplicate ID check (across all active rows)
  const seenIds = new Map<number, number>()  // id → first rowNumber
  for (const row of rows) {
    if (row.userId === null) continue
    const first = seenIds.get(row.userId)
    if (first === undefined) {
      seenIds.set(row.userId, row.rowNumber)
    } else {
      errors.push({
        row: row.rowNumber,
        message: `ID ${row.userId} appears more than once in this file (first at row ${first})`,
      })
    }
  }

  return {
    rows, totalRows, removedCount, removedItems, removedFeatureIds,
    hasStateColumn, hasCompletionColumns, hasIterationColumn,
    hasAreaPathColumn: fields.includes(COL_AREA_PATH),
    hasCommittedColumn: fields.includes(COL_COMMITTED),
    hasStateChangeDateColumn: fields.includes(COL_STATE_CHANGE_DATE),
    epicCount, epicIds, dateFormat, errors,
  }
}

// ── Removed features ──────────────────────────────────────────────────────────

/**
 * The Removed features that are going: every one the reconcile step did not keep.
 *
 * Their child rows in the file have no feature left to go under, so the import
 * sets them aside and names the reason. A kept feature's children import as usual.
 */
export function goneFeatureIds(
  result: ParseResult,
  keptFeatureIds: ReadonlySet<number> = new Set(),
): number[] {
  return result.removedFeatureIds.filter((id) => !keptFeatureIds.has(id))
}

// ── Preview builder ───────────────────────────────────────────────────────────

const NO_PROJECT: ProjectIds = { featureIds: new Set(), storyIds: new Set(), epicIds: new Set() }

/**
 * Summarise what an import would do.
 *
 * `project` is what the project already holds. The backend resolves a story's
 * Parent against it as well as against the file, so a preview that ignored it
 * would set aside rows the import is going to take.
 */
export function buildPreview(result: ParseResult, project: ProjectIds = NO_PROJECT): ImportPreview {
  // Reconcile has not happened yet, so preview the default: every Removed feature goes.
  const rows = result.rows
  const setAside = parentlessRows(
    rows, project, new Set(result.epicIds), new Set(goneFeatureIds(result)),
  )
  const importing = rows.filter((r) => !setAside.has(r.rowNumber))
  const featureCount = importing.filter((r) => r.itemType === 'feature').length
  const storyCount = importing.length - featureCount

  // Distinct States across all three lists, deduped the same way the backend does.
  const seenStates = new Map<string, string>()
  for (const row of rows) {
    const key = row.state.trim().toLowerCase()
    if (key !== '' && !seenStates.has(key)) seenStates.set(key, row.state.trim())
  }

  return {
    totalRows: result.totalRows,
    removedRows: result.removedCount,
    featureCount,
    storyCount,
    needsParentCount: setAside.size,
    hasStateColumn: result.hasStateColumn,
    stateValues: [...seenStates.values()],
    hasCompletionColumns: result.hasCompletionColumns,
    dateFormat: result.dateFormat,
    completionCount: rows.filter((r) => r.completion !== '').length,
    hasIterationColumn: result.hasIterationColumn,
    iterationCount: rows.filter((r) => r.iteration !== '').length,
    epicCount: result.epicCount,
    errors: result.errors,
    hasErrors: result.errors.length > 0,
  }
}
