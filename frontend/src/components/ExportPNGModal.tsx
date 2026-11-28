import { useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { fetchPIPNG, DEFAULT_EXPORT_PNG_OPTIONS } from '@/services/pis'
import type { ExportPNGOptions, ExportPNGLayout } from '@/services/pis'
import { useSettingsStore } from '@/stores/settingsStore'
import { saveExport } from '@/services/saveExport'
import { useExportPreview } from '@/hooks/useExportPreview'
import { ExportFooter } from '@/components/ExportFooter'
import { exportFilename, PNG_LAYOUT_FILE_LABELS } from '@/utils/exportFilename'
import { toast } from '@/stores/toastStore'
// Rendered from a demo PI by scripts/export_samples.py; re-run it when the renderer's look changes.
import roadmapSample from '@/assets/export-samples/roadmap.png'
import listSample from '@/assets/export-samples/list.png'
import heatmapSample from '@/assets/export-samples/heatmap.png'
import compositionSample from '@/assets/export-samples/composition.png'

const STORAGE_KEY = 'pi-export-png-options'

interface LayoutInfo {
  readonly value: ExportPNGLayout
  readonly label: string
  readonly description: string
  readonly sample: string
}

const LAYOUTS: readonly LayoutInfo[] = [
  {
    value: 'roadmap',
    label: 'Roadmap bars',
    description: 'Best for stakeholders: which team works when, at a glance',
    sample: roadmapSample,
  },
  {
    value: 'list',
    label: 'PBI list',
    description: 'Best for teams: every PBI, column by column',
    sample: listSample,
  },
  {
    value: 'heatmap',
    label: 'Heatmap',
    description: 'Best for spotting overloaded teams per sprint',
    sample: heatmapSample,
  },
  {
    value: 'composition',
    label: 'Composition',
    description: 'Best for checking the PBI vs. bug balance per team',
    sample: compositionSample,
  },
]

/**
 * The dialog's last saved options. Event lines start from the board's own "Show
 * event lines" setting until this dialog has saved a choice of its own.
 */
function loadOptions(): ExportPNGOptions {
  const defaults = { ...DEFAULT_EXPORT_PNG_OPTIONS, showEventLines: useSettingsStore.getState().showEventLines }
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) return { ...defaults, ...JSON.parse(raw) }
  } catch {
    // ignore malformed storage
  }
  return defaults
}

function saveOptions(opts: ExportPNGOptions): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(opts))
  } catch {
    // ignore storage errors
  }
}

interface ToggleRowProps {
  readonly id: string
  readonly label: string
  readonly description: string
  readonly checked: boolean
  readonly onChange: (value: boolean) => void
}

function ToggleRow({ id, label, description, checked, onChange }: ToggleRowProps) {
  return (
    <div className="flex items-start justify-between gap-4 py-3 border-b border-gray-100 dark:border-gray-700 last:border-b-0">
      <div className="flex-1 min-w-0">
        <label htmlFor={id} className="block text-sm font-medium text-gray-800 dark:text-gray-100 cursor-pointer">
          {label}
        </label>
        <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">{description}</p>
      </div>
      <label className="relative inline-flex items-center cursor-pointer flex-shrink-0 mt-0.5">
        <input
          id={id}
          type="checkbox"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          className="sr-only peer"
        />
        <div className="w-10 h-5 bg-gray-200 dark:bg-gray-600 rounded-full peer peer-focus:ring-2 peer-focus:ring-blue-500 peer-checked:bg-blue-600 after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:after:translate-x-5" />
      </label>
    </div>
  )
}

interface LayoutOptionProps {
  readonly id: string
  readonly label: string
  readonly description: string
  readonly checked: boolean
  readonly onSelect: () => void
}

function LayoutOption({ id, label, description, checked, onSelect }: LayoutOptionProps) {
  return (
    <label
      htmlFor={id}
      className={`flex-1 cursor-pointer rounded-md border p-2.5 transition-colors ${
        checked
          ? 'border-blue-500 bg-blue-50 dark:bg-blue-900/30'
          : 'border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600'
      }`}
    >
      <div className="flex items-center gap-2">
        <input
          id={id}
          type="radio"
          name="export-layout"
          checked={checked}
          onChange={onSelect}
          className="accent-blue-600"
        />
        <span className="text-sm font-medium text-gray-800 dark:text-gray-100">{label}</span>
      </div>
      <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 ml-6">{description}</p>
    </label>
  )
}

interface PreviewPaneProps {
  readonly imageUrl: string | undefined
  readonly isSample: boolean
  readonly layoutLabel: string
  readonly isUpdating: boolean
  readonly isError: boolean
}

