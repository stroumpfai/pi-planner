import { useEffect, useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'

/** How long the options must stay still before the preview is re-rendered. */
export const PREVIEW_DEBOUNCE_MS = 300

function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs)
    return () => clearTimeout(timer)
  }, [value, delayMs])
  return debounced
}

/** An object URL for `blob`, revoked when the blob changes or the caller unmounts. */
function useObjectUrl(blob: Blob | undefined): string | undefined {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    if (!blob) {
      setUrl(undefined)
      return
    }
    const next = URL.createObjectURL(blob)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [blob])
  return url
}

export interface ExportPreview {
  /** Object URL of the file to show; the previous render while a new one loads. */
  url: string | undefined
  /** The file shown at `url` (possibly for previous options). */
  shown: Blob | undefined
  /** The render for exactly the current options, ready to save — undefined while stale. */
  blob: Blob | undefined
  /** A render for newer options is pending (debouncing or in flight). */
  isUpdating: boolean
  isError: boolean
}

/**
 * Live preview of a PI export (PNG image, report): the same server render that
 * Export saves, re-fetched as the options change — debounced, with superseded
 * requests aborted, and the previous render kept on screen meanwhile.
 */
export function useExportPreview<O>(
  kind: string,
  piId: string,
  options: O,
  render: (piId: string, options: O, signal: AbortSignal) => Promise<Blob>,
  enabled: boolean,
): ExportPreview {
  const debounced = useDebouncedValue(options, PREVIEW_DEBOUNCE_MS)
  const query = useQuery({
    queryKey: ['export-preview', kind, piId, debounced],
    queryFn: ({ signal }) => render(piId, debounced, signal),
    enabled,
    placeholderData: keepPreviousData,
    retry: false,
  })
  const url = useObjectUrl(query.data)
  const settled = debounced === options && !query.isPlaceholderData
  return {
    url,
    shown: query.data,
    blob: settled && !query.isFetching ? query.data : undefined,
    isUpdating: enabled && (!settled || query.isFetching),
    isError: settled && query.isError,
  }
}
