import { vi, beforeEach, describe, it, expect } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactElement } from 'react'
import { ReportsModal } from '../ReportsModal'
import * as pisService from '@/services/pis'
import * as saveExportService from '@/services/saveExport'

vi.mock('@/services/pis', async (importOriginal) => {
  const actual = await importOriginal<typeof pisService>()
  return { ...actual, fetchPIReport: vi.fn() }
})

vi.mock('@/services/saveExport', () => ({
  canChooseFolder: vi.fn(() => false),
  saveExport: vi.fn(),
}))

vi.mock('@/stores/toastStore', () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}))

const defaultProps = {
  piId: 'pi-123',
  piName: 'Q1 2026',
  open: true,
  onClose: vi.fn(),
}

/** The dialog fetches its preview through React Query. */
function renderModal(ui: ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>)
}

const reportBlob = new Blob(['# Readiness Report\n\nNone.\n'], { type: 'text/markdown; charset=utf-8' })

/** fetchPIReport calls made by Export (the preview's carry an abort signal). */
const exportRenders = () => vi.mocked(pisService.fetchPIReport).mock.calls.filter((c) => c[2] === undefined)

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  URL.createObjectURL = vi.fn(() => 'blob:report')
  URL.revokeObjectURL = vi.fn()
  // By default the preview never finishes rendering, so Export renders the file itself.
  vi.mocked(pisService.fetchPIReport).mockImplementation((_id, _opts, signal) =>
    signal ? new Promise(() => {}) : Promise.resolve(reportBlob))
  // Saving produces the file, as the real helper does once a destination is chosen.
  vi.mocked(saveExportService.saveExport).mockImplementation(async (_target, produce) => {
    await produce()
    return 'saved'
  })
})

