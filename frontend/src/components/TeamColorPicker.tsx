import { TEAM_COLORS, teamColor } from '@/utils/teamColors'
import type { TeamColor } from '@/types'

interface Props {
  /** The chosen colour; null means "let the server pick" (create only). */
  readonly value: TeamColor | null
  readonly onChange: (value: TeamColor | null) => void
  /** Offer "Automatic" — on create, where the server picks the least-used colour. */
  readonly allowAutomatic?: boolean
  /** Prefixes the radio ids, so two pickers never share one. */
  readonly idPrefix: string
}

const label = (color: string) => color[0].toUpperCase() + color.slice(1)

const SWATCH =
  'block w-7 h-7 rounded-full cursor-pointer ring-offset-2 ring-offset-white dark:ring-offset-gray-800 ' +
  'peer-checked:ring-2 peer-checked:ring-gray-900 dark:peer-checked:ring-gray-100 ' +
  'peer-focus-visible:ring-2 peer-focus-visible:ring-blue-500'

/**
 * A team's colour: its pill on every project card, the tint of its lane on the
 * home page and the strip of the cards it owns. Native radios, so arrow keys and
 * screen readers work as for any other choice; the swatch is the label.
 *
 * A grid, not a wrapping row: twelve swatches do not fit one line of the modal, and
 * a row would break wherever the width ran out. Six columns give two full rows;
 * seven when "Automatic" makes it thirteen.
 */
export function TeamColorPicker({ value, onChange, allowAutomatic = false, idPrefix }: Props) {
  const radio = (key: TeamColor | null, swatch: React.ReactNode, name: string) => {
    const id = `${idPrefix}-${key ?? 'auto'}`
    return (
      <span key={id} className="relative">
        <input
          id={id}
          type="radio"
          name={`${idPrefix}-color`}
          aria-label={name}
          checked={value === key}
          onChange={() => onChange(key)}
          className="peer sr-only"
        />
        <label htmlFor={id} title={name} className={SWATCH}>
          {swatch}
        </label>
      </span>
    )
  }

  return (
    <fieldset>
      <legend className="block text-sm font-medium text-gray-700 dark:text-gray-300">Colour</legend>
      <div className={`mt-2 grid w-fit gap-2.5 ${allowAutomatic ? 'grid-cols-7' : 'grid-cols-6'}`}>
        {allowAutomatic &&
          radio(
            null,
            <span className="flex w-full h-full items-center justify-center rounded-full border-2 border-dashed border-gray-300 dark:border-gray-500 text-[10px] font-semibold text-gray-500 dark:text-gray-400">
              Auto
            </span>,
            'Automatic',
          )}
        {TEAM_COLORS.map((key) =>
          radio(key, <span className={`block w-full h-full rounded-full ${teamColor(key).solid}`} />, label(key)),
        )}
      </div>
      <p className="mt-1 text-xs text-gray-400 dark:text-gray-500">
        {allowAutomatic && value === null
          ? 'Picks the colour fewest teams use.'
          : 'Marks the team on project cards, its lane on the home page and the cards it owns.'}
      </p>
    </fieldset>
  )
}
