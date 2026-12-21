/**
 * Adding a sprint to a PI and removing its last one (plan-sprint-cadence.md, step 5):
 * add, place a group in the new sprint, remove it behind its preview, and find
 * the group unscheduled rather than gone.
 */
describe('Adding and removing sprints', () => {
  let laneId: string
  let featureId: string
  let storyId: string

  beforeEach(() => {
    cy.resetDb()
    cy.login()
    cy.request('POST', '/api/v1/projects/', { name: 'Cadence' }).then((p) => {
      const pid = p.body.system_id
      cy.request('POST', `/api/v1/projects/${pid}/pis`, { name: 'Q1-2027' }).then((pi) => {
        cy.request('POST', `/api/v1/pis/${pi.body.system_id}/swimlines`, { name: 'Team A' }).then((lane) => {
          laneId = lane.body.system_id
          cy.request('POST', `/api/v1/projects/${pid}/features`, { title: 'Billing' }).then((f) => {
            featureId = f.body.system_id
            cy.request('PATCH', `/api/v1/features/${featureId}`, { swimlane_id: laneId })
            cy.request('POST', `/api/v1/projects/${pid}/pbis`, { title: 'Invoice', parent_feature_system_id: featureId })
              .then((s) => { storyId = s.body.system_id })
          })
        })
      })
    })
  })

  function openEditPI() {
    cy.contains('li', 'Q1-2027').contains('button', /^Edit$/).click()
    cy.get('[role="dialog"]').contains('h2', 'Edit PI').should('be.visible')
  }

  function closeEditPI() {
    cy.get('[role="dialog"]').contains('button', /^Cancel$/).click()
    cy.get('[role="dialog"]').should('not.exist')
  }

  it('adds a sprint, then removes it with its group named first and left unscheduled', () => {
    cy.openProject('Cadence')
    cy.enterEditMode()

    openEditPI()
    cy.contains('button', '+ Add sprint').click()
    cy.get('[aria-label="Sprint 6 iteration path"]').should('exist')
    closeEditPI()

    // A group in the new sprint, over the API: the journey is the sprint, not grouping.
    cy.then(() => cy.request('POST', `/api/v1/swimlines/${laneId}/groups`, {
      name: 'Late work', feature_system_id: featureId, sprint_index: 5, pbi_ids: [storyId],
    }))
    cy.openPI('Q1-2027')
    cy.contains('Sprint 6').should('be.visible')
    cy.then(() => cy.get(`[data-testid="sprintcell:${laneId}:${featureId}:5"]`).should('contain', 'Late work'))

    cy.go('back')
    openEditPI()
    cy.contains('button', 'Remove last sprint…').click()
    cy.contains('h2', 'Remove Sprint 6?').should('be.visible')
    cy.get('[aria-label="Groups to unschedule"]').should('contain', 'Late work').and('contain', 'Billing')
    cy.contains('button', /^Remove sprint$/).click()
    cy.contains('Sprint 6 removed. 1 group is now unscheduled: “Late work”.').should('be.visible')
    closeEditPI()

    // On the board, under its feature, waiting to be dragged onto a sprint again.
    cy.openPI('Q1-2027')
    cy.contains('Sprint 5').should('be.visible')
    cy.contains('Sprint 6').should('not.exist')
    cy.get('[aria-label="Not in a sprint"]').should('contain', 'Late work')
    cy.then(() => cy.request(`/api/v1/swimlines/${laneId}/groups`).its('body').should((groups: { name: string; sprint_index: number | null }[]) => {
      expect(groups.find((g) => g.name === 'Late work')?.sprint_index).to.eq(null)
    }))
  })
})
