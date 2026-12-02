import { describe, it, expect } from 'vitest'
import type { NeedsParentRow } from '@/types'
import { needsParentCsv, needsParentIds, needsParentReason } from '../needsParent'

const row = (over: Partial<NeedsParentRow>): NeedsParentRow => ({
  row: 2, user_id: 201, item_type: 'story', title: 'Login', reason: 'no_parent', parent_id: null, ...over,
})

describe('needsParentReason', () => {
  it.each([
    [row({}), 'No parent feature'],
    [row({ item_type: 'feature' }), 'No Epic'],
    [row({ reason: 'parent_not_found', parent_id: 4711 }), 'Parent 4711 is not in the file or the project'],
    [row({ reason: 'parent_is_epic', parent_id: 900 }), 'Parent 900 is an Epic, not a feature'],
    [row({ item_type: 'feature', reason: 'parent_is_feature', parent_id: 101 }), 'Parent 101 is a feature, not an Epic'],
    [row({ reason: 'parent_is_story', parent_id: 202 }), 'Parent 202 is a story, not a feature'],
    [row({ item_type: 'feature', reason: 'parent_is_story', parent_id: 202 }), 'Parent 202 is a story, not an Epic'],
    [row({ reason: 'parent_removed', parent_id: 101 }), 'Its feature 101 is being removed'],
    [row({ reason: 'parent_not_imported', parent_id: 101 }), 'Its feature 101 is not imported either'],
    [row({ reason: 'no_id', user_id: null, parent_id: 101 }), 'No ID'],
  ])('says what to fix: %#', (r, text) => {
    expect(needsParentReason(r)).toBe(text)
  })
})

describe('needsParentCsv', () => {
  it('writes one line per row, with the link and the feature it still sits under', () => {
    const csv = needsParentCsv(
      [row({ title: 'Login, "SSO"', current_feature: 'Unassigned' }), row({ row: 5, user_id: null, item_type: 'bug' })],
      (id) => (id === null ? null : `https://tracker/${id}`),
    )
    expect(csv.split('\r\n')).toEqual([
      'Line,ID,Type,Title,Reason,Link,Now under',
      '2,201,Story,"Login, ""SSO""",No parent feature,https://tracker/201,Unassigned',
      '5,,Bug,Login,No parent feature,,',
      '',
    ])
  })
})

describe('needsParentIds', () => {
  it('lists each ID once, for a tracker query', () => {
    expect(needsParentIds([row({}), row({ user_id: 202 }), row({ user_id: 201 }), row({ user_id: null })]))
      .toBe('201, 202')
  })
})
