import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest'
import { canChooseFolder, saveExport } from '../saveExport'

const target = { filename: 'Demo - PI 1 - Heatmap.png', mimeType: 'image/png', description: 'PNG image' }
const blob = new Blob(['png'])

type PickerWindow = Window & { showSaveFilePicker?: unknown }

/** Give jsdom the Chromium-only Save dialog. */
function setPicker(picker: unknown): void {
  (window as PickerWindow).showSaveFilePicker = picker
}

function fakeHandle() {
  const writable = { write: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined) }
  const handle = {
    createWritable: vi.fn().mockResolvedValue(writable),
    remove: vi.fn().mockResolvedValue(undefined),
  }
  return { handle, writable }
}

afterEach(() => {
  delete (window as PickerWindow).showSaveFilePicker
  vi.restoreAllMocks()
})

describe('without a Save dialog (Firefox, Safari)', () => {
  const click = vi.fn()

  beforeEach(() => {
    click.mockClear()
    URL.createObjectURL = vi.fn(() => 'blob:x')
    URL.revokeObjectURL = vi.fn()
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(click)
  })

  it('cannot choose a folder', () => {
    expect(canChooseFolder()).toBe(false)
  })

  it('downloads under the chosen name', async () => {
    const anchor = document.createElement('a')
    vi.spyOn(document, 'createElement').mockReturnValue(anchor)

    const result = await saveExport(target, () => Promise.resolve(blob))

    expect(result).toBe('saved')
    expect(anchor.download).toBe('Demo - PI 1 - Heatmap.png')
    expect(click).toHaveBeenCalledOnce()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:x')
  })

  it('downloads nothing when the render fails', async () => {
    await expect(saveExport(target, () => Promise.reject(new Error('500')))).rejects.toThrow('500')
    expect(click).not.toHaveBeenCalled()
  })
})

describe('with a Save dialog (Chrome, Edge)', () => {
  it('can choose a folder', () => {
    setPicker(vi.fn())
    expect(canChooseFolder()).toBe(true)
  })

  it('suggests the name, remembers the folder, then writes the file', async () => {
    const { handle, writable } = fakeHandle()
    const picker = vi.fn().mockResolvedValue(handle)
    setPicker(picker)

    const result = await saveExport(target, () => Promise.resolve(blob))

    expect(result).toBe('saved')
    expect(picker).toHaveBeenCalledWith({
      suggestedName: 'Demo - PI 1 - Heatmap.png',
      id: 'pi-export',
      types: [{ description: 'PNG image', accept: { 'image/png': ['.png'] } }],
    })
    expect(writable.write).toHaveBeenCalledWith(blob)
    expect(writable.close).toHaveBeenCalled()
  })

  it('opens the dialog before rendering, while the click still allows it', async () => {
    const order: string[] = []
    const { handle } = fakeHandle()
    setPicker(vi.fn(() => {
      order.push('picker')
      return Promise.resolve(handle)
    }))

    await saveExport(target, () => {
      order.push('render')
      return Promise.resolve(blob)
    })

    expect(order).toEqual(['picker', 'render'])
  })

  it('reports a closed dialog as cancelled, without rendering', async () => {
    setPicker(vi.fn().mockRejectedValue(
      new DOMException('The user aborted a request.', 'AbortError'),
    ))
    const produce = vi.fn(() => Promise.resolve(blob))

    expect(await saveExport(target, produce)).toBe('cancelled')
    expect(produce).not.toHaveBeenCalled()
  })

  it('removes the empty file it was given when the render fails', async () => {
    const { handle } = fakeHandle()
    setPicker(vi.fn().mockResolvedValue(handle))

    await expect(saveExport(target, () => Promise.reject(new Error('500')))).rejects.toThrow('500')
    expect(handle.remove).toHaveBeenCalled()
  })

  it('passes other picker errors on', async () => {
    setPicker(vi.fn().mockRejectedValue(
      new DOMException('Not allowed', 'SecurityError'),
    ))
    await expect(saveExport(target, () => Promise.resolve(blob))).rejects.toThrow('Not allowed')
  })
})
