import { useRef } from 'react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { useJsonImport, type JsonImport } from '@/hooks/useJsonImport'

const ITEM =
  'flex flex-col gap-0.5 px-3 py-2 outline-none cursor-pointer rounded-md data-[highlighted]:bg-gray-50 ' +
  'dark:data-[highlighted]:bg-gray-700 data-[disabled]:opacity-40 data-[disabled]:cursor-not-allowed'

interface FileInputProps {
  readonly label: string
  readonly importer: JsonImport
  readonly inputRef: React.RefObject<HTMLInputElement | null>
}

/**
 * Hidden, and outside the menu: Radix unmounts the menu's content when it closes,
 * which would take an input inside it — and the file it was about to deliver — along.
 * The label is what tests and E2E specs select by.
 */
function FileInput({ label, importer, inputRef }: FileInputProps) {
  return (
    <input
      ref={inputRef}
      type="file"
      accept=".json"
      className="hidden"
      aria-label={label}
      onChange={async (e) => {
        const file = e.target.files?.[0]
        e.target.value = ''
        if (file) await importer.upload(file)
      }}
    />
  )
}

/**
 * The home page's one Import button, offering the two files the app exports: a
 * project and a team. Both used to be separate buttons above separate tables.
 */
export function ImportMenu() {
  const projects = useJsonImport('/api/v1/projects/import', ['projects'])
  const teams = useJsonImport('/api/v1/teams/import', ['teams'])
  const projectFile = useRef<HTMLInputElement>(null)
  const teamFile = useRef<HTMLInputElement>(null)

  const loading = projects.loading || teams.loading
  const error = projects.error ?? teams.error
  const notes = [...projects.notes, ...teams.notes]

  return (
    <div className="relative">
      <FileInput label="Import project file" importer={projects} inputRef={projectFile} />
      <FileInput label="Import team file" importer={teams} inputRef={teamFile} />

      <DropdownMenu.Root>
        <DropdownMenu.Trigger
          disabled={loading}
          className="inline-flex items-center gap-1.5 pl-4 pr-3 py-2 text-sm font-medium text-gray-700 dark:text-gray-200 bg-canvas shadow-soft-sm hover:shadow-soft rounded-lg transition-shadow disabled:opacity-50"
        >
          {loading ? 'Importing…' : 'Import'}
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="end"
            sideOffset={6}
            className="z-50 w-56 rounded-lg bg-white dark:bg-gray-800 shadow-xl border border-gray-100 dark:border-gray-700 p-1"
          >
            <DropdownMenu.Item className={ITEM} onSelect={() => projectFile.current?.click()}>
              <span className="text-sm font-medium text-gray-900 dark:text-gray-100">Import project</span>
              <span className="text-xs text-gray-500 dark:text-gray-400">From a project export (.json)</span>
            </DropdownMenu.Item>
            <DropdownMenu.Item className={ITEM} onSelect={() => teamFile.current?.click()}>
              <span className="text-sm font-medium text-gray-900 dark:text-gray-100">Import team</span>
              <span className="text-xs text-gray-500 dark:text-gray-400">From a team export (.json)</span>
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>

      {error && (
        <p className="absolute top-full right-0 mt-1 text-xs text-red-500 whitespace-nowrap">{error}</p>
      )}
      {notes.length > 0 && (
        <ul role="status" className="absolute top-full right-0 mt-1 w-72 z-10 rounded-md bg-amber-50 dark:bg-amber-950/40 p-2 text-xs text-amber-900 dark:text-amber-200 shadow-soft">
          {notes.map((note) => <li key={note}>{note}</li>)}
          <li>
            <button
              type="button"
              onClick={() => { projects.dismissNotes(); teams.dismissNotes() }}
              className="mt-1 underline"
            >
              Dismiss
            </button>
          </li>
        </ul>
      )}
      <ConfirmDialog
        open={teams.missing !== null}
        title="Create holiday calendars?"
        description={`This file uses ${teams.missing?.calendars.join(', ') ?? ''}, which ${teams.missing?.calendars.length === 1 ? "doesn't" : "don't"} exist here. Every team will be able to see them once created.`}
        confirmLabel="Create and import"
        onConfirm={teams.confirmMissing}
        onCancel={teams.cancelMissing}
      />
    </div>
  )
}
