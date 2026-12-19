import { useState } from 'react'
import { DEFAULT_TERM, inTerm, type IncrementTerm } from '@/utils/incrementTerm'
import * as Dialog from '@radix-ui/react-dialog'
import * as Tooltip from '@radix-ui/react-tooltip'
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
import forecastSample from '@/assets/export-samples/forecast.png'

const STORAGE_KEY = 'pi-export-png-options'

interface LayoutInfo {
  readonly value: ExportPNGLayout
  readonly label: string
  readonly description: string
  readonly sample: string
  /** Draws a row per swimlane: with none, the preview shows the sample instead. */
  readonly needsSwimlanes: boolean
}

const LAYOUTS: readonly LayoutInfo[] = [
  {
    value: 'roadmap',
    label: 'Roadmap bars',
    description: 'Best for stakeholders: which team works when, at a glance',
    sample: roadmapSample,
    needsSwimlanes: true,
  },
  {
    value: 'list',
    label: 'PBI list',
    description: 'Best for teams: every PBI, column by column',
    sample: listSample,
    needsSwimlanes: true,
  },
  {
    value: 'heatmap',
    label: 'Heatmap',
    description: 'Best for spotting overloaded teams per sprint',
    sample: heatmapSample,
    needsSwimlanes: true,
  },
  {
    value: 'composition',
    label: 'Composition',
    description: 'Best for checking the PBI vs. bug balance per team',
    sample: compositionSample,
    needsSwimlanes: true,
  },
  {
    value: 'forecast',
    label: 'Forecast',
    description: 'Best for sharing what the team can deliver this {pi}, against the plan and what was done',
    sample: forecastSample,
    needsSwimlanes: false,
  },
]

type ToggleKey = Exclude<keyof ExportPNGOptions, 'layout'>

const SECTIONS = ['General', 'Sprints & events', 'Roadmap', 'PBI list', 'Forecast'] as const
type Section = (typeof SECTIONS)[number]

interface OptionInfo {
  readonly key: ToggleKey
  readonly id: string
  readonly label: string
  readonly description: string
  readonly section: Section
  /** The layouts that use it; in any other it is disabled, or folded away with its section. */
  readonly layouts: readonly ExportPNGLayout[]
  /** Another option it depends on, and what to say while that one is off. */
  readonly requires?: { readonly key: ToggleKey; readonly reason: string }
}

const ALL: readonly ExportPNGLayout[] = LAYOUTS.map((l) => l.value)
const BOARD: readonly ExportPNGLayout[] = ['roadmap', 'list', 'heatmap', 'composition']
const TIMELINE: readonly ExportPNGLayout[] = ['roadmap', 'list']

