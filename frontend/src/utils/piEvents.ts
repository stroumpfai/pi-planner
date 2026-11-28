import type { PIEventColor } from '@/types'

export interface EventColorConfig {
  label: string
  /** The swatch in the event modal. */
  swatchClass: string
  /** Label chip: background and text. */
  colorClass: string
  /** The timeline marker's diamond. */
  dotClass: string
  /** The dashed line the event drops through the swimlanes. */
  lineClass: string
}

/**
 * The colours an event can take, in the order the modal offers them. Colours carry
 * no fixed meaning: a team decides what its colours say. The PNG export and the
 * dashboard hold the same shades (`_EVENT_STYLE` in backend/app/services/pi_export.py).
 */
export const EVENT_COLOR_CONFIG: Record<PIEventColor, EventColorConfig> = {
  blue:   { label: 'Blue',   swatchClass: 'bg-blue-500',   colorClass: 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300',         dotClass: 'bg-blue-500',   lineClass: 'border-blue-500' },
  green:  { label: 'Green',  swatchClass: 'bg-green-500',  colorClass: 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300',     dotClass: 'bg-green-500',  lineClass: 'border-green-500' },
  orange: { label: 'Orange', swatchClass: 'bg-orange-500', colorClass: 'bg-orange-100 text-orange-800 dark:bg-orange-900/40 dark:text-orange-300', dotClass: 'bg-orange-500', lineClass: 'border-orange-500' },
  red:    { label: 'Red',    swatchClass: 'bg-red-500',    colorClass: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300',             dotClass: 'bg-red-500',    lineClass: 'border-red-500' },
  purple: { label: 'Purple', swatchClass: 'bg-purple-500', colorClass: 'bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-300', dotClass: 'bg-purple-500', lineClass: 'border-purple-500' },
  gray:   { label: 'Gray',   swatchClass: 'bg-gray-500',   colorClass: 'bg-gray-100 text-gray-700 dark:bg-gray-700/60 dark:text-gray-300',         dotClass: 'bg-gray-500',   lineClass: 'border-gray-500' },
}

export const DEFAULT_EVENT_COLOR: PIEventColor = 'blue'

export const EVENT_COLORS = Object.keys(EVENT_COLOR_CONFIG) as PIEventColor[]

/** The most an event's notes may hold; the API enforces the same. */
export const EVENT_NOTES_MAX = 500
