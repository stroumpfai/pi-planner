import { unscheduledGroupsMessage } from '../unscheduledGroups'

describe('unscheduledGroupsMessage', () => {
  it('says nothing when every group fit', () => {
    expect(unscheduledGroupsMessage([])).toBeNull()
    expect(unscheduledGroupsMessage(undefined)).toBeNull()
  })

  it('names one group and the sprint it had', () => {
    expect(unscheduledGroupsMessage([{ system_id: 'g', name: 'Late', sprint_number: 6 }])).toBe(
      '1 group was past the last sprint of its new PI and is now unscheduled: “Late” (was Sprint 6).',
    )
  })

  it('counts and names several', () => {
    const message = unscheduledGroupsMessage([
      { system_id: 'a', name: 'A', sprint_number: 6 },
      { system_id: 'b', name: 'B', sprint_number: 7 },
    ])
    expect(message).toBe(
      '2 groups were past the last sprint of their new PI and are now unscheduled: “A” (was Sprint 6), “B” (was Sprint 7).',
    )
  })
})
