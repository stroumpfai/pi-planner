import { useProject } from '@/hooks/useProjects'
import { saveExport } from '@/services/saveExport'
import { toast } from '@/stores/toastStore'
import type { NeedsParentRow } from '@/types'
import { copyToClipboard } from '@/utils/clipboard'
import { exportFilename } from '@/utils/exportFilename'
import { itemTypeLabel, needsParentCsv, needsParentIds, needsParentReason } from '@/utils/needsParent'
import { buildWorkItemUrl } from '@/utils/workItemUrl'

interface Props {
  readonly projectId: string
  readonly rows: readonly NeedsParentRow[]
  /** Past tense once the import has run: "were not imported". */
  readonly done?: boolean
}

/**
 * The rows an import sets aside because their parent is missing or wrong
 * (ADR 0017), as the PO's to-do list for Azure DevOps or Jira.
 *
 * Never folded away like unchanged rows: each one is work the planner will not
 * see until it is fixed at the source and the file is imported again.
 */
export function NeedsParentReport(props: Props) {
  // Nothing to report is the common case; it needs no project lookup.
  return props.rows.length === 0 ? null : <Report {...props} />
}

function Report({ projectId, rows, done = false }: Props) {
  const project = useProject(projectId).data

  const linkFor = (id: number | null) =>
    buildWorkItemUrl(project?.azure_devops_url, project?.work_item_path_template, id)

  async function download() {
    const csv = needsParentCsv(rows, linkFor)
    try {
      await saveExport(
        { filename: exportFilename(project?.name, '', 'needs parent', 'csv'), mimeType: 'text/csv', description: 'CSV file' },
        async () => new Blob([csv], { type: 'text/csv;charset=utf-8' }),
      )
    } catch {
      toast.error('Could not save the list')
    }
  }

  const count = rows.length
  return (
    <section aria-labelledby="needs-parent-heading" className="mb-4 rounded-md border border-amber-200 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/30">
      <header className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-amber-200 dark:border-amber-800">
        <h3 id="needs-parent-heading" className="text-sm font-medium text-amber-900 dark:text-amber-200 flex-1 min-w-0">
          {done ? 'Not imported' : 'Won’t be imported'} — {count} {count === 1 ? 'item needs' : 'items need'} a parent or an ID
        </h3>
        <button
          type="button"
          onClick={() => copyToClipboard(needsParentIds(rows), 'IDs copied')}
          className="text-xs font-medium text-amber-900 dark:text-amber-200 hover:underline"
        >
          Copy IDs
        </button>
        <button
          type="button"
          onClick={() => void download()}
          className="text-xs font-medium text-amber-900 dark:text-amber-200 hover:underline"
        >
          Download list
        </button>
      </header>
      <p className="px-3 pt-2 text-xs text-amber-900/80 dark:text-amber-200/80">
        Every story needs a feature, and every feature an Epic. Fix these in your tracker and
        import the file again; until then the planner leaves them as they are.
      </p>
      <ul className="max-h-56 overflow-y-auto divide-y divide-amber-100 dark:divide-amber-900 px-3 py-1">
        {rows.map((r) => {
          const url = linkFor(r.user_id)
          return (
            <li key={r.row} className="py-1.5 text-xs">
              <span className="block text-gray-800 dark:text-gray-100 wrap-break-word">
                <span className="text-gray-400">Line {r.row} · {itemTypeLabel(r.item_type)} </span>
                {r.user_id !== null && (
                  url
                    ? <a href={url} target="_blank" rel="noopener noreferrer" className="font-mono text-blue-600 hover:underline">[{r.user_id}] ↗</a>
                    : <span className="font-mono text-gray-400">[{r.user_id}]</span>
                )}{' '}
                {r.title}
              </span>
              <span className="block text-amber-800 dark:text-amber-300">
                {needsParentReason(r)}
                {r.current_feature != null && (
                  <span className="text-gray-500 dark:text-gray-400"> · still under “{r.current_feature}” here</span>
                )}
              </span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