function PreviewPane({ imageUrl, isSample, layoutLabel, isUpdating, isError }: PreviewPaneProps) {
  const [enlarged, setEnlarged] = useState(false)

  let status = ''
  if (isSample) status = 'Sample'
  else if (isUpdating) status = 'Updating…'

  let caption: string | null = null
  if (isSample) {
    caption =
      `This PI has no swimlanes yet, so this is a sample PI showing what the ${layoutLabel} ` +
      'layout looks like. Your export will contain your own data, and the options you pick ' +
      'are not applied to this sample.'
  } else if (imageUrl && isError) {
    caption = 'The preview could not be updated, so it may not match the current options.'
  } else if (imageUrl) {
    caption = 'This is exactly what will be exported. Click the image to see it at full size.'
  }

  return (
    <section aria-label="Preview" className="flex flex-col min-w-0">
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-sm font-medium text-gray-800 dark:text-gray-100">Preview</h3>
        <span role="status" className="text-xs text-gray-500 dark:text-gray-400">{status}</span>
      </div>

      <div className="flex items-center justify-center min-h-[240px] rounded-md border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 p-2">
        {imageUrl && (
          <button
            type="button"
            onClick={() => setEnlarged(true)}
            aria-label="Enlarge preview"
            className="block w-full cursor-zoom-in rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            <img
              src={imageUrl}
              alt={isSample ? `Sample of the ${layoutLabel} layout` : `Preview of the ${layoutLabel} export`}
              className={`mx-auto max-h-[55vh] w-full object-contain bg-white shadow-sm transition-opacity ${
                isUpdating && !isSample ? 'opacity-50' : ''
              }`}
            />
          </button>
        )}
        {!imageUrl && (
          <p className="text-xs text-gray-500 dark:text-gray-400 text-center px-6">
            {isError ? 'The preview could not be rendered. You can still export.' : 'Rendering preview…'}
          </p>
        )}
      </div>

      {caption && <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">{caption}</p>}

      <Dialog.Root open={enlarged} onOpenChange={setEnlarged}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 bg-black/60 z-[60]" />
          <Dialog.Content className="fixed inset-4 z-[70] flex flex-col rounded-lg bg-white dark:bg-gray-900 shadow-xl">
            <div className="flex items-center justify-between px-4 py-2 border-b border-gray-200 dark:border-gray-700">
              <Dialog.Title className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                {isSample ? `Sample: ${layoutLabel}` : `Preview: ${layoutLabel}`}
              </Dialog.Title>
              <Dialog.Close className="px-3 py-1 text-sm text-gray-600 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200">
                Close
              </Dialog.Close>
            </div>
            <Dialog.Description className="sr-only">
              The export image at full size. Scroll to see all of it.
            </Dialog.Description>
            <div className="flex-1 overflow-auto p-4 bg-gray-50 dark:bg-gray-800">
              {imageUrl && <img src={imageUrl} alt="" className="max-w-none mx-auto bg-white" />}
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </section>
  )
}

interface Props {
  readonly piId: string
  readonly piName: string
  /** Leads the default filename; undefined while the project is loading. */
  readonly projectName?: string
  /** The PI has no swimlanes, so a live render would be blank: show a sample instead. */
  readonly isEmpty?: boolean
  readonly open: boolean
  readonly onClose: () => void
}

export function ExportPNGModal({ piId, piName, projectName, isEmpty = false, open, onClose }: Props) {
  const [opts, setOpts] = useState<ExportPNGOptions>(loadOptions)
  const [exporting, setExporting] = useState(false)
  const preview = useExportPreview('png', piId, opts, fetchPIPNG, open && !isEmpty)
  const layout = LAYOUTS.find((l) => l.value === opts.layout) ?? LAYOUTS[0]
  const filename = exportFilename(projectName, piName, PNG_LAYOUT_FILE_LABELS[opts.layout], 'png')

  function toggle(key: 'showPiEffort' | 'showSprintEffort' | 'showSwimlaneEffort' | 'showEvents' | 'showEventLines' | 'swimlaneTextCenter' | 'showExportDate' | 'splitBySwimline' | 'showId') {
    setOpts((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  function setLayout(layout: ExportPNGLayout) {
    setOpts((prev) => ({ ...prev, layout }))
  }

  // Grid layouts (heatmap, composition) don't use the per-sprint / event toggles.
  const isGridLayout = opts.layout === 'heatmap' || opts.layout === 'composition'

  function handleClose() {
    setOpts(loadOptions())
    onClose()
  }

  async function handleExport() {
    saveOptions(opts)
    // The preview already rendered exactly these options: save it instead of rendering again.
    const rendered = isEmpty ? undefined : preview.blob
    setExporting(true)
    try {
      const result = await saveExport(
        { filename, mimeType: 'image/png', description: 'PNG image' },
        () => (rendered ? Promise.resolve(rendered) : fetchPIPNG(piId, opts)),
      )
      if (result === 'saved') onClose()
    } catch {
      toast.error('PNG export failed')
    } finally {
      setExporting(false)
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) handleClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/30 z-40" />
        <Dialog.Content className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 bg-white dark:bg-gray-900 rounded-lg shadow-xl p-6 w-[min(1000px,calc(100vw-2rem))] max-h-[90vh] overflow-y-auto">
          <Dialog.Title className="text-base font-semibold text-gray-900 dark:text-gray-100 mb-1">
            Export PNG
          </Dialog.Title>
          <Dialog.Description className="text-xs text-gray-500 dark:text-gray-400 mb-4">
            Choose a layout and what to include. The preview shows the result. Settings are saved for next time.
          </Dialog.Description>

          <div className="grid gap-6 md:grid-cols-[380px_minmax(0,1fr)]">
            <div>
              <fieldset className="mb-2">
                <legend className="text-sm font-medium text-gray-800 dark:text-gray-100 mb-2">Layout</legend>
                <div className="grid grid-cols-2 gap-2">
                  {LAYOUTS.map((l) => (
                    <LayoutOption
                      key={l.value}
                      id={`export-layout-${l.value}`}
                      label={l.label}
                      description={l.description}
                      checked={opts.layout === l.value}
                      onSelect={() => setLayout(l.value)}
                    />
                  ))}
                </div>
              </fieldset>

              <div>
                <ToggleRow
                  id="export-pi-effort"
                  label="PI effort"
                  description="Show total effort and capacity in the PI title bar"
                  checked={opts.showPiEffort}
                  onChange={() => toggle('showPiEffort')}
                />
                {!isGridLayout && (
                  <ToggleRow
                    id="export-sprint-effort"
                    label="Sprint effort"
                    description="Show effort, capacity and ratio bar in each sprint header"
                    checked={opts.showSprintEffort}
                    onChange={() => toggle('showSprintEffort')}
                  />
                )}
                {!isGridLayout && (
                  <ToggleRow
                    id="export-events"
                    label="Events"
                    description="Add a timeline under the sprint headers: each event at its date, and the team's holidays"
                    checked={opts.showEvents}
                    onChange={() => toggle('showEvents')}
                  />
                )}
                {!isGridLayout && opts.showEvents && (
                  <ToggleRow
                    id="export-event-lines"
                    label="Event lines"
                    description="Draw a dashed line from each event down the chart"
                    checked={opts.showEventLines}
                    onChange={() => toggle('showEventLines')}
                  />
                )}
                <ToggleRow
                  id="export-date"
                  label="Export date"
                  description="Show the date of generation in the bottom-right corner"
                  checked={opts.showExportDate}
                  onChange={() => toggle('showExportDate')}
                />
                {opts.layout === 'roadmap' && (
                  <ToggleRow
                    id="export-swimlane-effort"
                    label="Swimlane effort"
                    description="Show effort value inside each swimlane bar"
                    checked={opts.showSwimlaneEffort}
                    onChange={() => toggle('showSwimlaneEffort')}
                  />
                )}
                {opts.layout === 'roadmap' && (
                  <ToggleRow
                    id="export-swimlane-center"
                    label="Center swimlane text"
                    description="Center swimlane labels inside bars (default: left-aligned)"
                    checked={opts.swimlaneTextCenter}
                    onChange={() => toggle('swimlaneTextCenter')}
                  />
                )}
                {opts.layout === 'list' && (
                  <ToggleRow
                    id="export-split-swimline"
                    label="Split by swimline"
                    description="Group each sprint's PBIs under their swimline"
                    checked={opts.splitBySwimline}
                    onChange={() => toggle('splitBySwimline')}
                  />
                )}
                {opts.layout === 'list' && (
                  <ToggleRow
                    id="export-show-id"
                    label="Display the ID"
                    description="Prefix each PBI with its [ID]"
                    checked={opts.showId}
                    onChange={() => toggle('showId')}
                  />
                )}
              </div>
            </div>

            <PreviewPane
              imageUrl={isEmpty ? layout.sample : preview.url}
              isSample={isEmpty}
              layoutLabel={layout.label}
              isUpdating={preview.isUpdating}
              isError={preview.isError}
            />
          </div>

          <ExportFooter
            filename={filename}
            exporting={exporting}
            onCancel={handleClose}
            onExport={() => void handleExport()}
          />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
