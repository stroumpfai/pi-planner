import { selectBoardFilter, useBoardFilterStore } from '../boardFilterStore'
import { EMPTY_FILTER, NO_STATE, NO_TEAM } from '@/utils/boardFilter'

const STORAGE_KEY = 'pi-planner:board-filters'

const stored = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
const filterOf = (piId: string) => selectBoardFilter(piId)(useBoardFilterStore.getState())

describe('boardFilterStore', () => {
  beforeEach(() => {
    localStorage.clear()
    useBoardFilterStore.setState({ filters: {} })
  })

  it('gives a PI with no selection the one empty filter, the same object each time', () => {
    expect(filterOf('pi-1')).toBe(EMPTY_FILTER)
    expect(filterOf('pi-2')).toBe(filterOf('pi-1'))
  })

  it('keeps a PI’s filter object stable until that PI changes', () => {
    const { toggle } = useBoardFilterStore.getState()
    toggle('pi-1', 'teams', 'a')
    const before = filterOf('pi-1')
    toggle('pi-2', 'teams', 'b')
    expect(filterOf('pi-1')).toBe(before)
  })

  it('toggles a value in and out of a group, persisting each time', () => {
    const { toggle } = useBoardFilterStore.getState()
    toggle('pi-1', 'teams', 'a')
    toggle('pi-1', 'teams', NO_TEAM)
    toggle('pi-1', 'states', 'done')
    expect(filterOf('pi-1')).toEqual({ ...EMPTY_FILTER, teams: ['a', NO_TEAM], states: ['done'] })
    expect(stored()).toEqual({ 'pi-1': { ...EMPTY_FILTER, teams: ['a', NO_TEAM], states: ['done'] } })

    toggle('pi-1', 'teams', 'a')
    expect(filterOf('pi-1').teams).toEqual([NO_TEAM])
    expect(stored()['pi-1'].teams).toEqual([NO_TEAM])
  })

  it('toggles every multi-select group', () => {
    const { toggle } = useBoardFilterStore.getState()
    toggle('pi-1', 'states', NO_STATE)
    toggle('pi-1', 'types', 'bug')
    toggle('pi-1', 'placement', 'to_place')
    expect(filterOf('pi-1')).toEqual({ ...EMPTY_FILTER, states: [NO_STATE], types: ['bug'], placement: ['to_place'] })
  })

  it('sets Committed to yes, no and either', () => {
    const { setCommitted } = useBoardFilterStore.getState()
    setCommitted('pi-1', true)
    expect(filterOf('pi-1').committed).toBe(true)
    setCommitted('pi-1', false)
    expect(filterOf('pi-1').committed).toBe(false)
    expect(stored()['pi-1'].committed).toBe(false)
    setCommitted('pi-1', null)
    expect(filterOf('pi-1')).toBe(EMPTY_FILTER)
  })

  it('toggles At risk', () => {
    const { toggleAtRisk } = useBoardFilterStore.getState()
    toggleAtRisk('pi-1')
    expect(filterOf('pi-1').atRisk).toBe(true)
    toggleAtRisk('pi-1')
    expect(filterOf('pi-1').atRisk).toBe(false)
  })

  it('toggles Carried over, persisting it', () => {
    const { toggleCarriedOver } = useBoardFilterStore.getState()
    toggleCarriedOver('pi-1')
    expect(filterOf('pi-1')).toEqual({ ...EMPTY_FILTER, carriedOver: true })
    expect(stored()['pi-1'].carriedOver).toBe(true)
    toggleCarriedOver('pi-1')
    expect(filterOf('pi-1')).toBe(EMPTY_FILTER)
    expect(stored()).toEqual({})
  })

  it('keeps each PI’s filter apart', () => {
    const { toggle } = useBoardFilterStore.getState()
    toggle('pi-1', 'teams', 'a')
    toggle('pi-2', 'types', 'bug')
    expect(filterOf('pi-1')).toEqual({ ...EMPTY_FILTER, teams: ['a'] })
    expect(filterOf('pi-2')).toEqual({ ...EMPTY_FILTER, types: ['bug'] })
  })

  it('clears one group and leaves the others', () => {
    const { toggle, setCommitted, toggleAtRisk, toggleCarriedOver, clearGroup } = useBoardFilterStore.getState()
    toggle('pi-1', 'teams', 'a')
    toggle('pi-1', 'teams', 'b')
    setCommitted('pi-1', true)
    toggleAtRisk('pi-1')
    toggleCarriedOver('pi-1')

    clearGroup('pi-1', 'teams')
    expect(filterOf('pi-1')).toEqual({ ...EMPTY_FILTER, committed: true, atRisk: true, carriedOver: true })
    clearGroup('pi-1', 'committed')
    expect(filterOf('pi-1')).toEqual({ ...EMPTY_FILTER, atRisk: true, carriedOver: true })
    clearGroup('pi-1', 'atRisk')
    expect(filterOf('pi-1')).toEqual({ ...EMPTY_FILTER, carriedOver: true })
    clearGroup('pi-1', 'carriedOver')
    expect(filterOf('pi-1')).toBe(EMPTY_FILTER)
  })

  it('clears all of one PI, and drops its entry from storage', () => {
    const { toggle, toggleCarriedOver, clear } = useBoardFilterStore.getState()
    toggle('pi-1', 'teams', 'a')
    toggleCarriedOver('pi-1')
    toggle('pi-2', 'teams', 'b')
    clear('pi-1')
    expect(filterOf('pi-1')).toBe(EMPTY_FILTER)
    expect(filterOf('pi-2').teams).toEqual(['b'])
    expect(stored()).toEqual({ 'pi-2': { ...EMPTY_FILTER, teams: ['b'] } })
  })

  it('drops the entry when the last value is unticked', () => {
    const { toggle } = useBoardFilterStore.getState()
    toggle('pi-1', 'types', 'bug')
    toggle('pi-1', 'types', 'bug')
    expect(useBoardFilterStore.getState().filters).toEqual({})
    expect(stored()).toEqual({})
  })

  it('comes back from localStorage when the store module loads', async () => {
    const { toggle, setCommitted, toggleAtRisk, toggleCarriedOver } = useBoardFilterStore.getState()
    toggle('pi-1', 'teams', 'a')
    toggle('pi-1', 'states', 'in_progress')
    toggle('pi-1', 'placement', 'placed')
    setCommitted('pi-1', false)
    toggleAtRisk('pi-1')
    toggleCarriedOver('pi-1')
    const saved = filterOf('pi-1')
    expect(saved.carriedOver).toBe(true)

    vi.resetModules()
    const fresh = await import('../boardFilterStore')
    expect(fresh.selectBoardFilter('pi-1')(fresh.useBoardFilterStore.getState())).toEqual(saved)
    expect(fresh.selectBoardFilter('pi-2')(fresh.useBoardFilterStore.getState())).toEqual(EMPTY_FILTER)
  })

  it('reads a damaged or outdated store without failing', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      // No carriedOver key: a filter stored before the group existed.
      'pi-1': { teams: ['a', 'a', 7], states: ['done', 'archived'], types: 'bug', committed: 'yes', atRisk: 1 },
      'pi-2': 'nonsense',
      'pi-3': { types: ['pbi'] },
    }))
    vi.resetModules()
    const fresh = await import('../boardFilterStore')
    expect(fresh.useBoardFilterStore.getState().filters).toEqual({
      'pi-1': { ...EMPTY_FILTER, teams: ['a'], states: ['done'] },
    })

    localStorage.setItem(STORAGE_KEY, '{not json')
    vi.resetModules()
    const broken = await import('../boardFilterStore')
    expect(broken.useBoardFilterStore.getState().filters).toEqual({})
  })
})