/** Every option, in the order shown (spec/png-export.md §2.2). Sections never move; unused ones fold. */
const OPTIONS: readonly OptionInfo[] = [
  {
    key: 'showExportDate', id: 'export-date', section: 'General', layouts: ALL,
    label: 'Export date', description: 'Show the date of generation in the bottom-right corner',
  },
  {
    key: 'showPiEffort', id: 'export-pi-effort', section: 'General', layouts: BOARD,
    label: '{PI} effort', description: 'Show total effort and capacity in the {pi} title bar',
  },
  {
    key: 'showSprintEffort', id: 'export-sprint-effort', section: 'Sprints & events', layouts: TIMELINE,
    label: 'Sprint effort', description: 'Show effort, capacity and ratio bar in each sprint header',
  },
  {
    key: 'showEvents', id: 'export-events', section: 'Sprints & events', layouts: TIMELINE,
    label: 'Events',
    description: "Add a timeline under the sprint headers: each event at its date, and the team's holidays",
  },
  {
    key: 'showEventLines', id: 'export-event-lines', section: 'Sprints & events', layouts: TIMELINE,
    label: 'Event lines', description: 'Draw a dashed line from each event down the chart',
    requires: { key: 'showEvents', reason: 'Turn on Events to draw them' },
  },
  {
    key: 'showSwimlaneEffort', id: 'export-swimlane-effort', section: 'Roadmap', layouts: ['roadmap'],
    label: 'Swimlane effort', description: 'Show effort value inside each swimlane bar',
  },
  {
    key: 'swimlaneTextCenter', id: 'export-swimlane-center', section: 'Roadmap', layouts: ['roadmap'],
    label: 'Center swimlane text', description: 'Center swimlane labels inside bars (default: left-aligned)',
  },
  {
    key: 'splitBySwimline', id: 'export-split-swimline', section: 'PBI list', layouts: ['list'],
    label: 'Split by swimline', description: "Group each sprint's PBIs under their swimline",
  },
  {
    key: 'showId', id: 'export-show-id', section: 'PBI list', layouts: ['list'],
    label: 'Display the ID', description: 'Prefix each PBI with its [ID]',
  },
  {
    key: 'showForecastSummary', id: 'export-forecast-summary', section: 'Forecast', layouts: ['forecast'],
    label: 'Summary panel',
    description: 'Add the panel beside the chart: the team, the {pi} forecast, planned, room left and the basis',
  },
  {
    key: 'showProvenance', id: 'export-provenance', section: 'Forecast', layouts: ['forecast'],
    label: 'Provenance tags',
    description: "Name each block's source on its header: live, saved when and by whom, last CSV import",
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
  /** Why the option does nothing here; the row is disabled while set. */
  readonly disabledReason: string | null
  readonly onChange: () => void
}

/** The ⓘ beside an option: its description, on hover. Screen readers get it from the toggle. */
function InfoTip({ text }: { readonly text: string }) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>
        <span aria-hidden="true" className="inline-flex text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 cursor-help">
          <svg viewBox="0 0 16 16" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="1.4">
            <circle cx="8" cy="8" r="6.3" />
            <path d="M8 7.2v3.8" strokeLinecap="round" />
            <circle cx="8" cy="4.9" r="0.4" fill="currentColor" />
          </svg>
        </span>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          side="right"
          sideOffset={6}
          collisionPadding={8}
          className="z-60 max-w-[260px] rounded-md bg-gray-900 dark:bg-gray-700 px-3 py-2 text-xs leading-snug text-gray-50 shadow-lg"
        >
          {text}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
}

/** One option on one line: label, ⓘ, switch. A disabled one says why, in a short second line. */
function ToggleRow({ id, label, description, checked, disabledReason, onChange }: ToggleRowProps) {
  const disabled = disabledReason !== null
  const cursor = disabled ? 'cursor-not-allowed' : 'cursor-pointer'
  return (
    <div className="py-1.5">
      <div className={`flex items-center gap-1.5 ${disabled ? 'opacity-50' : ''}`}>
        <label htmlFor={id} className={`text-sm text-gray-800 dark:text-gray-100 truncate ${cursor}`}>
          {label}
        </label>
        <InfoTip text={description} />
        <span className="flex-1" />
        <label className={`relative inline-flex items-center shrink-0 ${cursor}`}>
          <input
            id={id}
            type="checkbox"
            checked={checked}
            disabled={disabled}
            aria-describedby={`${id}-${disabled ? 'reason' : 'description'}`}
            onChange={onChange}
            className="sr-only peer"
          />
          <div className="w-9 h-5 bg-gray-200 dark:bg-gray-600 rounded-full peer peer-focus:ring-2 peer-focus:ring-blue-500 peer-checked:bg-blue-600 after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:after:translate-x-4" />
        </label>
      </div>
      <span id={`${id}-description`} className="sr-only">{description}</span>
      {disabledReason && (
        <p id={`${id}-reason`} className="text-xs italic text-gray-500 dark:text-gray-400">
          {disabledReason}
        </p>
      )}
    </div>
  )
}

interface OptionSectionProps {
  readonly section: Section
  readonly layout: LayoutInfo
  readonly opts: ExportPNGOptions
  readonly disabledReason: (option: OptionInfo) => string | null
  readonly onToggle: (key: ToggleKey) => void
  readonly t: IncrementTerm
}

/**
 * One section of options. A section the layout does not use at all folds to its heading and
 * says so; its options keep their values meanwhile (spec/png-export.md §2.2).
 */
function OptionSection({ section, layout, opts, disabledReason, onToggle, t }: OptionSectionProps) {
  const options = OPTIONS.filter((o) => o.section === section)
  const used = options.some((o) => o.layouts.includes(layout.value))
  const heading = 'text-[11px] font-semibold uppercase tracking-wider'
  if (!used) {
    return (
      <div className="flex items-baseline justify-between gap-3 py-1.5 border-t border-gray-100 dark:border-gray-800">
        <h3 className={`${heading} text-gray-400 dark:text-gray-500`}>{section}</h3>
        <span className="text-xs text-gray-400 dark:text-gray-500">Not used by {layout.label}</span>
      </div>
    )
  }
  return (
    <div className="pt-1.5 pb-1 border-t border-gray-100 dark:border-gray-800 first:border-t-0">
      <h3 className={`${heading} text-gray-600 dark:text-gray-300`}>{section}</h3>
      {options.map((option) => (
        <ToggleRow
          key={option.key}
          id={option.id}
          label={inTerm(option.label, t)}
          description={inTerm(option.description, t)}
          checked={opts[option.key]}
          disabledReason={disabledReason(option)}
          onChange={() => onToggle(option.key)}
        />
      ))}
    </div>
  )
}

