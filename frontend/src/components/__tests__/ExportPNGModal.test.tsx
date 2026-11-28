import { vi, beforeEach, describe, it, expect } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ComponentProps } from 'react'
import { ExportPNGModal } from '../ExportPNGModal'
import { PREVIEW_DEBOUNCE_MS } from '@/hooks/useExportPreview'
import * as pisService from '@/services/pis'
import * as saveExportService from '@/services/saveExport'
import { useSettingsStore } from '@/stores/settingsStore'

vi.mock('@/services/pis', async (importOriginal) => {
  const actual = await importOriginal<typeof pisService>()
  return { ...actual, fetchPIPNG: vi.fn() }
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

function renderModal(props: Partial<ComponentProps<typeof ExportPNGModal>> = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <ExportPNGModal {...defaultProps} {...props} />
    </QueryClientProvider>,
  )
}

/** Wait past the preview debounce, so a render it would trigger has been triggered. */
const outlastDebounce = () =>
  act(() => new Promise<void>((r) => setTimeout(r, PREVIEW_DEBOUNCE_MS + 100)))

const renderedBlob = new Blob(['png'], { type: 'image/png' })

/** fetchPIPNG calls made by Export (the preview's carry an abort signal). */
const exportRenders = () => vi.mocked(pisService.fetchPIPNG).mock.calls.filter((c) => c[2] === undefined)

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  useSettingsStore.setState({ showEventLines: true })
  // By default the preview never finishes rendering, so Export renders the file itself.
  vi.mocked(pisService.fetchPIPNG).mockImplementation((_id, _opts, signal) =>
    signal ? new Promise(() => {}) : Promise.resolve(renderedBlob))
  // Saving produces the file, as the real helper does once a destination is chosen.
  vi.mocked(saveExportService.saveExport).mockImplementation(async (_target, produce) => {
    await produce()
    return 'saved'
  })
  // jsdom has no object URLs
  URL.createObjectURL = vi.fn(() => 'blob:preview')
  URL.revokeObjectURL = vi.fn()
})

