/**
 * Several teams on one project (ADR 0027, ADR 0028).
 *
 * Two teams serve one project. Its home card names both; a sprint's header sets
 * each team's own load against its own Available; the sprint dialog types
 * Available per team; the forecast can be read for all teams or for one; and
 * moving the default team moves the items nothing else claims.
 *
 * Setup is over the API. Both teams type their Available by hand, so nothing
 * here depends on capacity arithmetic — the push has its own spec.
 */

const SHOP = 'Shop'
const SHOP_PI = 'PI 26'

const severalTeamsTab = (name: string) => cy.get('nav[aria-label="Team views"]').contains('a', name)
const teamLines = () => cy.get('ul[aria-label="Sprint 1 by team"]')

function seedTwoTeams() {
  cy.request('POST', '/api/v1/projects/', { name: SHOP }).then((projectRes) => {
    const pid = projectRes.body.system_id
    cy.wrap(pid).as('projectId')
    // Alpha is assigned first, so it is the project's default team.
    for (const name of ['Alpha', 'Beta']) {
      cy.request('POST', '/api/v1/teams', { name }).then((teamRes) => {
        cy.wrap(teamRes.body.system_id).as(`team${name}`)
        cy.request('POST', `/api/v1/teams/${teamRes.body.system_id}/projects`, { project_id: pid })
      })
    }
    cy.request('POST', `/api/v1/projects/${pid}/edit-lock/acquire`)
    cy.request('POST', `/api/v1/projects/${pid}/pis`, { name: SHOP_PI, start_date: '2026-04-06' }).then((piRes) => {
      const piId = piRes.body.system_id
      cy.request('POST', `/api/v1/pis/${piId}/swimlines`, { name: 'Lane' }).then((laneRes) => {
        cy.request('POST', `/api/v1/projects/${pid}/features`, { title: 'Checkout', id: 100 }).then((featureRes) => {
          const feature = featureRes.body.system_id
          cy.request('PATCH', `/api/v1/features/${feature}`, {
            location: 'pi', pi_id: piId, swimlane_id: laneRes.body.system_id,
          })
          cy.get<string>('@teamBeta').then((beta) => {
            const story = (title: string, id: number, effort: number, teamId: string | null) =>
              cy.request('POST', `/api/v1/projects/${pid}/pbis`, {
                title, id, effort, parent_feature_system_id: feature, team_id: teamId,
              }).then((pbiRes) => {
                cy.request('POST', `/api/v1/pbis/${pbiRes.body.system_id}/place`, { sprint_index: 0 })
              })
            // One story follows the default team; the other is Beta's by hand.
            story('Pay by card', 101, 5, null)
            story('Search box', 102, 3, beta)
          })
        })
      })
    })
    cy.request('POST', `/api/v1/projects/${pid}/edit-lock/release`)
  })
}

describe('Several teams on one project', () => {
  beforeEach(() => {
    cy.resetDb()
    cy.login()
    seedTwoTeams()
  })

  it('names both teams on the project card, and lists the project in both lanes', () => {
    cy.visit('/')
    cy.projectCard(SHOP).within(() => {
      cy.get('a[aria-label="Team Alpha, 100%"]').should('be.visible')
      cy.get('a[aria-label="Team Beta, 100%"]').should('be.visible')
      cy.contains('No team').should('not.exist')
    })

    cy.visit('/?view=teams')
    cy.get('section[aria-labelledby="teams-heading"]')
      .find('article')
      .filter(`:contains("${SHOP}")`)
      .should('have.length', 2)
  })

  it('sets each team’s load against its own Available, typed per team', () => {
    cy.openProject(SHOP)
    cy.openPI(SHOP_PI)

    teamLines().contains('li', 'Alpha').should('contain.text', '5/0')
    teamLines().contains('li', 'Beta').should('contain.text', '3/0')

    cy.enterEditMode()
    cy.get('[title="Edit Available"]').first().click({ force: true })
    cy.get('[role="dialog"]').within(() => {
      cy.contains('Available per team').should('be.visible')
      cy.contains('label', 'Alpha').parents('li').find('input').clear().type('10')
      cy.contains('label', 'Beta').parents('li').find('input').clear().type('2')
      cy.contains('Sprint Available:').should('contain.text', '12')
      cy.contains('button', /^Save$/).click()
    })
    cy.get('[role="dialog"]').should('not.exist')

    // The sprint as a whole fits; Beta alone does not.
    cy.contains('8/12').should('be.visible')
    teamLines().contains('li', 'Alpha').should('contain.text', '5/10')
    teamLines().contains('li', 'Beta').should('contain.text', '3/2').and('contain.text', 'over')
  })

  it('reads the forecast for all teams or for one', () => {
    cy.openProject(SHOP)
    cy.openPI(SHOP_PI)
    cy.openExport('PI forecast…')

    cy.get('[role="dialog"]').within(() => {
      cy.contains('label', 'All teams').find('input').should('be.checked')
      cy.contains('h3', 'All teams').should('be.visible')
      cy.contains('th', /^Plan \[/).parent().should('contain.text', '8')
      cy.contains('th', /^· Beta$/).parent().should('contain.text', '3')

      cy.contains('label', 'Beta').click()
      cy.contains('h3', 'Beta').should('be.visible')
      cy.contains('th', /^Plan \[/).parent().should('contain.text', '3').and('not.contain.text', '8')
    })
  })

  it('moves the unclaimed items with the default team, after previewing it', () => {
    cy.openTeam('Beta')
    severalTeamsTab('Projects').click()
    cy.get(`button[aria-label="Edit ${SHOP}"]`).click()

    cy.get('[role="dialog"]').within(() => {
      cy.contains('label', 'Default team').find('input[type="checkbox"]').check()
      cy.get('[aria-label="Ownership preview"]')
        .should('contain.text', 'Default team: Alpha → Beta.')
        .and('contain.text', '1 story with no team of its own follows it.')
      cy.contains('button', /^Save$/).click()
    })
    cy.get('[role="dialog"]').should('not.exist')
    cy.contains('everything unclaimed (default team)').should('be.visible')

    cy.openProject(SHOP)
    cy.openPI(SHOP_PI)
    teamLines().contains('li', 'Alpha').should('contain.text', '0/0')
    teamLines().contains('li', 'Beta').should('contain.text', '8/0')
  })
})
