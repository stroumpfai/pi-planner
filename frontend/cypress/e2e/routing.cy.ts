// Every page has its own URL: a bookmark or a reload opens the same page, and the
// browser's Back and Forward walk the pages in the order they were opened.

describe('URL routing', () => {
  let projectId = ''
  let piId = ''
  let teamId = ''

  beforeEach(() => {
    cy.resetDb()
    cy.login()
    cy.request('POST', '/api/v1/projects/', { name: 'Routing Test' }).then((project) => {
      projectId = project.body.system_id
      cy.request('POST', `/api/v1/projects/${projectId}/pis`, { name: 'Routing PI' }).then((pi) => {
        piId = pi.body.system_id
      })
    })
    cy.request('POST', '/api/v1/teams', { name: 'Routing Team' }).then((team) => {
      teamId = team.body.system_id
    })
  })

  const onBoard = () => cy.get('[data-testid="backlog-panel"]').should('be.visible')
  // The board's left column is also a backlog (backlog-panel); the Backlog page is
  // the one with its own heading and no board beside it.
  const onBacklog = () => {
    cy.contains('h2', /^Backlog$/).should('be.visible')
    cy.get('[data-testid="backlog-panel"]').should('not.exist')
  }
  const onHome = () => cy.contains('h2', 'Projects').should('be.visible')

  it('gives the backlog and a PI board their own URLs, and keeps them on reload', () => {
    cy.openProject('Routing Test')
    cy.location('pathname').should('eq', `/projects/${projectId}`)

    cy.openPI('Routing PI')
    cy.location('pathname').should('eq', `/projects/${projectId}/pis/${piId}`)

    cy.reload()
    onBoard()
    cy.location('pathname').should('eq', `/projects/${projectId}/pis/${piId}`)
  })

  it('walks Back and Forward through the pages in the order they were opened', () => {
    cy.openProject('Routing Test')
    cy.openPI('Routing PI')

    cy.go('back')
    cy.location('pathname').should('eq', `/projects/${projectId}`)
    onBacklog()

    cy.go('back')
    cy.location('pathname').should('eq', '/')
    onHome()

    cy.go('forward')
    cy.go('forward')
    cy.location('pathname').should('eq', `/projects/${projectId}/pis/${piId}`)
    onBoard()
  })

  it('opens a bookmarked team view, and records each view change in history', () => {
    cy.visit(`/teams/${teamId}/capacity`)
    cy.get('nav[aria-label="Team views"]').contains('a', /^Capacity$/).should('have.attr', 'aria-current', 'page')

    cy.get('nav[aria-label="Team views"]').contains('a', /^Meetings$/).click()
    cy.location('pathname').should('eq', `/teams/${teamId}/meetings`)

    cy.go('back')
    cy.location('pathname').should('eq', `/teams/${teamId}/capacity`)
    cy.get('nav[aria-label="Team views"]').contains('a', /^Capacity$/).should('have.attr', 'aria-current', 'page')
  })

  it('opens a bare team URL on Members', () => {
    cy.visit(`/teams/${teamId}`)
    cy.location('pathname').should('eq', `/teams/${teamId}/members`)
  })

  it('signs in from a deep link and lands on the page it named', () => {
    cy.clearCookies()
    cy.visit(`/projects/${projectId}/pis/${piId}`)
    cy.get('input[name="username"]').type('testuser')
    cy.get('input[name="password"]').type('testpass')
    cy.get('button[type="submit"]').click()
    onBoard()
    cy.location('pathname').should('eq', `/projects/${projectId}/pis/${piId}`)
  })

  it('falls back to the backlog when a bookmarked PI has been deleted', () => {
    cy.request('DELETE', `/api/v1/pis/${piId}`)
    cy.visit(`/projects/${projectId}/pis/${piId}`)
    cy.location('pathname').should('eq', `/projects/${projectId}`)
    cy.contains('That PI no longer exists').should('be.visible')
    onBacklog()
  })

  it('says so when a bookmarked project has been deleted', () => {
    cy.request('DELETE', `/api/v1/projects/${projectId}`)
    cy.visit(`/projects/${projectId}`)
    cy.contains('This project no longer exists').should('be.visible')
    cy.contains('a', /^Go to projects$/).click()
    cy.location('pathname').should('eq', '/')
  })

  // Real links, so middle-click / Ctrl+click opens the page in a new tab.
  it('makes every way into a page a link with its URL', () => {
    cy.visit('/')
    cy.contains('a', 'Routing Test').should('have.attr', 'href', `/projects/${projectId}`)
    // The team pill on the project card is a link too; the Teams perspective lists the team itself.
    cy.visit('/?view=teams')
    cy.get('section[aria-labelledby="teams-heading"]')
      .contains('a', 'Routing Team')
      .should('have.attr', 'href', `/teams/${teamId}/members`)

    cy.openProject('Routing Test')
    cy.contains('a', 'Routing PI').should('have.attr', 'href', `/projects/${projectId}/pis/${piId}`)
    cy.contains('a', 'PI Planner').should('have.attr', 'href', '/')

    cy.visit(`/teams/${teamId}/members`)
    cy.get('nav[aria-label="Team views"]')
      .contains('a', /^Capacity$/)
      .should('have.attr', 'href', `/teams/${teamId}/capacity`)
  })

  // Tabs and history entries tell pages apart, and the header leads back out
  // (UX backlog #10).
  it('titles the tab after the page, most specific first', () => {
    cy.title().should('eq', 'Projects · PI Planner')
    cy.openProject('Routing Test')
    cy.title().should('eq', 'Backlog · Routing Test · PI Planner')
    cy.openPI('Routing PI')
    cy.title().should('eq', 'Routing PI · Routing Test · PI Planner')
    cy.visit(`/teams/${teamId}/absences`)
    cy.title().should('eq', 'Absences · Routing Team · Teams · PI Planner')
  })

  it('leads from a board in focus mode back to the backlog through the breadcrumb', () => {
    cy.openProject('Routing Test')
    cy.openPI('Routing PI')
    cy.contains('button', /^Focus$/).click()
    cy.get('nav[aria-label="Breadcrumb"]').within(() => {
      cy.get('[aria-current="page"]').should('have.text', 'Routing PI')
      cy.contains('a', 'Routing Test').click()
    })
    cy.location('pathname').should('eq', `/projects/${projectId}`)
    onBacklog()
  })

  it('leads from a team view back to the teams home view', () => {
    cy.visit(`/teams/${teamId}/capacity`)
    cy.get('nav[aria-label="Breadcrumb"]').contains('a', /^Teams$/).click()
    cy.location('search').should('eq', '?view=teams')
  })
})
