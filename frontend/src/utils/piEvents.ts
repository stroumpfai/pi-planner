import type { PIEventType } from '@/types'

export interface EventTypeConfig {
  label: string
  icon: string
  /** Label chip: background and text. */
  colorClass: string
  /** The timeline marker's diamond. */
  dotClass: string
  /** The dashed line the event drops through the swimlanes. */
  lineClass: string
}

export const EVENT_TYPE_CONFIG: Record<PIEventType, EventTypeConfig> = {
  release:   { label: 'Release',    icon: '🏁', colorClass: 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300', dotClass: 'bg-green-500', lineClass: 'border-green-500' },
  milestone: { label: 'Milestone',  icon: '⚑',  colorClass: 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300', dotClass: 'bg-blue-500', lineClass: 'border-blue-500' },
  deadline:  { label: 'Deadline',   icon: '⏰', colorClass: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300', dotClass: 'bg-red-500', lineClass: 'border-red-500' },
  pilot:     { label: 'Pilot',      icon: '🚀', colorClass: 'bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-300', dotClass: 'bg-purple-500', lineClass: 'border-purple-500' },
  go_no_go:  { label: 'Go/No-Go',  icon: '⚖️', colorClass: 'bg-orange-100 text-orange-800 dark:bg-orange-900/40 dark:text-orange-300', dotClass: 'bg-orange-500', lineClass: 'border-orange-500' },
  other:     { label: 'Other',      icon: '📌', colorClass: 'bg-gray-100 text-gray-700 dark:bg-gray-700/60 dark:text-gray-300', dotClass: 'bg-gray-500', lineClass: 'border-gray-500' },
}

export const EVENT_TYPE_OPTIONS = Object.entries(EVENT_TYPE_CONFIG).map(([value, cfg]) => ({
  value: value as PIEventType,
  label: cfg.label,
}))
