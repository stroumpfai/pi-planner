import { api } from './api'
import type { PI, PICreate, PIIterationPaths, PIIterationPathsResponse, PIUpdate } from '@/types'

export const pisApi = {
  list: (projectId: string) =>
    api.get<PI[]>(`/projects/${projectId}/pis`).then((r) => r.data),

  get: (piId: string) =>
    api.get<PI>(`/pis/${piId}`).then((r) => r.data),

  create: (projectId: string, body: PICreate) =>
    api.post<PI>(`/projects/${projectId}/pis`, body).then((r) => r.data),

  update: (piId: string, body: PIUpdate) =>
    api.patch<PI>(`/pis/${piId}`, body).then((r) => r.data),

  // The PI's path and its sprints' paths in one transaction, checked as a whole,
  // so a path can move between them or two sprints can swap in one save.
  setIterationPaths: (piId: string, body: PIIterationPaths) =>
    api.put<PIIterationPathsResponse>(`/pis/${piId}/iteration-paths`, body).then((r) => r.data),

  delete: (piId: string) =>
    api.delete(`/pis/${piId}`),
}

// The export endpoints below return the file's bytes. Where it is saved, and under
// which name, is the caller's business (see saveExport.ts and exportFilename.ts).
async function _fetchBlob(url: string, signal?: AbortSignal): Promise<Blob> {
  const resp = await fetch(url, { credentials: 'include', signal })
  if (!resp.ok) throw new Error(`Export failed: ${resp.status}`)
  return resp.blob()
}

export function fetchPICSV(piId: string): Promise<Blob> {
  return _fetchBlob(`/api/v1/pis/${piId}/export/csv`)
}

export type ExportPNGLayout = 'roadmap' | 'list' | 'heatmap' | 'composition' | 'forecast'

export interface ExportPNGOptions {
  layout: ExportPNGLayout
  showPiEffort: boolean
  showSprintEffort: boolean
  showSwimlaneEffort: boolean
  showEvents: boolean
  /** With showEvents: a dashed line from each event down the chart, as on the board. */
  showEventLines: boolean
  swimlaneTextCenter: boolean
  showExportDate: boolean
  splitBySwimline: boolean
  showId: boolean
  /** Forecast only: the modal's left panel beside the chart. */
  showForecastSummary: boolean
  /** Forecast only: each block header names its source (live, saved, last CSV import). */
  showProvenance: boolean
}

export const DEFAULT_EXPORT_PNG_OPTIONS: ExportPNGOptions = {
  layout: 'roadmap',
  showPiEffort: false,
  showSprintEffort: false,
  showSwimlaneEffort: false,
  showEvents: false,
  showEventLines: true,
  swimlaneTextCenter: false,
  showExportDate: false,
  splitBySwimline: false,
  showId: false,
  showForecastSummary: false,
  showProvenance: true,
}

/** Render the PI's PNG export — both the Export dialog's live preview and the saved file. */
export function fetchPIPNG(piId: string, options: ExportPNGOptions, signal?: AbortSignal): Promise<Blob> {
  const params = new URLSearchParams({
    layout: options.layout,
    show_pi_effort: String(options.showPiEffort),
    show_sprint_effort: String(options.showSprintEffort),
    show_swimlane_effort: String(options.showSwimlaneEffort),
    show_events: String(options.showEvents),
    show_event_lines: String(options.showEventLines),
    swimlane_text_center: String(options.swimlaneTextCenter),
    show_export_date: String(options.showExportDate),
    split_by_swimline: String(options.splitBySwimline),
    show_id: String(options.showId),
    show_forecast_summary: String(options.showForecastSummary),
    show_provenance: String(options.showProvenance),
  })
  return _fetchBlob(`/api/v1/pis/${piId}/export/png?${params}`, signal)
}

export type ReportType = 'readiness' | 'readout' | 'breakdown' | 'team'
export type ReportFormat = 'markdown' | 'pdf'

export interface ReportOptions {
  reportType: ReportType
  format: ReportFormat
  /** Ignored by the team report: members have no IDs. */
  showIds: boolean
  /** Breakdown report only: show each item's State. */
  showStates: boolean
  /** Breakdown report only: list items not placed in a sprint. */
  includeUnplaced: boolean
}

export const DEFAULT_REPORT_OPTIONS: ReportOptions = {
  reportType: 'readiness',
  format: 'markdown',
  showIds: true,
  showStates: true,
  includeUnplaced: true,
}

/** File extension, MIME type and Save-dialog label of each report format. */
export const REPORT_FORMAT_FILES: Record<ReportFormat, { ext: string; mimeType: string; description: string }> = {
  markdown: { ext: 'md', mimeType: 'text/markdown', description: 'Markdown document' },
  pdf: { ext: 'pdf', mimeType: 'application/pdf', description: 'PDF document' },
}

/** Render a report — both the Reports dialog's preview and the saved file. */
export function fetchPIReport(piId: string, options: ReportOptions, signal?: AbortSignal): Promise<Blob> {
  const params = new URLSearchParams({
    report_type: options.reportType,
    fmt: options.format,
    show_ids: String(options.showIds),
    show_states: String(options.showStates),
    include_unplaced: String(options.includeUnplaced),
  })
  return _fetchBlob(`/api/v1/pis/${piId}/report?${params}`, signal)
}
