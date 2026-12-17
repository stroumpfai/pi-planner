import { useEffect, useRef, useState } from 'react'
import * as Popover from '@radix-ui/react-popover'
import { DayPicker } from 'react-day-picker'
import { isoToLocalDate, localDateToIso, parseInputDate, toInputDate } from '@/utils/dates'

export interface DateRangeHighlight {
  /** ISO YYYY-MM-DD, inclusive. */
  readonly from: string
  /** ISO YYYY-MM-DD, inclusive. */
  readonly to: string
  /** Names the shaded days in the calendar's footer, e.g. the PI's name. */
  readonly label: string
}

interface Props {
  readonly id: string
  readonly value: string        // ISO YYYY-MM-DD or empty
  readonly onChange: (iso: string) => void  // emits ISO or empty string
  /** Styles the text field. Margin utilities move to the wrapper, so the calendar button stays centred on the field. */
  readonly className?: string
  /** A range the calendar shades and opens on, e.g. the PI's dates. */
  readonly highlight?: DateRangeHighlight
}

const MARGIN = /^-?m[trblxy]?-/

/** Margins belong on the wrapper; everything else styles the input. */
function splitClasses(className: string): { wrapper: string; input: string; fullWidth: boolean } {
  const tokens = className.split(/\s+/).filter(Boolean)
  return {
    wrapper: tokens.filter((t) => MARGIN.test(t)).join(' '),
    input: tokens.filter((t) => !MARGIN.test(t)).join(' '),
    fullWidth: tokens.includes('w-full'),
  }
}

/** The month the calendar opens on: the chosen date's, else today's if it is in range, else the range's start. */
function openingMonth(value: string, highlight: DateRangeHighlight | undefined): Date {
  if (value) return isoToLocalDate(value)
  const today = localDateToIso(new Date())
  if (highlight && (today < highlight.from || today > highlight.to)) return isoToLocalDate(highlight.from)
  return isoToLocalDate(today)
}

/**
 * Opening the calendar focuses the chosen day, else today, else the first day shown.
 * It goes through the popover's own open-focus hook rather than DayPicker's
 * autoFocus, so the focus moves only once the popover's focus scope is in place and
 * a surrounding dialog's focus trap leaves it there.
 *
 * That also relies on the popover and the dialogs sharing one copy of Radix's
 * focus-scope and dismissable-layer: a popover release that nests its own copy
 * (once popover 1.3 against dialog 1.1) is invisible to the dialog's trap and
 * closes the moment it opens. Hence the exact pin in package.json: move it only
 * together with @radix-ui/react-dialog, and check that
 * `npm ls @radix-ui/react-focus-scope` still shows a single copy.
 */
function focusDay(e: Event) {
  e.preventDefault()
  const content = e.currentTarget as HTMLElement | null
  const day = content?.querySelector<HTMLButtonElement>(
    '[data-selected="true"] button, [data-today="true"]:not([data-outside="true"]) button, [data-day] button',
  )
  day?.focus()
}

const DAY_BUTTON =
  'h-8 w-8 rounded-md text-sm text-gray-900 dark:text-gray-100 hover:bg-gray-100 dark:hover:bg-gray-700 ' +
  'focus:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500'
const NAV_BUTTON =
  'absolute top-0 h-7 w-7 inline-flex items-center justify-center rounded-sm text-gray-600 dark:text-gray-300 ' +
  'hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-40'

/**
 * A date field typed as dd.mm.yy / dd.mm.yyyy (see `parseInputDate`), with a calendar
 * button beside it. Typing emits on blur; a value it can't read stays in the field
 * with an error under it, emits nothing, and marks the input invalid so a native
 * form submit is blocked until it is fixed.
 */
