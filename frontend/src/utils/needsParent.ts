import type { NeedsParentReason, NeedsParentRow } from '@/types'
import type { ParsedRow } from '@/utils/csvParser'

// Rows the CSV import sets aside because their parent is missing or wrong
// (docs/adr/0017-the-csv-import-refuses-parentless-items.md).
//
// The backend is the judge: `parentless_rows` in backend/app/services/csv_parents.py
// decides, and the review lists what it decided. `parentlessRows` below mirrors it
// only so the preview, before any request, can say how many rows will wait. Keep
// the two in step; the review is what the user acts on.

export interface ProjectIds {
  readonly featureIds: ReadonlySet<number>
  readonly storyIds: ReadonlySet<number>
  /** The Epic IDs the project's features carry. */
  readonly epicIds: ReadonlySet<number>
}

export interface Verdict {
  readonly reason: NeedsParentReason
  readonly parentId: number | null
}

/** Row number → why the row is set aside. Rows not in the map import. */
export function parentlessRows(
  rows: readonly ParsedRow[],
  project: ProjectIds,
  fileEpicIds: ReadonlySet<number>,
  removedFeatureIds: ReadonlySet<number>,
): Map<number, Verdict> {
  const featureRows = rows.filter((r) => r.itemType === 'feature')
  const storyRows = rows.filter((r) => r.itemType !== 'feature')
  const ids = (list: readonly ParsedRow[]) =>
    list.map((r) => r.userId).filter((id): id is number => id !== null)
  const featureIds = new Set([...project.featureIds, ...ids(featureRows)])
  const storyIds = new Set([...project.storyIds, ...ids(storyRows)])

  const result = new Map<number, Verdict>()
  for (const row of featureRows) {
    const reason = featureVerdict(row, featureIds, storyIds)
    if (reason !== null) result.set(row.rowNumber, { reason, parentId: row.parentId })
  }

  const notImported = new Set(
    featureRows
      .filter((r) => result.has(r.rowNumber) && r.userId !== null && !project.featureIds.has(r.userId))
      .map((r) => r.userId as number),
  )
  // A feature row set aside only for its missing ID still names a real Epic.
  const epicIds = new Set([
    ...fileEpicIds,
    ...project.epicIds,
    ...featureRows
      .filter((r) => (result.get(r.rowNumber)?.reason ?? 'no_id') === 'no_id' && r.parentId !== null)
      .map((r) => r.parentId as number),
  ])

  const known: KnownIds = { removedFeatureIds, notImported, featureIds, epicIds, storyIds }
  for (const row of storyRows) {
    const reason = storyVerdict(row, known)
    if (reason !== null) result.set(row.rowNumber, { reason, parentId: row.parentId })
  }
  return result
}

/** A feature's Parent is its Epic; anything that is not a known feature or story
 *  is taken as one, since the older export lists no Epic rows to confirm it. */
function featureVerdict(
  row: ParsedRow,
  featureIds: ReadonlySet<number>,
  storyIds: ReadonlySet<number>,
): NeedsParentReason | null {
  const parent = row.parentId
  if (parent === null) return 'no_parent'
  if (featureIds.has(parent)) return 'parent_is_feature'
  if (storyIds.has(parent)) return 'parent_is_story'
  return row.userId === null ? 'no_id' : null
}

interface KnownIds {
  readonly removedFeatureIds: ReadonlySet<number>
  readonly notImported: ReadonlySet<number>
  readonly featureIds: ReadonlySet<number>
  readonly epicIds: ReadonlySet<number>
  readonly storyIds: ReadonlySet<number>
}

function storyVerdict(row: ParsedRow, known: KnownIds): NeedsParentReason | null {
  const parent = row.parentId
  if (parent === null) return 'no_parent'
  if (known.removedFeatureIds.has(parent)) return 'parent_removed'
  if (known.notImported.has(parent)) return 'parent_not_imported'
  if (known.featureIds.has(parent)) return row.userId === null ? 'no_id' : null
  if (known.epicIds.has(parent)) return 'parent_is_epic'
  if (known.storyIds.has(parent)) return 'parent_is_story'
  return 'parent_not_found'
}

/** What the PO has to fix at the source, in a few words. */
export function needsParentReason(row: Pick<NeedsParentRow, 'reason' | 'parent_id' | 'item_type'>): string {
  const isFeature = row.item_type === 'feature'
  const wanted = isFeature ? 'an Epic' : 'a feature'
  const id = row.parent_id ?? ''
  switch (row.reason) {
    case 'no_parent': return isFeature ? 'No Epic' : 'No parent feature'
    case 'parent_not_found': return `Parent ${id} is not in the file or the project`
    case 'parent_is_epic': return `Parent ${id} is an Epic, not a feature`
    case 'parent_is_feature': return `Parent ${id} is a feature, not an Epic`
    case 'parent_is_story': return `Parent ${id} is a story, not ${wanted}`
    case 'parent_removed': return `Its feature ${id} is being removed`
    case 'parent_not_imported': return `Its feature ${id} is not imported either`
    case 'no_id': return 'No ID'
  }
}

const TYPE_LABEL: Record<string, string> = { feature: 'Feature', story: 'Story', bug: 'Bug' }

export function itemTypeLabel(itemType: string): string {
  return TYPE_LABEL[itemType] ?? itemType
}

function csvCell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}

/**
 * The report as a CSV file, for working through in Azure DevOps or Jira.
 * `linkFor` builds the item's link, or returns null when the project has none.
 */
export function needsParentCsv(
  rows: readonly NeedsParentRow[],
  linkFor: (id: number | null) => string | null,
): string {
  const header = ['Line', 'ID', 'Type', 'Title', 'Reason', 'Link', 'Now under']
  const lines = rows.map((r) => [
    String(r.row),
    r.user_id === null ? '' : String(r.user_id),
    itemTypeLabel(r.item_type),
    r.title,
    needsParentReason(r),
    linkFor(r.user_id) ?? '',
    r.current_feature ?? '',
  ])
  return [header, ...lines].map((cells) => cells.map(csvCell).join(',')).join('\r\n') + '\r\n'
}

/** The IDs, comma-separated, for an ADO `ID In (…)` query or a Jira `key in (…)`. */
export function needsParentIds(rows: readonly NeedsParentRow[]): string {
  return [...new Set(rows.map((r) => r.user_id).filter((id): id is number => id !== null))].join(', ')
}
