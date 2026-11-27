// Saving an export where the user wants it.
//
// Chrome and Edge have the File System Access API: `showSaveFilePicker` opens the
// native "Save as" dialog, with our name pre-filled and the folder used last
// time (remembered per `id`). Firefox and Safari don't, and a web page can't pick
// a folder by itself, so there the file is downloaded under the chosen name into
// the browser's download folder.

interface SaveFilePickerOptions {
  suggestedName?: string
  /** The browser remembers the last folder per id. */
  id?: string
  types?: { description?: string; accept: Record<string, string[]> }[]
}

type ShowSaveFilePicker = (options?: SaveFilePickerOptions) => Promise<FileSystemFileHandle>

/** All PI exports share one remembered folder. */
const PICKER_ID = 'pi-export'

function savePicker(): ShowSaveFilePicker | undefined {
  const picker = (window as Window & { showSaveFilePicker?: unknown }).showSaveFilePicker
  return typeof picker === 'function' ? (picker.bind(window) as ShowSaveFilePicker) : undefined
}

/** Whether exporting lets the user choose the folder (a native Save dialog). */
export function canChooseFolder(): boolean {
  return savePicker() !== undefined
}

export interface SaveTarget {
  /** Suggested filename, extension included. */
  filename: string
  mimeType: string
  /** Shown in the Save dialog's file-type list, e.g. "PNG image". */
  description: string
}

export type SaveResult = 'saved' | 'cancelled'

function download(blob: Blob, filename: string): void {
  const href = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = href
  a.download = filename
  a.click()
  URL.revokeObjectURL(href)
}

/**
 * Save an export: ask where (when the browser can), then `produce` the bytes and
 * write them. The picker opens *before* `produce` runs, because a browser only
 * opens it straight after the click — a slow server render first would lose
 * that permission. Resolves 'cancelled' if the user closes the Save dialog.
 */
export async function saveExport(target: SaveTarget, produce: () => Promise<Blob>): Promise<SaveResult> {
  const picker = savePicker()
  if (!picker) {
    download(await produce(), target.filename)
    return 'saved'
  }

  const ext = target.filename.slice(target.filename.lastIndexOf('.'))
  let handle: FileSystemFileHandle
  try {
    handle = await picker({
      suggestedName: target.filename,
      id: PICKER_ID,
      types: [{ description: target.description, accept: { [target.mimeType]: [ext] } }],
    })
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return 'cancelled'
    throw err
  }

  try {
    const blob = await produce()
    const writable = await handle.createWritable()
    await writable.write(blob)
    await writable.close()
  } catch (err) {
    // Don't leave an empty file behind where the user asked to save. remove() is
    // Chromium-only and not in TypeScript's DOM types yet.
    const removable = handle as FileSystemFileHandle & { remove?: () => Promise<void> }
    await removable.remove?.().catch(() => undefined)
    throw err
  }
  return 'saved'
}