describe('ExportPNGModal', () => {
  it('defaults to the roadmap layout', () => {
    renderModal()
    expect(screen.getByLabelText(/roadmap bars/i)).toBeChecked()
    expect(screen.getByLabelText(/pbi list/i)).not.toBeChecked()
  })

  it('renders the 6 roadmap option toggles', () => {
    renderModal()
    expect(screen.getByLabelText(/pi effort/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/sprint effort/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/swimlane effort/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/events/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/center swimlane text/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/export date/i)).toBeInTheDocument()
    // list-only options are hidden in roadmap layout
    expect(screen.queryByLabelText(/split by swimline/i)).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/display the id/i)).not.toBeInTheDocument()
  })

  it('switching to PBI list swaps roadmap-only and list-only options', async () => {
    renderModal()
    await userEvent.click(screen.getByLabelText(/pbi list/i))

    expect(screen.getByLabelText(/split by swimline/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/display the id/i)).toBeInTheDocument()
    expect(screen.queryByLabelText(/swimlane effort/i)).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/center swimlane text/i)).not.toBeInTheDocument()
    // shared options remain
    expect(screen.getByLabelText(/pi effort/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/export date/i)).toBeInTheDocument()
  })

  it('switching to Heatmap hides layout-specific and sprint/event toggles', async () => {
    renderModal()
    await userEvent.click(screen.getByLabelText(/heatmap/i))

    // heatmap keeps only the title/footer toggles
    expect(screen.getByLabelText(/pi effort/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/export date/i)).toBeInTheDocument()
    // everything sprint/lane/list-specific is hidden
    expect(screen.queryByLabelText(/sprint effort/i)).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/^events$/i)).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/swimlane effort/i)).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/center swimlane text/i)).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/split by swimline/i)).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/display the id/i)).not.toBeInTheDocument()
  })

  it('exports the heatmap layout', async () => {
    renderModal()
    await userEvent.click(screen.getByLabelText(/heatmap/i))
    await userEvent.click(screen.getByRole('button', { name: /export/i }))

    await waitFor(() =>
      expect(pisService.fetchPIPNG).toHaveBeenCalledWith(
        'pi-123',
        expect.objectContaining({ layout: 'heatmap' }),
      ),
    )
    const saved = JSON.parse(localStorage.getItem('pi-export-png-options') ?? '{}')
    expect(saved.layout).toBe('heatmap')
  })

  it('switching to Composition hides layout-specific and sprint/event toggles', async () => {
    renderModal()
    await userEvent.click(screen.getByLabelText(/composition/i))

    expect(screen.getByLabelText(/pi effort/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/export date/i)).toBeInTheDocument()
    expect(screen.queryByLabelText(/sprint effort/i)).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/^events$/i)).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/swimlane effort/i)).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/split by swimline/i)).not.toBeInTheDocument()
  })

  it('exports the composition layout', async () => {
    renderModal()
    await userEvent.click(screen.getByLabelText(/composition/i))
    await userEvent.click(screen.getByRole('button', { name: /export/i }))

    await waitFor(() =>
      expect(pisService.fetchPIPNG).toHaveBeenCalledWith(
        'pi-123',
        expect.objectContaining({ layout: 'composition' }),
      ),
    )
    const saved = JSON.parse(localStorage.getItem('pi-export-png-options') ?? '{}')
    expect(saved.layout).toBe('composition')
  })

  it('all toggles are OFF by default when no stored preference', () => {
    renderModal()
    const checkboxes = screen.getAllByRole('checkbox')
    expect(checkboxes).toHaveLength(6)
    checkboxes.forEach((cb) => expect(cb).not.toBeChecked())
  })

  it('restores saved preferences from localStorage on open', () => {
    localStorage.setItem(
      'pi-export-png-options',
      JSON.stringify({ showEvents: true, showExportDate: true }),
    )
    renderModal()
    expect(screen.getByLabelText(/events/i)).toBeChecked()
    expect(screen.getByLabelText(/export date/i)).toBeChecked()
    expect(screen.getByLabelText(/pi effort/i)).not.toBeChecked()
  })

  it('offers Event lines only while Events is on', async () => {
    renderModal()
    expect(screen.queryByLabelText(/event lines/i)).not.toBeInTheDocument()
    await userEvent.click(screen.getByLabelText(/^events/i))
    expect(screen.getByLabelText(/event lines/i)).toBeChecked()
  })

  it('starts Event lines from the board\'s "Show event lines" setting', async () => {
    useSettingsStore.setState({ showEventLines: false })
    renderModal()
    await userEvent.click(screen.getByLabelText(/^events/i))
    expect(screen.getByLabelText(/event lines/i)).not.toBeChecked()
  })

  it('keeps the dialog\'s own saved Event lines choice over the board setting', () => {
    useSettingsStore.setState({ showEventLines: true })
    localStorage.setItem('pi-export-png-options', JSON.stringify({ showEvents: true, showEventLines: false }))
    renderModal()
    expect(screen.getByLabelText(/event lines/i)).not.toBeChecked()
  })

  it('clicking a toggle flips its state', async () => {
    renderModal()
    const eventsToggle = screen.getByLabelText(/events/i)
    expect(eventsToggle).not.toBeChecked()
    await userEvent.click(eventsToggle)
    expect(eventsToggle).toBeChecked()
  })

  it('Export renders the selected options and saves them to localStorage', async () => {
    renderModal()
    await userEvent.click(screen.getByLabelText(/sprint effort/i))
    await userEvent.click(screen.getByLabelText(/events/i))
    await userEvent.click(screen.getByRole('button', { name: /export/i }))

    await waitFor(() =>
      expect(pisService.fetchPIPNG).toHaveBeenCalledWith(
        'pi-123',
        expect.objectContaining({ showSprintEffort: true, showEvents: true }),
      ),
    )

    const saved = JSON.parse(localStorage.getItem('pi-export-png-options') ?? '{}')
    expect(saved.showSprintEffort).toBe(true)
    expect(saved.showEvents).toBe(true)
    expect(saved.showPiEffort).toBe(false)
  })

  it('exports the PBI list layout with split-by-swimline and show-id', async () => {
    renderModal()
    await userEvent.click(screen.getByLabelText(/pbi list/i))
    await userEvent.click(screen.getByLabelText(/split by swimline/i))
    await userEvent.click(screen.getByLabelText(/display the id/i))
    await userEvent.click(screen.getByRole('button', { name: /export/i }))

    await waitFor(() =>
      expect(pisService.fetchPIPNG).toHaveBeenCalledWith(
        'pi-123',
        expect.objectContaining({ layout: 'list', splitBySwimline: true, showId: true }),
      ),
    )

    const saved = JSON.parse(localStorage.getItem('pi-export-png-options') ?? '{}')
    expect(saved.layout).toBe('list')
    expect(saved.splitBySwimline).toBe(true)
    expect(saved.showId).toBe(true)
  })

  it('Cancel button calls onClose without triggering export', async () => {
    renderModal()
    await userEvent.click(screen.getByRole('button', { name: /cancel/i }))
    expect(defaultProps.onClose).toHaveBeenCalled()
    expect(saveExportService.saveExport).not.toHaveBeenCalled()
  })

  it('shows error toast when export fails', async () => {
    const { toast } = await import('@/stores/toastStore')
    vi.mocked(saveExportService.saveExport).mockRejectedValueOnce(new Error('Network error'))
    renderModal()
    await userEvent.click(screen.getByRole('button', { name: /export/i }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('PNG export failed'))
  })

  describe('preview', () => {
    it('renders a live preview of the current options', async () => {
      vi.mocked(pisService.fetchPIPNG).mockResolvedValue(renderedBlob)
      renderModal()

      const img = await screen.findByAltText(/preview of the roadmap bars export/i)
      expect(img).toHaveAttribute('src', 'blob:preview')
      expect(pisService.fetchPIPNG).toHaveBeenCalledWith(
        'pi-123', expect.objectContaining({ layout: 'roadmap' }), expect.anything(),
      )
    })

    it('re-renders the preview when an option changes', async () => {
      vi.mocked(pisService.fetchPIPNG).mockResolvedValue(renderedBlob)
      renderModal()
      await screen.findByAltText(/preview of the roadmap bars export/i)

      await userEvent.click(screen.getByLabelText(/heatmap/i))

      await screen.findByAltText(/preview of the heatmap export/i)
      await waitFor(() =>
        expect(pisService.fetchPIPNG).toHaveBeenLastCalledWith(
          'pi-123', expect.objectContaining({ layout: 'heatmap' }), expect.anything(),
        ),
      )
    })

    it('Export saves the image the preview already rendered', async () => {
      vi.mocked(pisService.fetchPIPNG).mockResolvedValue(renderedBlob)
      renderModal()
      await screen.findByAltText(/preview of the roadmap bars export/i)
      await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(''))

      await userEvent.click(screen.getByRole('button', { name: /^export$/i }))

      expect(saveExportService.saveExport).toHaveBeenCalledWith(
        expect.objectContaining({ filename: 'Q1 2026 - Roadmap.png' }), expect.any(Function),
      )
      expect(exportRenders()).toHaveLength(0)
      expect(defaultProps.onClose).toHaveBeenCalled()
    })

    it('does not render a preview while the dialog is closed', async () => {
      renderModal({ open: false })
      await outlastDebounce()
      expect(pisService.fetchPIPNG).not.toHaveBeenCalled()
    })

    it('says so when the preview cannot be rendered', async () => {
      vi.mocked(pisService.fetchPIPNG).mockRejectedValue(new Error('500'))
      renderModal()
      expect(await screen.findByText(/preview could not be rendered/i)).toBeInTheDocument()
    })

    it('shows a sample instead of a blank render for an empty PI', async () => {
      renderModal({ isEmpty: true })

      expect(screen.getByAltText(/sample of the roadmap bars layout/i)).toBeInTheDocument()
      expect(screen.getByText(/no swimlanes yet/i)).toBeInTheDocument()
      await userEvent.click(screen.getByLabelText(/pbi list/i))
      expect(screen.getByAltText(/sample of the pbi list layout/i)).toBeInTheDocument()

      await outlastDebounce()
      expect(pisService.fetchPIPNG).not.toHaveBeenCalled()
    })

    it('an empty PI still exports through the server', async () => {
      renderModal({ isEmpty: true })
      await userEvent.click(screen.getByRole('button', { name: /^export$/i }))
      await waitFor(() => expect(exportRenders()).toHaveLength(1))
    })

    it('clicking the preview opens it at full size', async () => {
      vi.mocked(pisService.fetchPIPNG).mockResolvedValue(renderedBlob)
      renderModal()
      await userEvent.click(await screen.findByRole('button', { name: /enlarge preview/i }))

      expect(await screen.findByRole('dialog', { name: /preview: roadmap bars/i })).toBeInTheDocument()
      await userEvent.click(screen.getByRole('button', { name: /^close$/i }))
      await waitFor(() =>
        expect(screen.queryByRole('dialog', { name: /preview: roadmap bars/i })).not.toBeInTheDocument(),
      )
      // the export dialog itself stays open
      expect(screen.getByRole('dialog', { name: /export png/i })).toBeInTheDocument()
    })
  })

  describe('file name', () => {
    it('saves as project, PI and layout, following the layout', async () => {
      renderModal({ projectName: 'Demo' })
      expect(screen.getByText('Demo - Q1 2026 - Roadmap.png')).toBeInTheDocument()

      await userEvent.click(screen.getByLabelText(/heatmap/i))
      await userEvent.click(screen.getByRole('button', { name: /^export$/i }))

      await waitFor(() =>
        expect(saveExportService.saveExport).toHaveBeenCalledWith(
          { filename: 'Demo - Q1 2026 - Heatmap.png', mimeType: 'image/png', description: 'PNG image' },
          expect.any(Function),
        ),
      )
    })

    it('has no name field: the Save dialog is where to rename', () => {
      renderModal()
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    })

    it('says the Save dialog comes next where the browser has one', () => {
      vi.mocked(saveExportService.canChooseFolder).mockReturnValue(true)
      renderModal({ projectName: 'Demo' })
      expect(screen.getByText(/next, choose where to save/i)).toHaveTextContent(
        'Next, choose where to save Demo - Q1 2026 - Roadmap.png.',
      )
    })

    it('says it downloads under that name elsewhere', () => {
      vi.mocked(saveExportService.canChooseFolder).mockReturnValue(false)
      renderModal({ projectName: 'Demo' })
      expect(screen.getByText(/downloads as/i)).toHaveTextContent('Downloads as Demo - Q1 2026 - Roadmap.png.')
    })

    it('stays open when the Save dialog is cancelled', async () => {
      vi.mocked(saveExportService.saveExport).mockResolvedValueOnce('cancelled')
      renderModal()
      await userEvent.click(screen.getByRole('button', { name: /^export$/i }))
      await waitFor(() => expect(saveExportService.saveExport).toHaveBeenCalled())
      expect(defaultProps.onClose).not.toHaveBeenCalled()
      expect(screen.getByRole('button', { name: /^export$/i })).toBeEnabled()
    })
  })
})
