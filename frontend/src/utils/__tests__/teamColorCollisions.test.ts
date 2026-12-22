import { colourCollisions, nameList, type ColouredTeam } from '../teamColorCollisions'

const team = (system_id: string, color: string, project_ids?: string[]): ColouredTeam => ({
  system_id, name: system_id.toUpperCase(), color, project_ids,
})

const teams = [
  team('a', 'teal', ['p-1', 'p-2']),
  team('b', 'teal', ['p-2']),
  team('c', 'teal', ['p-3']),
  team('d', 'rose', ['p-1']),
  team('e', 'teal'),
]

describe('colourCollisions', () => {
  it('finds the other teams with the colour on a shared project', () => {
    expect(colourCollisions(teams, 'a', 'teal', ['p-1', 'p-2']).map((t) => t.system_id)).toEqual(['b'])
  })

  it('never names the team itself', () => {
    expect(colourCollisions(teams, 'b', 'teal', ['p-2']).map((t) => t.system_id)).toEqual(['a'])
  })

  it('ignores a team with the colour on another project', () => {
    expect(colourCollisions(teams, 'a', 'teal', ['p-1'])).toEqual([])
  })

  it('ignores a team on the project with another colour', () => {
    expect(colourCollisions(teams, 'a', 'rose', ['p-2'])).toEqual([])
    expect(colourCollisions(teams, 'a', 'rose', ['p-1']).map((t) => t.system_id)).toEqual(['d'])
  })

  it('finds nothing for a team that serves no project', () => {
    expect(colourCollisions(teams, 'e', 'teal', [])).toEqual([])
  })

  it('finds nothing without a colour', () => {
    expect(colourCollisions(teams, 'a', null, ['p-1', 'p-2'])).toEqual([])
    expect(colourCollisions(teams, 'a', undefined, ['p-1', 'p-2'])).toEqual([])
  })

  it('reads a team without project_ids as serving none', () => {
    expect(colourCollisions(teams, 'x', 'teal', ['p-9'])).toEqual([])
  })

  it('names every colliding team, in list order', () => {
    expect(colourCollisions(teams, 'x', 'teal', ['p-2', 'p-3']).map((t) => t.system_id)).toEqual(['a', 'b', 'c'])
  })
})

describe('nameList', () => {
  it('joins names the way a sentence does', () => {
    expect(nameList([])).toBe('')
    expect(nameList(['Billing'])).toBe('Billing')
    expect(nameList(['Billing', 'Data'])).toBe('Billing and Data')
    expect(nameList(['Billing', 'Data', 'Search'])).toBe('Billing, Data and Search')
  })
})
