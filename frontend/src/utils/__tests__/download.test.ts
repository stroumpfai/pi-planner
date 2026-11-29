import { vi } from 'vitest'
import { downloadExport } from '../download'

describe('downloadExport', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('saves the file under the name the server gives, else the fallback', async () => {
    const clicks: string[] = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicks.push(this.download)
    })
    URL.createObjectURL = vi.fn(() => 'blob:x')
    URL.revokeObjectURL = vi.fn()

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      new Response('{}', { headers: { 'Content-Disposition': 'attachment; filename="ISK_2026-11-29.json"' } }),
    ))
    await downloadExport('/api/v1/projects/p/export', 'ISK.json')

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}')))
    await downloadExport('/api/v1/projects/p/export', 'ISK.json')

    expect(clicks).toEqual(['ISK_2026-11-29.json', 'ISK.json'])
  })

  it('throws on a failed response instead of saving the error body', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('nope', { status: 403 })))
    await expect(downloadExport('/api/v1/teams/t/export', 'T.json')).rejects.toThrow('Export failed (403)')
  })
})
