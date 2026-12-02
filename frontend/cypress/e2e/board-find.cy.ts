// Finding a feature on the PI board (UX backlog #8): the magnifying glass in the
// Swimlane / Features header, as in the backlog column. What jsdom can't show: the
// board really scrolls to the match, and a collapsed lane really opens for it.
describe('Find a feature on the board', () => {
  beforeEach(() => {
    cy.viewport(1400, 700)
    cy.resetDb()
    cy.login()
    cy.request('POST', '/api/v1/projects/', { name: 'Find Test' }).then((res) => {
      const projectId = res.body.system_id as string
      cy.request('POST', `/api/v1/projects/${projectId}/pis`, { name: 'PI 1', state: 'draft' }).then((piRes) => {
        const piId = piRes.body.system_id as string
        const lane = (name: string, features: Array<[number, string]>) =>
          cy.request('POST', `/api/v1/pis/${piId}/swimlines`, { name }).then((laneRes) => {
            for (const [id, title] of features) {
              cy.request('POST', `/api/v1/projects/${projectId}/features`, { title, id }).then((f) =>
                cy.request('PATCH', `/api/v1/features/${f.body.system_id}`, { swimlane_id: laneRes.body.system_id }),
              )
            }
          })
        // Enough features in the first lane that the last lane starts below the fold.
        lane('Lane A', Array.from({ length: 8 }, (_, i): [number, string] => [101 + i, `Filler ${i + 1}`]))
        lane('Lane B', [[202, 'Token refresh']])
      })
    })
    cy.openProject('Find Test')
    cy.openPI('PI 1')
  })

  it('opens the collapsed lane holding the match and scrolls to it', () => {
    cy.contains('Lane B').parent().find('button[aria-label="Collapse swimlane"]').click()
    cy.contains('Token refresh').should('not.exist')

    cy.get('input[aria-label^="Find a feature"]').should('not.exist')
    cy.contains('Swimlane / Features').parent().find('button[aria-label="Search the board"]').click()
    cy.get('input[aria-label^="Find a feature"]').should('have.focus').type('202')
    cy.contains('[role="status"]', '1 of 1').should('be.visible')
    cy.contains('Token refresh').should('be.visible')
    cy.get('[data-find-current]').should('contain.text', 'Token refresh')
    // Everything else steps back.
    cy.contains('Filler 1').closest('.min-h-16').should('have.class', 'opacity-30')
  })

  it('steps through the matches with Enter, and Escape closes and clears the find', () => {
    cy.get('button[aria-label="Search the board"]').click()
    cy.get('input[aria-label^="Find a feature"]').type('filler')
    cy.contains('[role="status"]', '1 of 8').should('be.visible')
    cy.get('input[aria-label^="Find a feature"]').type('{enter}{enter}')
    cy.contains('[role="status"]', '3 of 8').should('be.visible')
    // The third card down the lane — the lane's order, not the numbering.
    cy.get('.min-h-16').filter(':contains("Filler")').should('have.length', 8)
      .eq(2).should('have.attr', 'data-find-current')

    cy.get('input[aria-label^="Find a feature"]').type('{esc}')
    cy.get('input[aria-label^="Find a feature"]').should('not.exist')
    cy.get('[data-find-current]').should('not.exist')
    cy.get('.opacity-30').should('not.exist')

    // Reopened, it starts empty; the glass closes it again.
    cy.get('button[aria-label="Search the board"]').click()
    cy.get('input[aria-label^="Find a feature"]').should('have.value', '').type('filler')
    cy.contains('[role="status"]', '1 of 8').should('be.visible')
    cy.get('button[aria-label="Close board search"]').click()
    cy.get('input[aria-label^="Find a feature"]').should('not.exist')
    cy.get('.opacity-30').should('not.exist')
  })
})
