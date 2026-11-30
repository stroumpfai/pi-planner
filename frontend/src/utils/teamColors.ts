import type { TeamColor } from '@/types'

/**
 * How each team colour looks, in light and dark.
 *
 * The backend stores only a palette key (`schemas/team.py`, `TeamColor`), so the
 * look lives here. Every class is written out in full because Tailwind finds
 * classes by scanning source text — `bg-${key}-100` would never be generated.
 *
 * Keyed by `TeamColor`, so `tsc` fails if the API gains or loses a colour and this
 * map is not updated with it.
 */
export interface TeamColorClasses {
  /** Team pill on a project card: background and text. */
  readonly pill: string
  /** Solid swatch: the pill's dot, the team card's initials tile, the colour picker. */
  readonly solid: string
  /** Team card: soft tint, border and the strong left accent. */
  readonly card: string
  /** Team name on the tinted card. */
  readonly title: string
  /** Secondary text on the tinted card ("5 members · 3 projects"). */
  readonly muted: string
  /** A member-load bar within contract. */
  readonly bar: string
}

const COLORS: Record<TeamColor, TeamColorClasses> = {
  indigo: {
    pill: 'bg-indigo-100 text-indigo-900 dark:bg-indigo-900/50 dark:text-indigo-100',
    solid: 'bg-indigo-600 dark:bg-indigo-500',
    card: 'bg-indigo-50 border-indigo-200 border-l-indigo-600 dark:bg-indigo-950/40 dark:border-indigo-900 dark:border-l-indigo-500',
    title: 'text-indigo-900 dark:text-indigo-100',
    muted: 'text-indigo-700 dark:text-indigo-300',
    bar: 'bg-indigo-300 dark:bg-indigo-700',
  },
  teal: {
    pill: 'bg-teal-100 text-teal-900 dark:bg-teal-900/50 dark:text-teal-100',
    solid: 'bg-teal-700 dark:bg-teal-500',
    card: 'bg-teal-50 border-teal-200 border-l-teal-700 dark:bg-teal-950/40 dark:border-teal-900 dark:border-l-teal-500',
    title: 'text-teal-900 dark:text-teal-100',
    muted: 'text-teal-700 dark:text-teal-300',
    bar: 'bg-teal-300 dark:bg-teal-700',
  },
  pink: {
    pill: 'bg-pink-100 text-pink-900 dark:bg-pink-900/50 dark:text-pink-100',
    solid: 'bg-pink-700 dark:bg-pink-500',
    card: 'bg-pink-50 border-pink-200 border-l-pink-700 dark:bg-pink-950/40 dark:border-pink-900 dark:border-l-pink-500',
    title: 'text-pink-900 dark:text-pink-100',
    muted: 'text-pink-700 dark:text-pink-300',
    bar: 'bg-pink-300 dark:bg-pink-700',
  },
  amber: {
    pill: 'bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-amber-100',
    solid: 'bg-amber-600 dark:bg-amber-500',
    card: 'bg-amber-50 border-amber-200 border-l-amber-600 dark:bg-amber-950/40 dark:border-amber-900 dark:border-l-amber-500',
    title: 'text-amber-900 dark:text-amber-100',
    muted: 'text-amber-800 dark:text-amber-300',
    bar: 'bg-amber-300 dark:bg-amber-700',
  },
  sky: {
    pill: 'bg-sky-100 text-sky-900 dark:bg-sky-900/50 dark:text-sky-100',
    solid: 'bg-sky-600 dark:bg-sky-500',
    card: 'bg-sky-50 border-sky-200 border-l-sky-600 dark:bg-sky-950/40 dark:border-sky-900 dark:border-l-sky-500',
    title: 'text-sky-900 dark:text-sky-100',
    muted: 'text-sky-700 dark:text-sky-300',
    bar: 'bg-sky-300 dark:bg-sky-700',
  },
  violet: {
    pill: 'bg-violet-100 text-violet-900 dark:bg-violet-900/50 dark:text-violet-100',
    solid: 'bg-violet-600 dark:bg-violet-500',
    card: 'bg-violet-50 border-violet-200 border-l-violet-600 dark:bg-violet-950/40 dark:border-violet-900 dark:border-l-violet-500',
    title: 'text-violet-900 dark:text-violet-100',
    muted: 'text-violet-700 dark:text-violet-300',
    bar: 'bg-violet-300 dark:bg-violet-700',
  },
  lime: {
    pill: 'bg-lime-100 text-lime-900 dark:bg-lime-900/50 dark:text-lime-100',
    solid: 'bg-lime-700 dark:bg-lime-500',
    card: 'bg-lime-50 border-lime-200 border-l-lime-700 dark:bg-lime-950/40 dark:border-lime-900 dark:border-l-lime-500',
    title: 'text-lime-900 dark:text-lime-100',
    muted: 'text-lime-800 dark:text-lime-300',
    bar: 'bg-lime-400 dark:bg-lime-700',
  },
  rose: {
    pill: 'bg-rose-100 text-rose-900 dark:bg-rose-900/50 dark:text-rose-100',
    solid: 'bg-rose-600 dark:bg-rose-500',
    card: 'bg-rose-50 border-rose-200 border-l-rose-600 dark:bg-rose-950/40 dark:border-rose-900 dark:border-l-rose-500',
    title: 'text-rose-900 dark:text-rose-100',
    muted: 'text-rose-700 dark:text-rose-300',
    bar: 'bg-rose-300 dark:bg-rose-700',
  },
}

/** The palette in the backend's order — the order the colour picker shows. */
export const TEAM_COLORS = Object.keys(COLORS) as readonly TeamColor[]

/** A colour's classes; an unknown key (a newer server, a hand-edited cache) falls back to indigo. */
export function teamColor(color: string | null | undefined): TeamColorClasses {
  return COLORS[color as TeamColor] ?? COLORS.indigo
}