export function DateInput({ id, value, onChange, className = '', highlight }: Props) {
  const [display, setDisplay] = useState(() => toInputDate(value))
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [month, setMonth] = useState(() => openingMonth(value, highlight))
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setDisplay(toInputDate(value))
    setError(null)
  }, [value])

  useEffect(() => {
    inputRef.current?.setCustomValidity(error ?? '')
  }, [error])

  function handleBlur() {
    const parsed = parseInputDate(display)
    if ('error' in parsed) {
      setError(parsed.error)
      return
    }
    setError(null)
    setDisplay(toInputDate(parsed.iso))
    if (parsed.iso !== value) onChange(parsed.iso)
  }

  function handleOpenChange(next: boolean) {
    if (next) {
      const typed = parseInputDate(display)
      setMonth(openingMonth('iso' in typed ? typed.iso : value, highlight))
    }
    setOpen(next)
  }

  function handleSelect(day: Date | undefined) {
    if (!day) return
    const iso = localDateToIso(day)
    setDisplay(toInputDate(iso))
    setError(null)
    setOpen(false)
    if (iso !== value) onChange(iso)
  }

  const classes = splitClasses(className)
  const errorId = `${id}-error`
  const selected = value && !error ? isoToLocalDate(value) : undefined

  return (
    <Popover.Root open={open} onOpenChange={handleOpenChange}>
      <div className={`${classes.wrapper} ${classes.fullWidth ? 'block' : 'inline-block'}`}>
        <Popover.Anchor asChild>
          <div className="relative">
            <input
              ref={inputRef}
              id={id}
              type="text"
              placeholder="dd.mm.yyyy"
              value={display}
              onChange={(e) => setDisplay(e.target.value)}
              onBlur={handleBlur}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? errorId : undefined}
              // min-w: "dd.mm.yyyy" plus the calendar button always fit, however
              // narrow the caller makes the field.
              className={`${classes.input} pr-9 min-w-38 ${error ? 'border-red-500!' : ''}`}
            />
            <Popover.Trigger asChild>
              <button
                type="button"
                aria-label="Open calendar"
                className={`absolute right-1 top-1/2 -translate-y-1/2 h-7 w-7 inline-flex items-center justify-center rounded ${
                  open
                    ? 'bg-blue-50 text-blue-600 dark:bg-blue-900/40 dark:text-blue-300'
                    : 'text-gray-500 hover:text-gray-700 hover:bg-gray-100 dark:text-gray-400 dark:hover:text-gray-200 dark:hover:bg-gray-700'
                }`}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="3" y="4" width="18" height="18" rx="2" />
                  <line x1="16" y1="2" x2="16" y2="6" />
                  <line x1="8" y1="2" x2="8" y2="6" />
                  <line x1="3" y1="10" x2="21" y2="10" />
                </svg>
              </button>
            </Popover.Trigger>
          </div>
        </Popover.Anchor>
        {error && (
          <p id={errorId} className="mt-1 text-xs text-red-600 dark:text-red-400">{error}</p>
        )}
      </div>

      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={4}
          onOpenAutoFocus={focusDay}
          className="z-60 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 shadow-lg p-3"
        >
          <DayPicker
            mode="single"
            selected={selected}
            onSelect={handleSelect}
            month={month}
            onMonthChange={setMonth}
            weekStartsOn={1}
            showOutsideDays
            fixedWeeks={false}
            navLayout="around"
            modifiers={highlight ? { highlighted: { from: isoToLocalDate(highlight.from), to: isoToLocalDate(highlight.to) } } : undefined}
            modifiersClassNames={{
              highlighted: '[&>button]:bg-blue-100 [&>button]:text-blue-900 dark:[&>button]:bg-blue-900/40 dark:[&>button]:text-blue-100',
            }}
            classNames={{
              root: 'text-sm',
              months: 'flex',
              month: 'relative',
              month_caption: 'flex h-7 items-center justify-center mb-1',
              caption_label: 'text-sm font-semibold text-gray-900 dark:text-gray-100',
              button_previous: `${NAV_BUTTON} left-0`,
              button_next: `${NAV_BUTTON} right-0`,
              chevron: 'h-4 w-4 fill-current',
              month_grid: 'border-collapse',
              weekday: 'w-8 pb-1 text-[11px] font-semibold text-gray-500 dark:text-gray-400',
              day: 'p-px text-center',
              day_button: DAY_BUTTON,
              today: '[&>button]:font-semibold [&>button]:ring-1 [&>button]:ring-inset [&>button]:ring-blue-600',
              outside: '[&>button]:text-gray-400! dark:[&>button]:text-gray-500!',
              selected: '[&>button]:bg-blue-600! [&>button]:text-white!',
            }}
          />
          <div className="mt-2 flex items-center justify-between border-t border-gray-100 dark:border-gray-700 pt-2">
            {highlight ? (
              <span className="flex items-center gap-1.5 text-[11px] text-gray-600 dark:text-gray-400">
                <span aria-hidden="true" className="h-3 w-3 rounded-xs bg-blue-100 dark:bg-blue-900/40" />
                {highlight.label}
              </span>
            ) : <span />}
            <button
              type="button"
              onClick={() => setMonth(new Date())}
              className="px-1 text-xs text-blue-600 hover:text-blue-800 dark:text-blue-400"
            >
              Today
            </button>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
