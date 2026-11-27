import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import { ReportPreviewPane } from '../ReportPreviewPane'

const markdown = new Blob(['# Readout — PI 1\n\n| Team | Effort |\n|---|---|\n| Payments | 28 |\n'], {
  type: 'text/markdown; charset=utf-8',
})
const pdf = new Blob(['%PDF-1.4'], { type: 'application/pdf' })

function renderPane(props: Partial<ComponentProps<typeof ReportPreviewPane>> = {}) {
  return render(
    <ReportPreviewPane
      url="blob:report"
      file={markdown}
      format="markdown"
      reportLabel="Planning readout"
      isUpdating={false}
      isError={false}
      {...props}
    />,
  )
}

describe('ReportPreviewPane', () => {
  it('shows Markdown formatted', async () => {
    renderPane()
    const doc = await screen.findByRole('document', { name: /preview of the planning readout report/i })
    expect(doc.querySelector('h1')).toHaveTextContent('Readout — PI 1')
    expect(doc.querySelector('td')).toHaveTextContent('Payments')
  })

  it('switches to the Markdown source and back', async () => {
    renderPane()
    await screen.findByRole('document')
    await userEvent.click(screen.getByRole('button', { name: /show source/i }))

    expect(screen.getByLabelText(/preview of the planning readout report/i).tagName).toBe('PRE')
    expect(screen.getByText(/# Readout — PI 1/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /show formatted/i })).toHaveAttribute('aria-pressed', 'true')

    await userEvent.click(screen.getByRole('button', { name: /show formatted/i }))
    expect(await screen.findByRole('document')).toBeInTheDocument()
  })

  it('shows a PDF in the browser\'s viewer, with no source toggle', () => {
    renderPane({ file: pdf, format: 'pdf' })
    const frame = screen.getByTitle(/preview of the planning readout report/i)
    expect(frame.tagName).toBe('IFRAME')
    expect(frame).toHaveAttribute('src', 'blob:report#view=FitH')
    expect(screen.queryByRole('button', { name: /show source/i })).not.toBeInTheDocument()
  })

  it('keeps showing the previous Markdown as Markdown while the PDF renders', async () => {
    renderPane({ file: markdown, format: 'pdf', isUpdating: true })
    expect(await screen.findByRole('document')).toBeInTheDocument()
    expect(screen.queryByTitle(/preview of/i)).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Updating…')
  })

  it('says so while nothing has rendered yet, and when rendering failed', () => {
    const { rerender } = renderPane({ url: undefined, file: undefined })
    expect(screen.getByText('Rendering preview…')).toBeInTheDocument()

    rerender(
      <ReportPreviewPane url={undefined} file={undefined} format="pdf" reportLabel="Readiness"
        isUpdating={false} isError />,
    )
    expect(screen.getByText(/could not be rendered/i)).toBeInTheDocument()
  })

  it('opens the report full size', async () => {
    renderPane({ file: pdf, format: 'pdf' })
    await userEvent.click(screen.getByRole('button', { name: /enlarge/i }))
    expect(await screen.findByRole('dialog', { name: /preview: planning readout/i })).toBeInTheDocument()
    expect(screen.getAllByTitle(/preview of the planning readout report/i)).toHaveLength(2)
  })
})
