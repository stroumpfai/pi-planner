/**
 * The action tray takes feature cards and feature-zone PBIs (ADR 0021).
 *
 * A feature dragged to Next PI… carries its unplanned stories to a continuation,
 * leaving the planned one where it is planned; a feature dragged to Delete… names
 * the continuation that goes with it; a PBI from the feature zone is deleted on
 * its own. pi-planning.cy.ts explains the drag mechanics `dragOnto` relies on.
 */

// A module, so its helpers don't collide with the same names in other specs.
export {}

const dialog = () => cy.get('[role="dialog"]')

const centre = (el: Element) => {
  const r = el.getBoundingClientRect()
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
}

/**
 * Drag *handle* to the tray's *action* target. The tray rises only once the
 * pointer reaches the bottom edge, and dnd-kit measures it a frame later, so the
 * drop waits for the target's hover style. The dragged node is the handle's
 * grandparent: the listeners sit on an inner wrapper.
 */
function dragToTray(handle: () => Cypress.Chainable<JQuery<HTMLElement>>, action: 'backlog' | 'nextpi' | 'delete') {
  let grab = { x: 0, y: 0 }
  let offset = { x: 0, y: 0 }
  handle().then(($handle) => {
    grab = centre($handle[0])
    const node = $handle[0].parentElement?.parentElement ?? $handle[0]
    const nodeCentre = centre(node)
    offset = { x: grab.x - nodeCentre.x, y: grab.y - nodeCentre.y }
    cy.wrap($handle).realMouseDown()
    cy.get('body').realMouseMove(grab.x + 20, grab.y)
  })
  cy.window().then((win) => cy.get('body').realMouseMove(grab.x + 20, win.innerHeight - 8))
  cy.get(`[data-tray-target="${action}"]`).then(($target) => {
    const to = centre($target[0])
    cy.get('body').realMouseMove(to.x + offset.x, to.y + offset.y)
  })
  cy.get(`[data-tray-target="${action}"]`).should('have.class', 'border-solid')
  cy.get('body').realMouseUp()
  // After a drop, dnd-kit swallows clicks for 50 ms; no person clicks that fast.
  cy.wait(100)
}

const featureCard = () => cy.get('span[title="Checkout flow"]')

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
    featureCard().closest('[class*="rounded-xl2"]').should('contain', 'also in')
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
    // The handle is a bare ⠿; its row is the one holding the story's title.
    dragToTray(() => cy.contains('Retry banner').closest('.grid').find('button[title="Drag to sprint"]'), 'delete')

    dialog().within(() => {
      cy.contains('Delete Retry banner?')
      cy.contains('button', /^Delete story$/).click()
    })
    cy.contains('Retry banner').should('not.exist')
    cy.then(() => cy.request({ url: `/api/v1/pbis/${story.spare}`, failOnStatusCode: false }).its('status').should('eq', 404))
    cy.request(`/api/v1/pbis/${story.open}`).its('status').should('eq', 200)
  })
})
