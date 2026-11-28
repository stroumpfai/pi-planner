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
const DEFAULT_COL_WIDTH = 192

export type ColorScheme = 'light' | 'dark' | 'system'

interface SettingsState {
  showIds: boolean
  setShowIds: (v: boolean) => void
  showEffortUnit: boolean
  setShowEffortUnit: (v: boolean) => void
  featureColumnWidth: number
  setFeatureColumnWidth: (v: number) => void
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
}

function readColorScheme(): ColorScheme {
  const stored = localStorage.getItem(COLOR_SCHEME_KEY)
  if (stored === 'light' || stored === 'dark' || stored === 'system') return stored
  return 'system'
}

export const useSettingsStore = create<SettingsState>((set) => ({
  keepActionRail: localStorage.getItem(KEEP_ACTION_RAIL_KEY) === 'true',
  setKeepActionRail: (keepActionRail) => {
    localStorage.setItem(KEEP_ACTION_RAIL_KEY, String(keepActionRail))
    set({ keepActionRail })
  },
  showProgressIcon: localStorage.getItem(SHOW_PROGRESS_ICON_KEY) !== 'false',
  setShowProgressIcon: (showProgressIcon) => {
    localStorage.setItem(SHOW_PROGRESS_ICON_KEY, String(showProgressIcon))
    set({ showProgressIcon })
  },
  showIds: localStorage.getItem(SHOW_IDS_KEY) !== 'false',
  setShowIds: (showIds) => {
    localStorage.setItem(SHOW_IDS_KEY, String(showIds))
    set({ showIds })
  },
  showEffortUnit: localStorage.getItem(SHOW_EFFORT_UNIT_KEY) !== 'false',
  setShowEffortUnit: (showEffortUnit) => {
    localStorage.setItem(SHOW_EFFORT_UNIT_KEY, String(showEffortUnit))
    set({ showEffortUnit })
  },
  featureColumnWidth: Number(localStorage.getItem(FEATURE_COL_WIDTH_KEY)) || DEFAULT_COL_WIDTH,
  setFeatureColumnWidth: (featureColumnWidth) => {
    localStorage.setItem(FEATURE_COL_WIDTH_KEY, String(featureColumnWidth))
    set({ featureColumnWidth })
  },
  showFeatureNameInCard: localStorage.getItem(SHOW_FEATURE_NAME_IN_CARD_KEY) === 'true',
  setShowFeatureNameInCard: (showFeatureNameInCard) => {
    localStorage.setItem(SHOW_FEATURE_NAME_IN_CARD_KEY, String(showFeatureNameInCard))
    set({ showFeatureNameInCard })
  },
  colorScheme: readColorScheme(),
  setColorScheme: (colorScheme) => {
    localStorage.setItem(COLOR_SCHEME_KEY, colorScheme)
    set({ colorScheme })
  },
  showPIEvents: localStorage.getItem(SHOW_PI_EVENTS_KEY) !== 'false',
  setShowPIEvents: (showPIEvents) => {
    localStorage.setItem(SHOW_PI_EVENTS_KEY, String(showPIEvents))
    set({ showPIEvents })
  },
  showEventLines: localStorage.getItem(SHOW_EVENT_LINES_KEY) !== 'false',
  setShowEventLines: (showEventLines) => {
    localStorage.setItem(SHOW_EVENT_LINES_KEY, String(showEventLines))
    set({ showEventLines })
  },
  focusMode: localStorage.getItem(FOCUS_MODE_KEY) === 'true',
  toggleFocusMode: () =>
    set((s) => {
      const next = !s.focusMode
      localStorage.setItem(FOCUS_MODE_KEY, String(next))
      return { focusMode: next }
    }),
}))
