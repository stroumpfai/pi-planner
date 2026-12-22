/**
 * The action tray takes feature cards and feature-zone PBIs (ADR 0021).
 *
 * A feature dragged to Next PI… carries its unplanned stories to a continuation,
 * leaving the planned one where it is planned; a feature dragged to Delete… names
 * the continuation that goes with it; a PBI from the feature zone is deleted on
 * its own. support/drag.ts explains the drag mechanics.
 */

import { glideOnto, glideToTray, grab, release } from '../support/drag'
import { cardTitle } from '../support/cards'

const dialog = () => cy.get('[role="dialog"]')

/**
 * Drag *handle* to the tray's *action* target. The tray rises only once the
 * pointer reaches the board's bottom edge under its middle, and dnd-kit
 * measures it a frame later, so the drop waits for the target's hover style. The pointer decides the drop
 * (boardCollision), so it goes straight to the target's centre.
 */
function dragToTray(handle: () => Cypress.Chainable<JQuery<HTMLElement>>, action: 'backlog' | 'nextpi' | 'delete') {
  const target = () => cy.get(`[data-tray-target="${action}"]`)
  grab(handle)
  glideToTray()
  glideOnto(target)
  target().should('have.class', 'border-solid')
  release()
}

const featureCard = () => cardTitle('Checkout flow')

describe('Feature cards and feature-zone PBIs on the action tray', () => {
  let projectId = ''
  let featureId = ''
  let laneId = ''
  let q3Id = ''
  const story: Record<string, string> = {}

  beforeEach(() => {
    cy.resetDb()
    cy.login()
    cy.request('POST', '/api/v1/projects/', { name: 'Tray Test' }).then((p) => {
      projectId = p.body.system_id
      cy.request('POST', `/api/v1/projects/${projectId}/pis`, { name: 'Q2-2026', start_date: '2026-04-06' }).then((q2) => {
        cy.request('POST', `/api/v1/pis/${q2.body.system_id}/swimlines`, { name: 'Payments' }).then((sl) => {
          laneId = sl.body.system_id
        })
      })
      cy.request('POST', `/api/v1/projects/${projectId}/pis`, { name: 'Q3-2026', start_date: '2026-07-06' }).then((q3) => {
        q3Id = q3.body.system_id
        cy.request('POST', `/api/v1/pis/${q3Id}/swimlines`, { name: 'Payments' })
      })
      cy.request('POST', `/api/v1/projects/${projectId}/features`, { title: 'Checkout flow', id: 101 }).then((f) => {
        featureId = f.body.system_id
        for (const [key, title, id] of [['planned', 'Payment summary', 201], ['open', 'Card validation', 205], ['spare', 'Retry banner', 206]] as const) {
          cy.request('POST', `/api/v1/projects/${projectId}/pbis`, { title, id, parent_feature_system_id: featureId }).then((r) => {
            story[key] = r.body.system_id
          })
        }
      })
    })
    cy.then(() => {
      cy.request('PATCH', `/api/v1/features/${featureId}`, { swimlane_id: laneId })
      cy.request('POST', `/api/v1/pbis/${story.planned}/place`, { sprint_index: 0 })
    })
    cy.intercept('GET', '/api/v1/swimlines/*/groups').as('groups')
    cy.openProject('Tray Test')
    cy.enterEditMode()
    cy.openPI('Q2-2026')
    cy.wait('@groups')
  })

  it('carries a feature to the next PI, leaving its planned story planned', () => {
    dragToTray(featureCard, 'nextpi')

    dialog().within(() => {
      cy.contains('Carry [101] Checkout flow to a later PI')
      cy.get('#carry-target-pi').find('option:selected').should('have.text', 'Q3-2026')
      cy.get('#carry-target-swimline').find('option:selected').should('have.text', 'Payments')
      cy.contains('label', '[201] Payment summary').find('input').should('be.disabled')
      cy.contains('label', '[206] Retry banner').find('input').uncheck()
      cy.contains('1 story goes to a continuation in Q3-2026; 2 stories stay in Q2-2026.')
      cy.contains('button', /^Carry 1 story$/).click()
    })
    dialog().should('not.exist')

    cy.request(`/api/v1/pbis/${story.open}`).its('body').should((pbi) => {
      expect(pbi.pi_id).to.eq(q3Id)
      expect(pbi.parent_feature_system_id).not.to.eq(featureId)
    })
    for (const key of ['planned', 'spare']) {
      cy.request(`/api/v1/pbis/${story[key]}`).its('body.parent_feature_system_id').should('eq', featureId)
    }
    // The card face opens and drags; the "also in" line sits below it, in the card.
    cy.get('[role="button"][aria-label="Checkout flow — open"]').parent().should('contain', 'also in')
  })

  it('carries into an empty later PI, adding the swimline in the same step', () => {
    cy.request('POST', `/api/v1/projects/${projectId}/pis`, { name: 'Q4-2026', start_date: '2026-10-05' }).as('q4')
    dragToTray(featureCard, 'nextpi')

    dialog().within(() => {
      cy.get('#carry-target-pi').select('Q4-2026')
      // Q4 has no swimlines: a new one named like the feature's own is proposed.
      cy.get('#carry-target-swimline').find('option:selected').should('have.text', '+ New swimline…')
      cy.get('#carry-new-swimline').should('have.value', 'Payments')
      cy.contains('button', /^Carry 2 stories$/).click()
    })
    dialog().should('not.exist')

    cy.get<Cypress.Response<{ system_id: string }>>('@q4').then((q4) => {
      cy.request(`/api/v1/pis/${q4.body.system_id}/swimlines`).its('body').then((lanes) => {
        expect(lanes.map((l: { name: string }) => l.name)).to.deep.eq(['Payments'])
        cy.request(`/api/v1/pbis/${story.open}`).its('body.swimlane_id').should('eq', lanes[0].system_id)
      })
    })
  })

  it('deletes a feature and the continuation it warned about', () => {
    let continuationId = ''
    cy.then(() =>
      cy.request('POST', `/api/v1/features/${featureId}/carry`, { target_pi_id: q3Id }).then((r) => {
        continuationId = r.body.system_id
      }),
    )
    cy.reload()
    cy.wait('@groups')

    dragToTray(featureCard, 'delete')
    dialog().within(() => {
      cy.contains('Delete [101] Checkout flow and its 3 stories?')
      cy.get('[role="alert"]').should('contain', 'It continues in Q3-2026, which goes too')
        .and('contain', '[205] Card validation')
      cy.contains('button', /^Delete feature and 3 stories$/).click()
    })

    featureCard().should('not.exist')
    cy.request({ url: `/api/v1/features/${featureId}`, failOnStatusCode: false }).its('status').should('eq', 404)
    cy.then(() => cy.request({ url: `/api/v1/features/${continuationId}`, failOnStatusCode: false }).its('status').should('eq', 404))
  })

  it('deletes one unplanned PBI from the feature zone', () => {
    cy.get('button[title="Select PBIs to group"]').first().click({ force: true })
    // The story drags from anywhere on its card, like one in a sprint cell.
    dragToTray(() => cy.get('[aria-label="Retry banner — open"]'), 'delete')

    dialog().within(() => {
      cy.contains('Delete Retry banner?')
      cy.contains('button', /^Delete story$/).click()
    })
    cy.contains('Retry banner').should('not.exist')
    cy.then(() => cy.request({ url: `/api/v1/pbis/${story.spare}`, failOnStatusCode: false }).its('status').should('eq', 404))
    cy.request(`/api/v1/pbis/${story.open}`).its('status').should('eq', 200)
  })
})
