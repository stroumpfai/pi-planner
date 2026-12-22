import { describe, expect, it } from 'vitest'
import { defaultTeamIdOf, describeOwnership, effectiveTeamId, ownerMark, parseAreaPaths } from '@/utils/ownership'
import { NO_TEAM_STRIP, teamColor } from '@/utils/teamColors'

describe('ownership', () => {
  it('reads the owner from the item, then its feature, then the default team', () => {
    expect(effectiveTeamId({ team_id: 'a' }, { team_id: 'b' }, 'c')).toBe('a')
    expect(effectiveTeamId({ team_id: null }, { team_id: 'b' }, 'c')).toBe('b')
    expect(effectiveTeamId({}, { team_id: null }, 'c')).toBe('c')
    expect(effectiveTeamId({}, null, null)).toBeNull()
  })

  it('finds the default team among a project’s teams', () => {
    expect(defaultTeamIdOf([{ team_id: 'a' }, { team_id: 'b', is_default: true }])).toBe('b')
    expect(defaultTeamIdOf([{ team_id: 'a' }])).toBeNull()
    expect(defaultTeamIdOf(undefined)).toBeNull()
  })

  it('marks a card with its team: the strip, the dot and the name in words', () => {
    expect(ownerMark({ name: 'Borealis', color: 'teal' })).toEqual({
      strip: teamColor('teal').strip,
      dot: teamColor('teal').solid,
      label: 'Team: Borealis',
    })
  })

  it('marks a card no team owns with the dashed strip, never a palette colour', () => {
    for (const none of [null, undefined]) {
      const mark = ownerMark(none)
      expect(mark.strip).toBe(NO_TEAM_STRIP)
      expect(mark.label).toBe('No team')
      expect(mark.strip + mark.dot).not.toMatch(/team-/)
    }
  })

  it('takes area paths one per line, trimmed, without blanks or repeats', () => {
    expect(parseAreaPaths('  Shop\\Checkout \n\nshop\\checkout\nShop\\Search')).toEqual([
      'Shop\\Checkout',
      'Shop\\Search',
    ])
    expect(parseAreaPaths('')).toEqual([])
  })

  it('says what moves in sentences, and that the default team changes', () => {
    expect(
      describeOwnership(
        {
          moves: [
            { from_team_id: 'a', from_team_name: 'Alpha', to_team_id: 'b', to_team_name: 'Beta', features: 2, stories: 5 },
            { from_team_id: null, from_team_name: null, to_team_id: 'b', to_team_name: 'Beta', features: 0, stories: 1 },
            { from_team_id: 'a', from_team_name: 'Alpha', to_team_id: null, to_team_name: null, features: 1, stories: 0 },
          ],
          default_team_before: 'Alpha',
          default_team_after: 'Beta',
          unowned_stories: 4,
        },
      ),
    ).toEqual([
      '2 features and 5 stories move from Alpha to Beta.',
      '1 story moves from no team to Beta.',
      '1 feature moves from Alpha to no team of their own.',
      'Default team: Alpha → Beta. 4 stories with no team of their own follow it.',
    ])
  })

  it('says nothing when nothing moves', () => {
    expect(describeOwnership({ moves: [], default_team_before: 'Alpha', default_team_after: 'Alpha', unowned_stories: 9 })).toEqual([])
    expect(
      describeOwnership({ moves: [], default_team_before: null, default_team_after: 'Beta', unowned_stories: 0 }),
    ).toEqual(['Default team: none → Beta.'])
  })
})
