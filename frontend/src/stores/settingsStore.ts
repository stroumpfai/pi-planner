import { create } from 'zustand'

const SHOW_IDS_KEY = 'pi-planner:show-ids'
const SHOW_EFFORT_UNIT_KEY = 'pi-planner:show-effort-unit'
const FEATURE_COL_WIDTH_KEY = 'pi-planner:feature-col-width'
const SHOW_FEATURE_NAME_IN_CARD_KEY = 'pi-planner:show-feature-name-in-card'
const COLOR_SCHEME_KEY = 'pi-planner:color-scheme'
const SHOW_PI_EVENTS_KEY = 'pi-planner:show-pi-events'
const SHOW_EVENT_LINES_KEY = 'pi-planner:show-event-lines'
const FOCUS_MODE_KEY = 'pi-planner:focus-mode'
const KEEP_ACTION_RAIL_KEY = 'pi-planner:keep-action-rail'
const SHOW_PROGRESS_ICON_KEY = 'pi-planner:show-progress-icon'
const HIDE_PLACED_STORIES_KEY = 'pi-planner:hide-placed-stories'
const BACKLOG_COL_WIDTH_KEY = 'pi-planner:backlog-col-width'

/** The range a resizable column's width stays in, and the width it starts at. */
export interface ColumnWidthLimits {
  readonly default: number
  readonly min: number
  readonly max: number
}

export const FEATURE_COLUMN_WIDTH: ColumnWidthLimits = { default: 192, min: 120, max: 480 }
/** The PI view's backlog column: half as wide again as it once was, and never narrower. */
export const BACKLOG_COLUMN_WIDTH: ColumnWidthLimits = { default: 288, min: 192, max: 576 }

/** A stored column width, or the default when none is stored or it is out of range. */
function readWidth(key: string, limits: ColumnWidthLimits): number {
  const stored = Number(localStorage.getItem(key))
  return stored >= limits.min && stored <= limits.max ? stored : limits.default
}

export type ColorScheme = 'light' | 'dark' | 'system'

interface SettingsState {
  showIds: boolean
  setShowIds: (v: boolean) => void
  showEffortUnit: boolean
  setShowEffortUnit: (v: boolean) => void
  featureColumnWidth: number
  setFeatureColumnWidth: (v: number) => void
  /** The PI view's backlog column width, in px. */
  backlogColumnWidth: number
  setBacklogColumnWidth: (v: number) => void
  showFeatureNameInCard: boolean
  setShowFeatureNameInCard: (v: boolean) => void
  colorScheme: ColorScheme
  setColorScheme: (v: ColorScheme) => void
  showPIEvents: boolean
  setShowPIEvents: (v: boolean) => void
  /** Draw a dashed line from each PI event down through the swimlanes. */
  showEventLines: boolean
  setShowEventLines: (v: boolean) => void
  focusMode: boolean
  toggleFocusMode: () => void
  /** Keep the board's slim action rail visible; off, the tray only rises at the bottom edge mid-drag. */
  keepActionRail: boolean
  setKeepActionRail: (v: boolean) => void
  /** Show the done / in progress / not started icon on sprint cards. */
  showProgressIcon: boolean
  setShowProgressIcon: (v: boolean) => void
  /** List only a feature's unplaced stories under its PBI toggle: a placed one leaves the list, and comes back when unplanned. */
  hidePlacedStories: boolean
  setHidePlacedStories: (v: boolean) => void
}

function readColorScheme(): ColorScheme {
  const stored = localStorage.getItem(COLOR_SCHEME_KEY)
  if (stored === 'light' || stored === 'dark' || stored === 'system') return stored
  return 'system'
}

/** A stored on/off setting: only the opposite of its default, spelled out, overrides it. */
function readBool(key: string, fallback: boolean): boolean {
  const stored = localStorage.getItem(key)
  return fallback ? stored !== 'false' : stored === 'true'
}

export const useSettingsStore = create<SettingsState>((set) => {
  /** Store a setting and publish it: every setter is this, for its own key and field. */
  const save = <K extends keyof SettingsState>(key: string, field: K, value: SettingsState[K]) => {
    localStorage.setItem(key, String(value))
    set({ [field]: value } as Pick<SettingsState, K>)
  }
  return {
    keepActionRail: readBool(KEEP_ACTION_RAIL_KEY, false),
    setKeepActionRail: (v) => save(KEEP_ACTION_RAIL_KEY, 'keepActionRail', v),
    showProgressIcon: readBool(SHOW_PROGRESS_ICON_KEY, true),
    setShowProgressIcon: (v) => save(SHOW_PROGRESS_ICON_KEY, 'showProgressIcon', v),
    hidePlacedStories: readBool(HIDE_PLACED_STORIES_KEY, true),
    setHidePlacedStories: (v) => save(HIDE_PLACED_STORIES_KEY, 'hidePlacedStories', v),
    showIds: readBool(SHOW_IDS_KEY, true),
    setShowIds: (v) => save(SHOW_IDS_KEY, 'showIds', v),
    showEffortUnit: readBool(SHOW_EFFORT_UNIT_KEY, true),
    setShowEffortUnit: (v) => save(SHOW_EFFORT_UNIT_KEY, 'showEffortUnit', v),
    featureColumnWidth: readWidth(FEATURE_COL_WIDTH_KEY, FEATURE_COLUMN_WIDTH),
    setFeatureColumnWidth: (v) => save(FEATURE_COL_WIDTH_KEY, 'featureColumnWidth', v),
    backlogColumnWidth: readWidth(BACKLOG_COL_WIDTH_KEY, BACKLOG_COLUMN_WIDTH),
    setBacklogColumnWidth: (v) => save(BACKLOG_COL_WIDTH_KEY, 'backlogColumnWidth', v),
    showFeatureNameInCard: readBool(SHOW_FEATURE_NAME_IN_CARD_KEY, false),
    setShowFeatureNameInCard: (v) => save(SHOW_FEATURE_NAME_IN_CARD_KEY, 'showFeatureNameInCard', v),
    colorScheme: readColorScheme(),
    setColorScheme: (v) => save(COLOR_SCHEME_KEY, 'colorScheme', v),
    showPIEvents: readBool(SHOW_PI_EVENTS_KEY, true),
    setShowPIEvents: (v) => save(SHOW_PI_EVENTS_KEY, 'showPIEvents', v),
    showEventLines: readBool(SHOW_EVENT_LINES_KEY, true),
    setShowEventLines: (v) => save(SHOW_EVENT_LINES_KEY, 'showEventLines', v),
    focusMode: readBool(FOCUS_MODE_KEY, false),
    toggleFocusMode: () =>
      set((s) => {
        const next = !s.focusMode
        localStorage.setItem(FOCUS_MODE_KEY, String(next))
        return { focusMode: next }
      }),
  }
})
