/**
 * Fetch an export endpoint and hand the file to the browser as a download.
 *
 * The name comes from the response's Content-Disposition, so the server decides
 * it (`services/export_naming.py`); `filenameFallback` is used only when the
 * header is missing.
 */
export async function downloadExport(exportUrl: string, filenameFallback: string): Promise<void> {
  const resp = await fetch(exportUrl, { credentials: 'include' })
  if (!resp.ok) throw new Error(`Export failed (${resp.status})`)
  const blob = await resp.blob()
  const disposition = resp.headers.get('Content-Disposition') ?? ''
  const match = /filename="?([^"]+)"?/.exec(disposition)
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = match?.[1] ?? filenameFallback
  a.click()
  URL.revokeObjectURL(url)
}
