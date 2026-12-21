import { useSettingsStore } from '../settingsStore'

const SHOW_PI_EVENTS_KEY = 'pi-planner:show-pi-events'

describe('settingsStore — showPIEvents', () => {
  beforeEach(() => {
    localStorage.clear()
    useSettingsStore.setState({ showPIEvents: true })
  })

  it('defaults to true when localStorage has no value', () => {
    expect(useSettingsStore.getState().showPIEvents).toBe(true)
  })

  it('setShowPIEvents(false) updates state and persists to localStorage', () => {
    useSettingsStore.getState().setShowPIEvents(false)
    expect(useSettingsStore.getState().showPIEvents).toBe(false)
    expect(localStorage.getItem(SHOW_PI_EVENTS_KEY)).toBe('false')
  })

  it('setShowPIEvents(true) updates state and persists to localStorage', () => {
    useSettingsStore.getState().setShowPIEvents(false)
    useSettingsStore.getState().setShowPIEvents(true)
    expect(useSettingsStore.getState().showPIEvents).toBe(true)
    expect(localStorage.getItem(SHOW_PI_EVENTS_KEY)).toBe('true')
  })

  it('reads false from localStorage on module hydration', async () => {
    localStorage.setItem(SHOW_PI_EVENTS_KEY, 'false')
    vi.resetModules()
    const { useSettingsStore: fresh } = await import('../settingsStore')
    expect(fresh.getState().showPIEvents).toBe(false)
  })
})

describe('settingsStore — showEventLines', () => {
  const KEY = 'pi-planner:show-event-lines'

  beforeEach(() => {
    localStorage.clear()
    useSettingsStore.setState({ showEventLines: true })
  })

  it('is on unless the user turned it off', async () => {
    vi.resetModules()
    const { useSettingsStore: fresh } = await import('../settingsStore')
    expect(fresh.getState().showEventLines).toBe(true)
  })

  it('persists the choice', async () => {
    useSettingsStore.getState().setShowEventLines(false)
    expect(useSettingsStore.getState().showEventLines).toBe(false)
    expect(localStorage.getItem(KEY)).toBe('false')

    vi.resetModules()
    const { useSettingsStore: fresh } = await import('../settingsStore')
    expect(fresh.getState().showEventLines).toBe(false)
  })
})

describe('settingsStore — column widths', () => {
  const BACKLOG_KEY = 'pi-planner:backlog-col-width'
  const FEATURE_KEY = 'pi-planner:feature-col-width'

  beforeEach(() => localStorage.clear())

  async function freshStore() {
    vi.resetModules()
    return (await import('../settingsStore')).useSettingsStore.getState()
  }

  it('starts the backlog column at 288 px and the feature column at 192 px', async () => {
    const s = await freshStore()
    expect(s.backlogColumnWidth).toBe(288)
    expect(s.featureColumnWidth).toBe(192)
  })

  it('keeps a resized backlog width across reloads', async () => {
    ;(await freshStore()).setBacklogColumnWidth(400)
    expect(localStorage.getItem(BACKLOG_KEY)).toBe('400')
    expect((await freshStore()).backlogColumnWidth).toBe(400)
  })

  it.each(['100', '900', 'wide'])('ignores a stored width of %s and uses the default', async (stored) => {
    localStorage.setItem(BACKLOG_KEY, stored)
    localStorage.setItem(FEATURE_KEY, stored)
    const s = await freshStore()
    expect(s.backlogColumnWidth).toBe(288)
    expect(s.featureColumnWidth).toBe(192)
  })
})
