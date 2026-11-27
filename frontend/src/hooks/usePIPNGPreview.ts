import { useEffect, useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { fetchPIPNG } from '@/services/pis'
import type { ExportFile, ExportPNGOptions } from '@/services/pis'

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

export interface PIPNGPreview {
  /** Object URL of the image to show; the previous render while a new one loads. */
  url: string | undefined
  /** The render for exactly the current options, ready to save — undefined while stale. */
  file: ExportFile | undefined
  /** A render for newer options is pending (debouncing or in flight). */
  isUpdating: boolean
  isError: boolean
}

/**
 * Live preview of the PI's PNG export: the same server render the Export button
 * downloads, re-fetched (debounced, superseded requests aborted) as options change.
 */
export function usePIPNGPreview(
  piId: string, piName: string, options: ExportPNGOptions, enabled: boolean,
): PIPNGPreview {
  const debounced = useDebouncedValue(options, PREVIEW_DEBOUNCE_MS)
  const query = useQuery({
    queryKey: ['pi-png-preview', piId, debounced],
    queryFn: ({ signal }) => fetchPIPNG(piId, piName, debounced, signal),
    enabled,
    placeholderData: keepPreviousData,
    retry: false,
  })
  const url = useObjectUrl(query.data?.blob)
  const settled = debounced === options && !query.isPlaceholderData
  return {
    url,
    file: settled && !query.isFetching ? query.data : undefined,
    isUpdating: enabled && (!settled || query.isFetching),
    isError: settled && query.isError,
  }
}
