import type { TeamColor } from '@/types'

/**
 * How each team colour looks, in light and dark.
 *
 * The backend stores only a palette key (`schemas/team.py`, `TeamColor`), so the
 * look lives here and in the `--team-*` tokens of `styles/global.css`, which hold
 * the light and the dark value of each colour — hence no `dark:` variants below.
 * The tokens are tuned for colour-vision deficiencies and for contrast; see the
 * note beside them before changing one.
 *
 * Every class is written out in full because Tailwind finds classes by scanning
 * source text — `bg-team-${key}` would never be generated.
 *
 * Keyed by `TeamColor`, so `tsc` fails if the API gains or loses a colour and this
 * map is not updated with it.
 */
export interface TeamColorClasses {
  /** Team pill on a project card: background and text. */
  readonly pill: string
  /**
   * Solid swatch: the pill's dot, the team card's initials tile, the colour picker.
   * Carries the text colour that is readable on it, for the initials.
   */
  readonly solid: string
  /** Team card: soft tint, border and the strong left accent. */
  readonly card: string
  /** Team name on the tinted card. */
  readonly title: string
  /** Secondary text on the tinted card ("5 members · 3 projects"). */
  readonly muted: string
  /** A member-load bar within contract. */
  readonly bar: string
  /** The 4px left strip of a card the team owns (feature, story, group, backlog row). */
  readonly strip: string
}

/**
 * The strip of a card no team owns: dashed grey, never a palette colour, so
 * "no team" cannot be mistaken for a team — `slate` included.
 */
export const NO_TEAM_STRIP = 'border-l-4 [border-left-style:dashed] border-l-gray-500 dark:border-l-gray-400'

const COLORS: Record<TeamColor, TeamColorClasses> = {
  indigo: {
    pill: 'bg-team-indigo-soft text-team-indigo-ink',
    solid: 'bg-team-indigo text-team-indigo-on',
    card: 'bg-team-indigo-soft border-team-indigo/30 border-l-team-indigo',
    title: 'text-team-indigo-ink',
    muted: 'text-team-indigo-ink/80',
    bar: 'bg-team-indigo/60',
    strip: 'border-l-4 border-l-team-indigo',
  },
  teal: {
    pill: 'bg-team-teal-soft text-team-teal-ink',
    solid: 'bg-team-teal text-team-teal-on',
    card: 'bg-team-teal-soft border-team-teal/30 border-l-team-teal',
    title: 'text-team-teal-ink',
    muted: 'text-team-teal-ink/80',
    bar: 'bg-team-teal/60',
    strip: 'border-l-4 border-l-team-teal',
  },
  pink: {
    pill: 'bg-team-pink-soft text-team-pink-ink',
    solid: 'bg-team-pink text-team-pink-on',
    card: 'bg-team-pink-soft border-team-pink/30 border-l-team-pink',
    title: 'text-team-pink-ink',
    muted: 'text-team-pink-ink/80',
    bar: 'bg-team-pink/60',
    strip: 'border-l-4 border-l-team-pink',
  },
  ochre: {
    pill: 'bg-team-ochre-soft text-team-ochre-ink',
    solid: 'bg-team-ochre text-team-ochre-on',
    card: 'bg-team-ochre-soft border-team-ochre/30 border-l-team-ochre',
    title: 'text-team-ochre-ink',
    muted: 'text-team-ochre-ink/80',
    bar: 'bg-team-ochre/60',
    strip: 'border-l-4 border-l-team-ochre',
  },
  sky: {
    pill: 'bg-team-sky-soft text-team-sky-ink',
    solid: 'bg-team-sky text-team-sky-on',
    card: 'bg-team-sky-soft border-team-sky/30 border-l-team-sky',
    title: 'text-team-sky-ink',
    muted: 'text-team-sky-ink/80',
    bar: 'bg-team-sky/60',
    strip: 'border-l-4 border-l-team-sky',
  },
  violet: {
    pill: 'bg-team-violet-soft text-team-violet-ink',
    solid: 'bg-team-violet text-team-violet-on',
    card: 'bg-team-violet-soft border-team-violet/30 border-l-team-violet',
    title: 'text-team-violet-ink',
    muted: 'text-team-violet-ink/80',
    bar: 'bg-team-violet/60',
    strip: 'border-l-4 border-l-team-violet',
  },
  olive: {
    pill: 'bg-team-olive-soft text-team-olive-ink',
    solid: 'bg-team-olive text-team-olive-on',
    card: 'bg-team-olive-soft border-team-olive/30 border-l-team-olive',
    title: 'text-team-olive-ink',
    muted: 'text-team-olive-ink/80',
    bar: 'bg-team-olive/60',
    strip: 'border-l-4 border-l-team-olive',
  },
  rose: {
    pill: 'bg-team-rose-soft text-team-rose-ink',
    solid: 'bg-team-rose text-team-rose-on',
    card: 'bg-team-rose-soft border-team-rose/30 border-l-team-rose',
    title: 'text-team-rose-ink',
    muted: 'text-team-rose-ink/80',
    bar: 'bg-team-rose/60',
    strip: 'border-l-4 border-l-team-rose',
  },
  green: {
    pill: 'bg-team-green-soft text-team-green-ink',
    solid: 'bg-team-green text-team-green-on',
    card: 'bg-team-green-soft border-team-green/30 border-l-team-green',
    title: 'text-team-green-ink',
    muted: 'text-team-green-ink/80',
    bar: 'bg-team-green/60',
    strip: 'border-l-4 border-l-team-green',
  },
  orange: {
    pill: 'bg-team-orange-soft text-team-orange-ink',
    solid: 'bg-team-orange text-team-orange-on',
    card: 'bg-team-orange-soft border-team-orange/30 border-l-team-orange',
    title: 'text-team-orange-ink',
    muted: 'text-team-orange-ink/80',
    bar: 'bg-team-orange/60',
    strip: 'border-l-4 border-l-team-orange',
  },
  wine: {
    pill: 'bg-team-wine-soft text-team-wine-ink',
    solid: 'bg-team-wine text-team-wine-on',
    card: 'bg-team-wine-soft border-team-wine/30 border-l-team-wine',
    title: 'text-team-wine-ink',
    muted: 'text-team-wine-ink/80',
    bar: 'bg-team-wine/60',
    strip: 'border-l-4 border-l-team-wine',
  },
  slate: {
    pill: 'bg-team-slate-soft text-team-slate-ink',
    solid: 'bg-team-slate text-team-slate-on',
    card: 'bg-team-slate-soft border-team-slate/30 border-l-team-slate',
    title: 'text-team-slate-ink',
    muted: 'text-team-slate-ink/80',
    bar: 'bg-team-slate/60',
    strip: 'border-l-4 border-l-team-slate',
  },
}

/** The palette in the backend's order — the order the colour picker shows. */
export const TEAM_COLORS = Object.keys(COLORS) as readonly TeamColor[]

/** A colour's classes; an unknown key (a newer server, a hand-edited cache) falls back to indigo. */
export function teamColor(color: string | null | undefined): TeamColorClasses {
  return COLORS[color as TeamColor] ?? COLORS.indigo
}
