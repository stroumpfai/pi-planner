import type { Feature } from '@/types'

interface Props {
  readonly feature: Pick<Feature, 'is_placeholder'>
}

/**
 * Marks an "Unassigned" feature the CSV import used to file parentless stories
 * under (ADR 0017). Its stories have no parent at the source: fixing them there
 * and importing again moves them out, and the import deletes it once it is empty.
 */
export function PlaceholderBadge({ feature }: Props) {
  if (!feature.is_placeholder) return null
  return (
    <span
      title="Holds stories with no parent in your tracker. Fix them there and import again: they move out, and this placeholder goes once it is empty."
      className="ml-1.5 inline-block align-middle text-[10px] uppercase tracking-wide font-medium rounded-sm px-1 py-px bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300"
    >
      Placeholder
    </span>
  )
}