interface LayoutCardProps {
  readonly layout: LayoutInfo
  readonly checked: boolean
  readonly onSelect: () => void
}

/** One layout in the gallery: its sample as a thumbnail over a radio button. */
function LayoutCard({ layout, checked, onSelect }: LayoutCardProps) {
  const id = `export-layout-${layout.value}`
  return (
    <label
      htmlFor={id}
      className={`flex flex-col gap-1.5 cursor-pointer rounded-md border p-1.5 transition-colors has-focus-visible:ring-2 has-focus-visible:ring-blue-500 ${
        checked
          ? 'border-blue-500 bg-blue-50 dark:bg-blue-900/30'
          : 'border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600'
      }`}
    >
      <img
        src={layout.sample}
        alt=""
        className="h-16 w-full rounded-xs bg-white object-cover object-top-left border border-gray-100 dark:border-gray-700"
      />
      <span className="flex items-center gap-1.5 px-0.5">
        <input
          id={id}
          type="radio"
          name="export-layout"
          checked={checked}
          onChange={onSelect}
          aria-describedby={checked ? 'export-layout-description' : undefined}
          className="accent-blue-600"
        />
        <span className="text-sm font-medium text-gray-800 dark:text-gray-100 truncate">{layout.label}</span>
      </span>
    </label>
  )
}

interface PreviewPaneProps {
  readonly imageUrl: string | undefined
  readonly isSample: boolean
  readonly layoutLabel: string
  readonly isUpdating: boolean
  readonly isError: boolean
  readonly t: IncrementTerm
}

