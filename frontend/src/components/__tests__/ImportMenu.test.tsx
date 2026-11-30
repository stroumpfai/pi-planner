import { vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ImportMenu } from '../ImportMenu'

function renderMenu() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const invalidate = vi.spyOn(qc, 'invalidateQueries')
  render(<QueryClientProvider client={qc}><ImportMenu /></QueryClientProvider>)
  return { invalidate }
}

const file = (name = 'backup.json') => new File(['{}'], name, { type: 'application/json' })
const created = () => new Response(JSON.stringify({ system_id: 'new-1', name: 'Imported' }), { status: 201 })

describe('ImportMenu', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('offers a project import and a team import', async () => {
    renderMenu()
    await userEvent.click(screen.getByRole('button', { name: /^import$/i }))
    const items = await screen.findAllByRole('menuitem')
    expect(items.map((item) => item.textContent)).toEqual([
      'Import projectFrom a project export (.json)',
      'Import teamFrom a team export (.json)',
    ])
  })

  it('opens the matching file picker from each item', async () => {
    renderMenu()
    const projectInput = screen.getByLabelText('Import project file')
    const teamInput = screen.getByLabelText('Import team file')
    const projectClick = vi.spyOn(projectInput, 'click')
    const teamClick = vi.spyOn(teamInput, 'click')

    await userEvent.click(screen.getByRole('button', { name: /^import$/i }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /import team/i }))
    expect(teamClick).toHaveBeenCalledTimes(1)
    expect(projectClick).not.toHaveBeenCalled()
  })

  it('posts a project file to the project endpoint, then refreshes projects', async () => {
    const fetchMock = vi.fn().mockResolvedValue(created())
    vi.stubGlobal('fetch', fetchMock)
    const { invalidate } = renderMenu()

    await userEvent.upload(screen.getByLabelText('Import project file'), file())
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['projects'] }))
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/projects/import')
  })

  it('posts a team file to the team endpoint, then refreshes teams', async () => {
    const fetchMock = vi.fn().mockResolvedValue(created())
    vi.stubGlobal('fetch', fetchMock)
    const { invalidate } = renderMenu()

    await userEvent.upload(screen.getByLabelText('Import team file'), file('team.json'))
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['teams'] }))
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/teams/import')
  })

  it('says Importing… while the upload runs', async () => {
    let resolve!: (r: Response) => void
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise<Response>((r) => { resolve = r })))
    renderMenu()

    await userEvent.upload(screen.getByLabelText('Import project file'), file())
    expect(screen.getByRole('button', { name: /importing…/i })).toBeDisabled()
    resolve(created())
    expect(await screen.findByRole('button', { name: /^import$/i })).toBeEnabled()
  })

  it('shows the server message when an import is refused', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ detail: { message: 'Invalid format' } }), { status: 422 }),
    ))
    renderMenu()
    await userEvent.upload(screen.getByLabelText('Import project file'), file('bad.json'))
    expect(await screen.findByText('Invalid format')).toBeInTheDocument()
  })

  it('asks before creating holiday calendars a team file names, then retries with consent', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        detail: { error: 'CALENDARS_MISSING', message: 'missing', calendars: ['Switzerland'] },
      }), { status: 409 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        system_id: 't-2', name: 'Imported', import_notes: ['Created holiday calendar "Switzerland" with 9 entries.'],
      }), { status: 201 }))
    vi.stubGlobal('fetch', fetchMock)
    renderMenu()

    await userEvent.upload(screen.getByLabelText('Import team file'), file('team.json'))
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('Switzerland')
    await userEvent.click(screen.getByRole('button', { name: /create and import/i }))

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(fetchMock.mock.calls[1][0]).toBe('/api/v1/teams/import?create_missing_calendars=true')
    expect(await screen.findByText(/Created holiday calendar "Switzerland"/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByText(/Created holiday calendar/)).not.toBeInTheDocument()
  })
})
