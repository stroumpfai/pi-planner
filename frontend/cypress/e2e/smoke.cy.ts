describe('Smoke test', () => {
  it('loads the home page', () => {
    cy.visit('/')
    cy.contains('h1', 'PI Planner').should('be.visible')
  })
})
