import { useEffect, useMemo, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import type { ReportFormat } from '@/services/pis'
import { readBlobText, renderMarkdown } from '@/utils/markdown'

// Typography for rendered report Markdown: headings, emphasis, lists and the
// tables the reports are made of, in both themes.
const MARKDOWN_STYLES = [
  'text-sm text-gray-800 dark:text-gray-200 leading-relaxed',
  '[&_h1]:text-lg [&_h1]:font-semibold [&_h1]:mb-2',
  '[&_h2]:text-base [&_h2]:font-semibold [&_h2]:mt-5 [&_h2]:mb-1.5',
  '[&_h3]:text-sm [&_h3]:font-semibold [&_h3]:mt-3 [&_h3]:mb-1',
  '[&_p]:my-1.5 [&_em]:text-gray-500 dark:[&_em]:text-gray-400',
  '[&_ul]:list-disc [&_ul]:pl-5 [&_ul]:my-1.5 [&_ol]:list-decimal [&_ol]:pl-5',
  '[&_table]:my-2 [&_table]:border-collapse [&_table]:text-xs',
  '[&_th]:border [&_th]:border-gray-300 [&_th]:bg-gray-50 [&_th]:px-2 [&_th]:py-1 [&_th]:text-left [&_th]:font-semibold',
  '[&_td]:border [&_td]:border-gray-200 [&_td]:px-2 [&_td]:py-1',
  'dark:[&_th]:border-gray-600 dark:[&_th]:bg-gray-700 dark:[&_td]:border-gray-700',
  '[&_code]:font-mono [&_code]:text-xs',
].join(' ')

/** The text of the shown Markdown file; undefined while it is being read. */
function useMarkdownText(blob: Blob | undefined, isMarkdown: boolean): string | undefined {
  const [text, setText] = useState<string>()
  useEffect(() => {
    if (!blob || !isMarkdown) {
      setText(undefined)
      return
    }
    let current = true
    readBlobText(blob).then((t) => { if (current) setText(t) }, () => { if (current) setText('') })
    return () => { current = false }
  }, [blob, isMarkdown])
  return text
}

function shownReportFormat(file: Blob | undefined, requested: ReportFormat): ReportFormat {
  if (file?.type.includes('pdf')) return 'pdf'
  if (file?.type.includes('markdown')) return 'markdown'
  return requested
}

interface ReportBodyProps {
  readonly format: ReportFormat
  readonly url: string
  readonly text: string | undefined
  readonly showSource: boolean
  readonly title: string
  /** Tailwind height class: the pane in the dialog, or the full-screen view. */
  readonly heightClass: string
}

function ReportBody({ format, url, text, showSource, title, heightClass }: ReportBodyProps) {
  const html = useMemo(() => (text === undefined ? '' : renderMarkdown(text)), [text])
  if (format === 'pdf') {
    // The browser's own PDF viewer: page scrolling and zoom come with it.
    return <iframe src={`${url}#view=FitH`} title={title} className={`w-full ${heightClass} rounded-sm bg-white`} />
  }
  if (showSource) {
    return (
      <pre
        aria-label={title}
        className={`${heightClass} overflow-auto whitespace-pre-wrap wrap-break-word rounded-sm bg-white dark:bg-gray-900 p-4 text-xs font-mono text-gray-800 dark:text-gray-200`}
      >
        {text}
      </pre>
    )
  }
  return (
    <div
      role="document"
      aria-label={title}
      className={`${heightClass} overflow-auto rounded-sm bg-white dark:bg-gray-900 p-4 ${MARKDOWN_STYLES}`}
      // Sanitised by renderMarkdown (DOMPurify).
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}

interface Props {
  /** Object URL of the shown report (the previous render while a new one loads). */
  readonly url: string | undefined
  /** The shown report file itself, read for the Markdown view. */
  readonly file: Blob | undefined
  readonly format: ReportFormat
  /** e.g. "Planning readout". */
  readonly reportLabel: string
  readonly isUpdating: boolean
  readonly isError: boolean
}

/** Live preview of a report: the real PDF, or the Markdown formatted or as source. */
export function ReportPreviewPane({ url, file, format, reportLabel, isUpdating, isError }: Props) {
  const [showSource, setShowSource] = useState(false)
  const [enlarged, setEnlarged] = useState(false)
  // Render by what is on screen, not what was asked for: right after switching
  // Markdown → PDF the previous (Markdown) render is still shown until the PDF arrives.
  const shownFormat = shownReportFormat(file, format)
  const isMarkdown = shownFormat === 'markdown'
  const text = useMarkdownText(file, isMarkdown)
  const ready = url !== undefined && (!isMarkdown || text !== undefined)
  const title = `Preview of the ${reportLabel} report`

  let status = ''
  if (isUpdating) status = 'Updating…'

  return (
    <section aria-label="Preview" className="flex flex-col min-w-0">
      <div className="flex items-center justify-between gap-3 mb-2">
        <h3 className="text-sm font-medium text-gray-800 dark:text-gray-100">Preview</h3>
        <div className="flex items-center gap-3">
          <span role="status" className="text-xs text-gray-500 dark:text-gray-400">{status}</span>
          {isMarkdown && (
            <button
              type="button"
              aria-pressed={showSource}
              onClick={() => setShowSource((v) => !v)}
              className="text-xs font-medium text-blue-600 hover:text-blue-800 dark:text-blue-400"
            >
              {showSource ? 'Show formatted' : 'Show source'}
            </button>
          )}
          {ready && (
            <button
              type="button"
              onClick={() => setEnlarged(true)}
              className="text-xs font-medium text-blue-600 hover:text-blue-800 dark:text-blue-400"
            >
              Enlarge
            </button>
          )}
        </div>
      </div>

      <div className={`rounded-md border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 p-2 transition-opacity ${isUpdating && ready ? 'opacity-60' : ''}`}>
        {ready && url ? (
          <ReportBody format={shownFormat} url={url} text={text} showSource={showSource} title={title} heightClass="h-[55vh]" />
        ) : (
          <p className="flex h-[55vh] items-center justify-center px-6 text-center text-xs text-gray-500 dark:text-gray-400">
            {isError ? 'The preview could not be rendered. You can still export.' : 'Rendering preview…'}
          </p>
        )}
      </div>

      {ready && (
        <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">
          {isError
            ? 'The preview could not be updated, so it may not match the current options.'
            : 'This is exactly what will be exported.'}
        </p>
      )}

      <Dialog.Root open={enlarged} onOpenChange={setEnlarged}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 bg-black/60 z-60" />
          <Dialog.Content className="fixed inset-4 z-70 flex flex-col rounded-lg bg-white dark:bg-gray-900 shadow-xl">
            <div className="flex items-center justify-between px-4 py-2 border-b border-gray-200 dark:border-gray-700">
              <Dialog.Title className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                Preview: {reportLabel}
              </Dialog.Title>
              <Dialog.Close className="px-3 py-1 text-sm text-gray-600 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200">
                Close
              </Dialog.Close>
            </div>
            <Dialog.Description className="sr-only">The report at full size.</Dialog.Description>
            <div className="flex-1 min-h-0 p-4 bg-gray-50 dark:bg-gray-800">
              {url && (
                <ReportBody format={shownFormat} url={url} text={text} showSource={showSource} title={title} heightClass="h-full" />
              )}
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </section>
  )
}
