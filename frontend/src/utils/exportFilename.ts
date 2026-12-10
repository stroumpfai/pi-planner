import type { ExportPNGLayout, ReportType } from '@/services/pis'

// Default export filenames: "<Project> - <PI> - <Type>.<ext>". Mirrors
// backend/app/services/export_naming.py, which names the same files for API
// downloads — keep the labels and the cleaning rules in step.

export const PNG_LAYOUT_FILE_LABELS: Record<ExportPNGLayout, string> = {
  roadmap: 'Roadmap',
  list: 'PBI list',
  heatmap: 'Heatmap',
  composition: 'Composition',
  forecast: 'Forecast',
}

export const REPORT_TYPE_FILE_LABELS: Record<ReportType, string> = {
  readiness: 'Readiness',
  readout: 'Planning readout',
  breakdown: 'Sprint breakdown',
  team: 'Team',
}

export const CSV_FILE_LABEL = 'PBIs'

// Not allowed in a filename on Windows or macOS (plus control characters).
// eslint-disable-next-line no-control-regex
const FORBIDDEN = /[/\\:*?"<>|\u0000-\u001f\u007f]/g

/** Make `text` safe inside a filename: whitespace runs become one space,
 * forbidden characters `_`, and leading/trailing spaces and dots go. */
export function cleanFilenamePart(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .replace(FORBIDDEN, '_')
    .replace(/^[ .]+|[ .]+$/g, '')
}

/** "Demo - PI 2027.1 - Heatmap.png"; a project not loaded yet is left out. */
export function exportFilename(projectName: string | undefined, piName: string, kind: string, ext: string): string {
  const stem = [projectName ?? '', piName, kind].map(cleanFilenamePart).filter(Boolean).join(' - ')
  return `${stem || 'export'}.${ext}`
}