function PreviewPane({ imageUrl, isSample, layoutLabel, isUpdating, isError, t }: PreviewPaneProps) {
  const [enlarged, setEnlarged] = useState(false)

  let status = ''
  if (isSample) status = 'Sample'
  else if (isUpdating) status = 'Updating…'

  let caption: string | null = null
  if (isSample) {
    caption =
      `This ${t.one} has no swimlanes yet, so this is a sample ${t.one} showing what the ${layoutLabel} ` +
      'layout looks like. Your export will contain your own data, and the options you pick ' +
      'are not applied to this sample.'
  } else if (imageUrl && isError) {
    caption = 'The preview could not be updated, so it may not match the current options.'
  } else if (imageUrl) {
    caption = 'This is exactly what will be exported. Click the image to see it at full size.'
  }

  return (
    <section aria-label="Preview" className="flex flex-col min-w-0 min-h-0">
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-sm font-medium text-gray-800 dark:text-gray-100">Preview</h3>
        <span role="status" className="text-xs text-gray-500 dark:text-gray-400">{status}</span>
      </div>

      {/* A fixed box: whatever the image's shape, it is fitted inside, and the dialog keeps its size. */}
      <div className="relative flex-1 min-h-[240px] rounded-md border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800">
        {imageUrl && (
          <button
            type="button"
            onClick={() => setEnlarged(true)}
            aria-label="Enlarge preview"
            className="absolute inset-2 flex items-center justify-center cursor-zoom-in rounded-sm focus:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            <img
              src={imageUrl}
              alt={isSample ? `Sample of the ${layoutLabel} layout` : `Preview of the ${layoutLabel} export`}
              className={`max-h-full max-w-full object-contain bg-white shadow-xs transition-opacity ${
                isUpdating && !isSample ? 'opacity-50' : ''
              }`}
            />
          </button>
        )}
        {!imageUrl && (
          <p className="absolute inset-0 flex items-center justify-center text-xs text-gray-500 dark:text-gray-400 text-center px-6">
            {isError ? 'The preview could not be rendered. You can still export.' : 'Rendering preview…'}
          </p>
        )}
      </div>

      <p className="text-xs text-gray-500 dark:text-gray-400 mt-2 min-h-8">{caption}</p>

      <Dialog.Root open={enlarged} onOpenChange={setEnlarged}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 bg-black/60 z-60" />
          <Dialog.Content className="fixed inset-4 z-70 flex flex-col rounded-lg bg-white dark:bg-gray-900 shadow-xl">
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
  /** The PI has no swimlanes, so a board layout would render blank: show its sample instead. */
  readonly isEmpty?: boolean
  /** The layout to open on, over the saved one (the forecast modal opens on Forecast). */
  readonly initialLayout?: ExportPNGLayout
  /** What the project calls its increments (D6). */
  readonly term?: IncrementTerm
  readonly open: boolean
  readonly onClose: () => void
}

/**
 * The Export PNG dialog (spec/png-export.md §2): a gallery of layouts, the options in fixed
 * sections, and a live preview of exactly what is saved. It keeps one size whatever is
 * selected.
 */
export function ExportPNGModal({ piId, piName, projectName, isEmpty = false, initialLayout, term: t = DEFAULT_TERM, open, onClose }: Props) {
  const initial = (): ExportPNGOptions => {
    const saved = loadOptions()
    return initialLayout ? { ...saved, layout: initialLayout } : saved
  }
  const [opts, setOpts] = useState<ExportPNGOptions>(initial)
  // Each opening starts from the saved options (and `initialLayout`), whatever was left unsaved.
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setOpts(initial())
  }
  const [exporting, setExporting] = useState(false)
  const layout = LAYOUTS.find((l) => l.value === opts.layout) ?? LAYOUTS[0]
  const showSample = isEmpty && layout.needsSwimlanes
  const preview = useExportPreview('png', piId, opts, fetchPIPNG, open && !showSample)
  const filename = exportFilename(projectName, piName, PNG_LAYOUT_FILE_LABELS[layout.value], 'png')

  function toggle(key: ToggleKey) {
    setOpts((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  function disabledReason(option: OptionInfo): string | null {
    if (!option.layouts.includes(layout.value)) return `Not used by ${layout.label}`
    if (option.requires && !opts[option.requires.key]) return option.requires.reason
    return null
  }

  async function handleExport() {
    saveOptions(opts)
    // The preview already rendered exactly these options: save it instead of rendering again.
    const rendered = showSample ? undefined : preview.blob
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
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) onClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/30 z-40" />
        <Dialog.Content className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 bg-white dark:bg-gray-900 rounded-lg shadow-xl p-6 flex flex-col w-[min(1100px,calc(100vw-2rem))] h-[min(820px,calc(100vh-2rem))] overflow-y-auto md:overflow-hidden">
          <Dialog.Title className="text-base font-semibold text-gray-900 dark:text-gray-100 mb-1">
            Export PNG
          </Dialog.Title>
          <Dialog.Description className="text-xs text-gray-500 dark:text-gray-400 mb-3">
            Choose a layout and what to include. The preview shows the result. Settings are saved for next time.
          </Dialog.Description>

          <fieldset className="shrink-0">
            <legend className="sr-only">Layout</legend>
            <div className="grid grid-cols-5 gap-2">
              {LAYOUTS.map((l) => (
                <LayoutCard
                  key={l.value}
                  layout={l}
                  checked={opts.layout === l.value}
                  onSelect={() => setOpts((prev) => ({ ...prev, layout: l.value }))}
                />
              ))}
            </div>
            <p id="export-layout-description" className="text-xs text-gray-600 dark:text-gray-300 mt-2">
              {inTerm(layout.description, t)}
            </p>
          </fieldset>

          <div className="grid flex-1 min-h-0 gap-6 mt-4 md:grid-cols-[340px_minmax(0,1fr)]">
            <div className="min-h-0 overflow-y-auto pr-2" role="group" aria-label="Options">
              <Tooltip.Provider delayDuration={300}>
                {SECTIONS.map((section) => (
                  <OptionSection
                    key={section}
                    section={section}
                    layout={layout}
                    opts={opts}
                    disabledReason={disabledReason}
                    onToggle={toggle}
                    t={t}
                  />
                ))}
              </Tooltip.Provider>
            </div>

            <PreviewPane
              imageUrl={showSample ? layout.sample : preview.url}
              isSample={showSample}
              layoutLabel={layout.label}
              isUpdating={preview.isUpdating}
              isError={preview.isError}
              t={t}
            />
          </div>

          <div className="shrink-0">
            <ExportFooter
              filename={filename}
              exporting={exporting}
              onCancel={onClose}
              onExport={() => void handleExport()}
            />
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
