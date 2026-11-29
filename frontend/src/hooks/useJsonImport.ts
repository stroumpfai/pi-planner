import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'

/** A team file naming holiday calendars this installation lacks (public-holidays.md §8.2). */
export interface MissingCalendars {
  readonly file: File
  readonly calendars: readonly string[]
}

export interface JsonImport {
  readonly loading: boolean
  readonly error: string | null
  /** What the server adjusted on the way in ("renamed to …"), shown until dismissed. */
  readonly notes: readonly string[]
  readonly dismissNotes: () => void
  /** Set when the server asks before creating app-wide calendars; answer with confirm/cancel. */
  readonly missing: MissingCalendars | null
  readonly confirmMissing: () => void
  readonly cancelMissing: () => void
  readonly upload: (file: File) => Promise<void>
}

/**
 * Upload a project or team export file (`POST …/import`) and refresh the list it
 * lands in.
 *
 * Holiday calendars are app-wide, so a team file that names calendars this
 * installation lacks is refused with 409 CALENDARS_MISSING until someone says yes;
 * `confirmMissing` retries with `create_missing_calendars=true`.
 */
export function useJsonImport(importUrl: string, queryKey: readonly string[]): JsonImport {
  const qc = useQueryClient()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notes, setNotes] = useState<string[]>([])
  const [missing, setMissing] = useState<MissingCalendars | null>(null)

  const send = async (file: File, createMissingCalendars: boolean) => {
    setLoading(true)
    setError(null)
    setNotes([])
    try {
      const form = new FormData()
      form.append('file', file)
      const url = createMissingCalendars ? `${importUrl}?create_missing_calendars=true` : importUrl
      const resp = await fetch(url, { method: 'POST', body: form, credentials: 'include' })
      const body = await resp.json().catch(() => ({}))
      if (!resp.ok) {
        if (resp.status === 409 && body?.detail?.error === 'CALENDARS_MISSING') {
          setMissing({ file, calendars: body.detail.calendars ?? [] })
          return
        }
        setError(body?.detail?.message ?? 'Import failed')
        return
      }
      setNotes(Array.isArray(body?.import_notes) ? body.import_notes : [])
      await qc.invalidateQueries({ queryKey })
      if (createMissingCalendars) await qc.invalidateQueries({ queryKey: ['holidayCalendars'] })
    } catch {
      setError('Import failed')
    } finally {
      setLoading(false)
    }
  }

  return {
    loading,
    error,
    notes,
    dismissNotes: () => setNotes([]),
    missing,
    confirmMissing: () => {
      const pending = missing
      setMissing(null)
      if (pending) void send(pending.file, true)
    },
    cancelMissing: () => setMissing(null),
    upload: (file) => send(file, false),
  }
}
