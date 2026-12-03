/**
 * A team hands over from one project to the next (ADR 0020, teams.md §6.9).
 *
 * The journey: a team serving ISK Portal ends it and continues with Search the
 * day after, then halves Search's share from a later date in its Versions
 * drawer. The Capacity view follows: ISK's sprint is counted, Search's are not
 * before it starts, and the sprint the new version starts in counts each part
 * at its own share.
 *
 * Team writes take no edit lock (§4.1), so there is no `cy.enterEditMode()`.
 */

// A module, so its helpers don't collide with the same names in other specs.
export {}

const dialog = () => cy.get('[role="dialog"]')
const teamTab = (name: string) => cy.get('nav[aria-label="Team views"]').contains('a', name)

/** Date every sprint of a PI as consecutive Mon–Fri fortnights from *firstDay*. */
function dateSprints(piId: string, firstDay: string) {
  cy.request('GET', `/api/v1/pis/${piId}/sprints`).then((res) => {
    for (const sprint of res.body) {
      const start = new Date(`${firstDay}T00:00:00Z`)
      start.setUTCDate(start.getUTCDate() + sprint.sprint_index * 14)
      const end = new Date(start)
      end.setUTCDate(end.getUTCDate() + 11)
      cy.request('PATCH', `/api/v1/sprints/${sprint.system_id}`, {
        start_date: start.toISOString().slice(0, 10),
        end_date: end.toISOString().slice(0, 10),
      })
    }
  })
}

/** A project with one PI, its sprints dated fortnightly from *firstDay*. */
function seedProject(name: string, piName: string, firstDay: string) {
  return cy.request('POST', '/api/v1/projects/', { name }).then((projectRes) => {
    cy.request('POST', `/api/v1/projects/${projectRes.body.system_id}/pis`, {
      name: piName,
      start_date: firstDay,
    }).then((piRes) => dateSprints(piRes.body.system_id, firstDay))
    return cy.wrap(projectRes.body.system_id as string)
  })
}

describe('Team handover between projects', () => {
  beforeEach(() => {
    cy.resetDb()
    cy.login()
    cy.request('POST', '/api/v1/teams', { name: 'Platform' }).then((teamRes) => {
      const teamId = teamRes.body.system_id
      cy.request('POST', `/api/v1/teams/${teamId}/members`, {
        name: 'Marta Lindqvist',
        pattern: { effective_from: '2026-01-01' },
      })
      seedProject('ISK Portal', 'Q2-2026', '2026-04-06').then((iskId) => {
        cy.request('POST', `/api/v1/teams/${teamId}/projects`, { project_id: iskId })
      })
    })
    seedProject('Search', 'S-2026', '2026-04-20')
    cy.openTeam('Platform')
    teamTab('Projects').click()
  })

  it('ends one project, continues with the next, and counts each from its own dates', () => {
    // End ISK Portal on 17 April and continue with Search the day after.
    cy.get('button[aria-label="Actions for ISK Portal"]').click()
    cy.contains('[role="menuitem"]', /^End and continue with another project…$/).click()
    dialog().find('#continue-ends').clear().type('17.04.2026')
    dialog().find('#continue-project').select('Search')
    dialog().find('#continue-starts').should('have.value', '18.04.2026')
    dialog().contains('button', /^End and continue$/).click()
    dialog().should('not.exist')

    cy.contains('li', 'ISK Portal')
      .should('contain', 'since ever – 17.04.2026')
      .and('contain', 'Ended on 17.04.2026')
    cy.contains('li', 'Search').should('contain', '18.04.2026 – open')

    // Halve Search's share from 27 April: a new version, previewed first.
    cy.get('button[aria-label="Versions of Search"]').click()
    dialog().contains('button', '+ New version from…').click()
    dialog().find('#allocation-from').clear().type('27.04.2026')
    dialog().find('#allocation-team-share').clear().type('50')
    dialog().contains('section', 'Effect on capacity').should('contain', 'Search · S-2026.1')
    dialog().contains('button', /^Save version$/).click()
    dialog().find('ol[aria-label="Versions"] > li').should('have.length', 2)
    dialog().find('button[aria-label="Close"]').click()

    cy.contains('li', 'Search').should('contain', 'Versions (2)')

    teamTab('Capacity').click()
    // ISK's sprint is ISK's alone: ten days for ISK, none for Search yet.
    cy.contains('Q2-2026.1').should('be.visible')
    cy.contains('S-2026.1').should('be.visible')
    cy.contains('tr', 'ISK Portal').should('contain', '10.0 PD').and('contain', 'not assigned')
    // Search's first sprint: 20–24 April at 100%, 27 April – 1 May at 50%.
    cy.contains('tr', 'Search')
      .should('contain', 'not assigned')
      .and('contain', '7.5 PD')
      .and('contain', '2 versions')
  })
})