describe('ReportsModal', () => {
  it('defaults to readiness + markdown + show IDs', () => {
    renderModal(<ReportsModal {...defaultProps} />)
    expect(screen.getByLabelText(/readiness/i)).toBeChecked()
    expect(screen.getByLabelText(/planning readout/i)).not.toBeChecked()
    expect(screen.getByLabelText(/sprint breakdown/i)).not.toBeChecked()
    expect(screen.getByLabelText(/^team/i)).not.toBeChecked()
    expect(screen.getByLabelText(/markdown/i)).toBeChecked()
    expect(screen.getByLabelText(/pdf/i)).not.toBeChecked()
    expect(screen.getByLabelText(/display ids/i)).toBeChecked()
  })

  it('hides the breakdown-only toggles for readiness and readout', async () => {
    renderModal(<ReportsModal {...defaultProps} />)
    expect(screen.queryByLabelText(/display states/i)).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/include unplaced items/i)).not.toBeInTheDocument()

    await userEvent.click(screen.getByLabelText(/planning readout/i))
    expect(screen.queryByLabelText(/display states/i)).not.toBeInTheDocument()
  })

  it('reveals the breakdown-only toggles, both on, when Sprint breakdown is picked', async () => {
    renderModal(<ReportsModal {...defaultProps} />)
    await userEvent.click(screen.getByLabelText(/sprint breakdown/i))

    expect(screen.getByLabelText(/display states/i)).toBeChecked()
    expect(screen.getByLabelText(/include unplaced items/i)).toBeChecked()
    expect(screen.getByLabelText(/display ids/i)).toBeChecked()
  })

  it('exports the breakdown report with its toggles and saves them', async () => {
    renderModal(<ReportsModal {...defaultProps} />)
    await userEvent.click(screen.getByLabelText(/sprint breakdown/i))
    await userEvent.click(screen.getByLabelText(/display states/i)) // turn off
    await userEvent.click(screen.getByLabelText(/include unplaced items/i)) // turn off
    await userEvent.click(screen.getByRole('button', { name: /export/i }))

    await waitFor(() =>
      expect(pisService.fetchPIReport).toHaveBeenCalledWith(
        'pi-123',
        expect.objectContaining({
          reportType: 'breakdown',
          showStates: false,
          includeUnplaced: false,
          showIds: true,
        }),
      ),
    )

    const saved = JSON.parse(localStorage.getItem('pi-export-report-options') ?? '{}')
    expect(saved.reportType).toBe('breakdown')
    expect(saved.showStates).toBe(false)
    expect(saved.includeUnplaced).toBe(false)
  })

  it('hides Display IDs and the breakdown toggles for the Team report', async () => {
    renderModal(<ReportsModal {...defaultProps} />)
    await userEvent.click(screen.getByLabelText(/^team/i))

    expect(screen.getByLabelText(/^team/i)).toBeChecked()
    expect(screen.queryByLabelText(/display ids/i)).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/display states/i)).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/include unplaced items/i)).not.toBeInTheDocument()
  })

  it('exports the Team report and saves the choice', async () => {
    renderModal(<ReportsModal {...defaultProps} />)
    await userEvent.click(screen.getByLabelText(/^team/i))
    await userEvent.click(screen.getByRole('button', { name: /export/i }))

    await waitFor(() =>
      expect(pisService.fetchPIReport).toHaveBeenCalledWith(
        'pi-123',
        expect.objectContaining({ reportType: 'team', format: 'markdown' }),
      ),
    )
    const saved = JSON.parse(localStorage.getItem('pi-export-report-options') ?? '{}')
    expect(saved.reportType).toBe('team')
  })

  it('restores saved breakdown preferences on open', () => {
    localStorage.setItem(
      'pi-export-report-options',
      JSON.stringify({ reportType: 'breakdown', showStates: false }),
    )
    renderModal(<ReportsModal {...defaultProps} />)
    expect(screen.getByLabelText(/sprint breakdown/i)).toBeChecked()
    expect(screen.getByLabelText(/display states/i)).not.toBeChecked()
    // Keys absent from storage fall back to the defaults.
    expect(screen.getByLabelText(/include unplaced items/i)).toBeChecked()
  })

  it('restores saved preferences from localStorage on open', () => {
    localStorage.setItem(
      'pi-export-report-options',
      JSON.stringify({ reportType: 'readout', format: 'pdf', showIds: false }),
    )
    renderModal(<ReportsModal {...defaultProps} />)
    expect(screen.getByLabelText(/planning readout/i)).toBeChecked()
    expect(screen.getByLabelText(/pdf/i)).toBeChecked()
    expect(screen.getByLabelText(/display ids/i)).not.toBeChecked()
  })

  it('Export renders the selected options and saves them', async () => {
    renderModal(<ReportsModal {...defaultProps} />)
    await userEvent.click(screen.getByLabelText(/planning readout/i))
    await userEvent.click(screen.getByLabelText(/pdf/i))
    await userEvent.click(screen.getByLabelText(/display ids/i)) // turn off
    await userEvent.click(screen.getByRole('button', { name: /export/i }))

    await waitFor(() =>
      expect(pisService.fetchPIReport).toHaveBeenCalledWith(
        'pi-123',
        expect.objectContaining({ reportType: 'readout', format: 'pdf', showIds: false }),
      ),
    )

    const saved = JSON.parse(localStorage.getItem('pi-export-report-options') ?? '{}')
    expect(saved.reportType).toBe('readout')
    expect(saved.format).toBe('pdf')
    expect(saved.showIds).toBe(false)
  })

  it('Cancel button calls onClose without triggering export', async () => {
    renderModal(<ReportsModal {...defaultProps} />)
    await userEvent.click(screen.getByRole('button', { name: /cancel/i }))
    expect(defaultProps.onClose).toHaveBeenCalled()
    expect(saveExportService.saveExport).not.toHaveBeenCalled()
  })

  it('shows error toast when export fails', async () => {
    const { toast } = await import('@/stores/toastStore')
    vi.mocked(saveExportService.saveExport).mockRejectedValueOnce(new Error('Network error'))
    renderModal(<ReportsModal {...defaultProps} />)
    await userEvent.click(screen.getByRole('button', { name: /export/i }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Report export failed'))
  })

  describe('file name', () => {
    it('saves as project, PI and report type, with the format as extension', async () => {
      renderModal(<ReportsModal {...defaultProps} projectName="Demo" />)
      expect(screen.getByText('Demo - Q1 2026 - Readiness.md')).toBeInTheDocument()

      await userEvent.click(screen.getByLabelText(/sprint breakdown/i))
      await userEvent.click(screen.getByLabelText(/pdf/i))
      await userEvent.click(screen.getByRole('button', { name: /^export$/i }))

      await waitFor(() =>
        expect(saveExportService.saveExport).toHaveBeenCalledWith(
          { filename: 'Demo - Q1 2026 - Sprint breakdown.pdf', mimeType: 'application/pdf', description: 'PDF document' },
          expect.any(Function),
        ),
      )
      expect(defaultProps.onClose).toHaveBeenCalled()
    })

    it('stays open when the Save dialog is cancelled', async () => {
      vi.mocked(saveExportService.saveExport).mockResolvedValueOnce('cancelled')
      renderModal(<ReportsModal {...defaultProps} />)
      await userEvent.click(screen.getByRole('button', { name: /^export$/i }))
      await waitFor(() => expect(saveExportService.saveExport).toHaveBeenCalled())
      expect(defaultProps.onClose).not.toHaveBeenCalled()
    })
  })

  describe('preview', () => {
    it('renders the report for the current options', async () => {
      vi.mocked(pisService.fetchPIReport).mockResolvedValue(reportBlob)
      renderModal(<ReportsModal {...defaultProps} />)

      const doc = await screen.findByRole('document', { name: /preview of the readiness report/i })
      expect(doc.querySelector('h1')).toHaveTextContent('Readiness Report')
      expect(pisService.fetchPIReport).toHaveBeenCalledWith(
        'pi-123', expect.objectContaining({ reportType: 'readiness', format: 'markdown' }), expect.anything(),
      )
    })

    it('re-renders when the report or format changes', async () => {
      vi.mocked(pisService.fetchPIReport).mockResolvedValue(reportBlob)
      renderModal(<ReportsModal {...defaultProps} />)
      await screen.findByRole('document')

      await userEvent.click(screen.getByLabelText(/^pdf/i))

      await waitFor(() =>
        expect(pisService.fetchPIReport).toHaveBeenLastCalledWith(
          'pi-123', expect.objectContaining({ format: 'pdf' }), expect.anything(),
        ),
      )
    })

    it('Export saves the report the preview already rendered', async () => {
      vi.mocked(pisService.fetchPIReport).mockResolvedValue(reportBlob)
      renderModal(<ReportsModal {...defaultProps} />)
      await screen.findByRole('document')
      await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(''))

      await userEvent.click(screen.getByRole('button', { name: /^export$/i }))

      await waitFor(() => expect(saveExportService.saveExport).toHaveBeenCalled())
      expect(exportRenders()).toHaveLength(0)
      expect(defaultProps.onClose).toHaveBeenCalled()
    })

    it('does not render a preview while the dialog is closed', async () => {
      renderModal(<ReportsModal {...defaultProps} open={false} />)
      await act(() => new Promise<void>((r) => setTimeout(r, 400)))
      expect(pisService.fetchPIReport).not.toHaveBeenCalled()
    })
  })
})
