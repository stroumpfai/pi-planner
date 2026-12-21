import { useEffect, useMemo, useState } from 'react'
import { useOwnershipPreview } from '@/hooks/useTeamProjects'
import { errorDetail } from '@/services/api'
import type { OwnershipChange } from '@/types'
import { describeOwnership, parseAreaPaths } from '@/utils/ownership'

interface Props {
  readonly teamId: string
  /** '' until a project is chosen: nothing is previewed without one. */
  readonly projectId: string
  /** The area paths as typed, one per line. */
  readonly areaPaths: string
  readonly onAreaPaths: (value: string) => void
  readonly isDefault: boolean
  readonly onDefault: (value: boolean) => void
  /**
   * The team is the project's default already. The box then cannot be cleared:
   * a project keeps a default team, and it moves by naming another one.
   */
  readonly wasDefault?: boolean
  /** The paths the assignment holds now, to know whether anything was changed. */
  readonly initialAreaPaths?: readonly string[]
  readonly idPrefix: string
}

const PREVIEW_DELAY_MS = 400

/**
 * Which of a project's items this team owns (ADR 0027).
 *
 * Area paths are the rule: an item whose Area Path is one of them, or lies below
 * one, belongs to the team — the longest match wins. The default team owns what
 * nothing else claims. Both are previewed before the save, as counts of items
 * that would change owner, because a rule one segment too short claims a whole
 * product.
 */
export function OwnershipFields({
  teamId, projectId, areaPaths, onAreaPaths, isDefault, onDefault,
  wasDefault = false, initialAreaPaths, idPrefix,
}: Props) {
  const paths = useMemo(() => parseAreaPaths(areaPaths), [areaPaths])
  const pathsKey = paths.join('\n')

  const change = useMemo<OwnershipChange | null>(() => {
    const pathsMoved = initialAreaPaths === undefined
      ? paths.length > 0
      : pathsKey !== initialAreaPaths.join('\n')
    const defaultMoved = isDefault !== wasDefault
    if (!pathsMoved && !defaultMoved && initialAreaPaths !== undefined) return null
    return {
      unassign: false,
      ...(pathsMoved ? { area_paths: paths } : {}),
      ...(defaultMoved ? { is_default: isDefault } : {}),
    }
    // `paths` is derived from `pathsKey`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathsKey, isDefault, wasDefault, initialAreaPaths])

  // Typing a path asks once it rests, not on every keystroke.
  const [asked, setAsked] = useState<OwnershipChange | null>(change)
  useEffect(() => {
    const timer = setTimeout(() => setAsked(change), PREVIEW_DELAY_MS)
    return () => clearTimeout(timer)
  }, [change])

  const preview = useOwnershipPreview(teamId, projectId, asked)
  const lines = preview.data && asked ? describeOwnership(preview.data) : []
  const refusal = preview.error ? (errorDetail(preview.error)?.message ?? null) : null

  return (
    <fieldset>
      <legend className="text-sm font-medium text-gray-700 dark:text-gray-300">Ownership</legend>
      <label htmlFor={`${idPrefix}-area-paths`} className="mt-2 block text-xs font-medium text-gray-600 dark:text-gray-400">
        Area paths, one per line
      </label>
      <textarea
        id={`${idPrefix}-area-paths`}
        name="area_paths"
        rows={3}
        value={areaPaths}
        onChange={(e) => onAreaPaths(e.target.value)}
        placeholder={'Shop\\Checkout'}
        className="mt-1 block w-full rounded-md border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 shadow-xs focus:border-blue-500 focus:ring-blue-500 sm:text-sm font-mono"
      />
      <p className="mt-1 text-xs text-gray-400 dark:text-gray-500">
        An item whose Area Path is one of these, or below one, belongs to this team. The longest match wins.
      </p>

      <label className="mt-3 flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300">
        <input
          type="checkbox"
          name="is_default"
          checked={isDefault}
          disabled={wasDefault}
          onChange={(e) => onDefault(e.target.checked)}
          className="mt-1"
        />
        <span>
          Default team
          <span className="block text-xs text-gray-400 dark:text-gray-500">
            {wasDefault
              ? 'Owns every item nothing else claims. To change it, make another team the default.'
              : 'Owns every item no area path and no explicit owner claims. A project has one.'}
          </span>
        </span>
      </label>

      {refusal && <p role="alert" className="mt-2 text-xs text-red-600 dark:text-red-400">{refusal}</p>}
      {!refusal && asked && projectId !== '' && preview.data && (
        <div
          role="status"
          aria-label="Ownership preview"
          className="mt-2 rounded-md bg-band/60 px-3 py-2 text-xs text-gray-600 dark:text-gray-300"
        >
          {lines.length === 0 ? (
            <p>No item changes owner.</p>
          ) : (
            <ul className="space-y-0.5">
              {lines.map((line) => <li key={line}>{line}</li>)}
            </ul>
          )}
        </div>
      )}
    </fieldset>
  )
}
