import { TEAM_COLORS, teamColor } from '../teamColors'
import openapi from '../../../openapi.json'

describe('team colours', () => {
  it('cover exactly the palette the API defines, in its order', () => {
    const schema = openapi.components.schemas.TeamResponse.properties.color as { enum?: string[]; $ref?: string }
    const palette = schema.enum ?? []
    expect(palette.length).toBe(8)
    expect([...TEAM_COLORS]).toEqual(palette)
  })

  it('gives every colour its own pill, card and swatch classes', () => {
    for (const key of TEAM_COLORS) {
      const classes = teamColor(key)
      expect(classes.pill).toContain(`bg-${key}-100`)
      expect(classes.card).toContain(`border-l-${key}-`)
      expect(classes.solid).toMatch(new RegExp(`^bg-${key}-\\d+ dark:bg-${key}-\\d+$`))
    }
  })

  it('falls back to indigo for an unknown key', () => {
    expect(teamColor('mauve')).toBe(teamColor('indigo'))
    expect(teamColor(null)).toBe(teamColor('indigo'))
  })
})
