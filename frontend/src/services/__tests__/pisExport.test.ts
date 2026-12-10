import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest'
import {
  fetchPICSV,
  fetchPIPNG,
  fetchPIReport,
  DEFAULT_EXPORT_PNG_OPTIONS,
  DEFAULT_REPORT_OPTIONS,
  type ExportPNGOptions,
} from '../pis'

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn())
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function mockResponse(opts: { ok?: boolean; status?: number } = {}): Response {
  return {
    ok: opts.ok ?? true,
    status: opts.status ?? 200,
    blob: async () => new Blob(['data']),
  } as unknown as Response
}

function requestedUrl(): URL {
  return new URL(vi.mocked(fetch).mock.calls[0][0] as string, 'http://x')
}

describe('fetchPICSV', () => {
  it('fetches the CSV export endpoint with credentials', async () => {
    vi.mocked(fetch).mockResolvedValue(mockResponse())

    const blob = await fetchPICSV('pi-1')

    expect(fetch).toHaveBeenCalledWith('/api/v1/pis/pi-1/export/csv', { credentials: 'include' })
    expect(blob.size).toBe(4) // 'data'
  })

  it('throws when the response is not ok', async () => {
    vi.mocked(fetch).mockResolvedValue(mockResponse({ ok: false, status: 500 }))
    await expect(fetchPICSV('pi-1')).rejects.toThrow('Export failed: 500')
  })
})

describe('fetchPIPNG', () => {
  const allOn: ExportPNGOptions = {
    layout: 'roadmap',
    showPiEffort: true,
    showSprintEffort: true,
    showSwimlaneEffort: true,
    showEvents: true,
    showEventLines: true,
    swimlaneTextCenter: true,
    showExportDate: true,
    splitBySwimline: true,
    showId: true,
    showForecastSummary: true,
    showProvenance: true,
  }

  it('encodes every option as a query param', async () => {
    vi.mocked(fetch).mockResolvedValue(mockResponse())

    await fetchPIPNG('pi-9', allOn)

    const url = requestedUrl()
    expect(url.pathname).toBe('/api/v1/pis/pi-9/export/png')
    for (const param of [
      'show_pi_effort', 'show_sprint_effort', 'show_swimlane_effort', 'show_events', 'show_event_lines',
      'swimlane_text_center', 'show_export_date', 'split_by_swimline', 'show_id',
      'show_forecast_summary', 'show_provenance',
    ]) {
      expect(url.searchParams.get(param)).toBe('true')
    }
  })

  it.each(['heatmap', 'composition', 'list', 'forecast'] as const)('encodes the %s layout', async (layout) => {
    vi.mocked(fetch).mockResolvedValue(mockResponse())
    await fetchPIPNG('pi-9', { ...DEFAULT_EXPORT_PNG_OPTIONS, layout })
    expect(requestedUrl().searchParams.get('layout')).toBe(layout)
  })

  it('serializes false options as "false"', async () => {
    vi.mocked(fetch).mockResolvedValue(mockResponse())
    await fetchPIPNG('pi-9', DEFAULT_EXPORT_PNG_OPTIONS)
    expect(requestedUrl().searchParams.get('show_pi_effort')).toBe('false')
    expect(requestedUrl().searchParams.get('show_events')).toBe('false')
  })

  it('leaves event lines out only when asked', async () => {
    vi.mocked(fetch).mockResolvedValue(mockResponse())
    await fetchPIPNG('pi-9', { ...DEFAULT_EXPORT_PNG_OPTIONS, showEvents: true, showEventLines: false })
    expect(requestedUrl().searchParams.get('show_events')).toBe('true')
    expect(requestedUrl().searchParams.get('show_event_lines')).toBe('false')
  })

  it('passes the abort signal through, so a superseded preview render is cancelled', async () => {
    vi.mocked(fetch).mockResolvedValue(mockResponse())
    const controller = new AbortController()

    await fetchPIPNG('pi-9', DEFAULT_EXPORT_PNG_OPTIONS, controller.signal)

    expect(vi.mocked(fetch).mock.calls[0][1]).toEqual({ credentials: 'include', signal: controller.signal })
  })

  it('throws when the response is not ok', async () => {
    vi.mocked(fetch).mockResolvedValue(mockResponse({ ok: false, status: 500 }))
    await expect(fetchPIPNG('pi-9', DEFAULT_EXPORT_PNG_OPTIONS)).rejects.toThrow('Export failed: 500')
  })
})

describe('fetchPIReport', () => {
  it('encodes the report options', async () => {
    vi.mocked(fetch).mockResolvedValue(mockResponse())

    await fetchPIReport('pi-3', {
      ...DEFAULT_REPORT_OPTIONS, reportType: 'breakdown', format: 'pdf', showStates: false,
    })

    const url = requestedUrl()
    expect(url.pathname).toBe('/api/v1/pis/pi-3/report')
    expect(url.searchParams.get('report_type')).toBe('breakdown')
    expect(url.searchParams.get('fmt')).toBe('pdf')
    expect(url.searchParams.get('show_ids')).toBe('true')
    expect(url.searchParams.get('show_states')).toBe('false')
    expect(url.searchParams.get('include_unplaced')).toBe('true')
    expect(vi.mocked(fetch).mock.calls[0][1]).toEqual({ credentials: 'include' })
  })

  it('defaults show_ids, show_states and include_unplaced to true', async () => {
    vi.mocked(fetch).mockResolvedValue(mockResponse())

    await fetchPIReport('pi-3', DEFAULT_REPORT_OPTIONS)

    const url = requestedUrl()
    expect(url.searchParams.get('report_type')).toBe('readiness')
    expect(url.searchParams.get('fmt')).toBe('markdown')
    expect(url.searchParams.get('show_ids')).toBe('true')
    expect(url.searchParams.get('show_states')).toBe('true')
    expect(url.searchParams.get('include_unplaced')).toBe('true')
  })

  it('throws when the response is not ok', async () => {
    vi.mocked(fetch).mockResolvedValue(mockResponse({ ok: false, status: 500 }))
    await expect(fetchPIReport('pi-3', DEFAULT_REPORT_OPTIONS)).rejects.toThrow('Export failed: 500')
  })
})
