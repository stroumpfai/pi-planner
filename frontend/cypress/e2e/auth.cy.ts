describe('Auth flow', () => {
  beforeEach(() => {
    cy.resetDb()
  })

  it('valid credentials → lands on project list', () => {
    cy.login()
    cy.contains('a', 'PI Planner').should('be.visible') // the header, not the login page
    cy.contains('button', /new project|create project/i).should('be.visible')
  })

  it('wrong password → error message shown, stays on login page', () => {
    cy.visit('/')
    cy.get('input[name="username"]').type('testuser')
    cy.get('input[name="password"]').type('wrongpassword')
    cy.get('button[type="submit"]').click()
    cy.contains('Invalid username or password.').should('be.visible')
    cy.get('button[type="submit"]').should('contain', 'Sign in')
  })

  // There is no /login URL: with no session, App renders LoginPage in place of
  // whatever page the URL names, so signing in lands on that page (routing.cy.ts).
  it('no session → the app renders the login form instead of the project list', () => {
    cy.visit('/')
    cy.get('input[name="username"]').should('be.visible')
    cy.contains('button', /new project|create project/i).should('not.exist')
  })

  it('logout → session cleared and the login form comes back', () => {
    cy.login()
    cy.contains('a', 'PI Planner').should('be.visible') // the header, not the login page
    cy.contains('button', 'Sign out').click()
    cy.get('input[name="username"]').should('be.visible')
    cy.contains('button', /new project|create project/i).should('not.exist')
  })
})
