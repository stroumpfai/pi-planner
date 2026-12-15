import { canChooseFolder } from '@/services/saveExport'

interface Props {
  /** The default name the file is saved under, extension included. */
  readonly filename: string
  readonly exporting: boolean
  readonly onCancel: () => void
  readonly onExport: () => void
}

/** The bottom of the export dialogs: where the file will go, Cancel and Export. */
export function ExportFooter({ filename, exporting, onCancel, onExport }: Props) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pt-4">
      <p className="flex-1 min-w-[200px] text-xs text-gray-500 dark:text-gray-400">
        {canChooseFolder() ? (
          <>Next, choose where to save <span className="font-medium text-gray-700 dark:text-gray-300">{filename}</span>.</>
        ) : (
          <>Downloads as <span className="font-medium text-gray-700 dark:text-gray-300">{filename}</span>.</>
        )}
      </p>
      <div className="flex gap-2 ml-auto">
        <button
          type="button"
          onClick={onCancel}
          className="px-3 py-1.5 text-sm text-gray-600 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={onExport}
          disabled={exporting}
          className="px-4 py-1.5 text-sm bg-blue-600 text-white rounded-sm hover:bg-blue-700 disabled:opacity-50"
        >
          {exporting ? 'Exporting…' : 'Export'}
        </button>
      </div>
    </div>
  )
}
