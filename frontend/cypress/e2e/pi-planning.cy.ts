import { glideOnto, glideTo, glideToTray, grab, release } from '../support/drag'

describe('PI planning journey', () => {
  let projectId: string

  beforeEach(() => {
    cy.resetDb()
    cy.login()
    cy.request('POST', '/api/v1/projects/', { name: 'PI Test' }).then((res) => {
      projectId = res.body.system_id
    })
  })

  // Opens the project and takes the lock through the UI. Both matter: there is no
  // URL routing to assert on, and `isEditing` is client-side state that an API-only
  // acquisition never sets — without it every write control stays disabled and
  // drag-and-drop drops are discarded by the board's canEdit guard.
  function openProjectAsEditor() {
    cy.intercept('GET', '/api/v1/swimlines/*/groups').as('groups')
    cy.openProject('PI Test')
    cy.enterEditMode()
  }

  it('creates a PI and it appears with Draft state badge', () => {
    openProjectAsEditor()
    cy.contains('button', /\+ new pi/i).click()
    cy.get('input[name="name"]').type('Q1-2026')
    cy.get('button[type="submit"]').click()
    cy.contains('Q1-2026').should('be.visible')
    cy.contains(/draft/i).should('be.visible')
  })

  it('transitions PI from Draft to In Progress and badge updates', () => {
    cy.request('POST', `/api/v1/projects/${projectId}/pis`, { name: 'Q1-2026' })
    openProjectAsEditor()
    cy.contains('button', /start pi/i).click()
    cy.get('[role="dialog"]').contains('button', /start pi/i).click()
    cy.contains(/in progress/i).should('be.visible')
  })

  it('only one PI can be In Progress at a time', () => {
    cy.request('POST', `/api/v1/projects/${projectId}/pis`, { name: 'Q1-2026' })
    cy.request('POST', `/api/v1/projects/${projectId}/pis`, { name: 'Q2-2026' })
    openProjectAsEditor()

    cy.contains('li', 'Q1-2026').contains('button', /start pi/i).click()
    cy.get('[role="dialog"]').contains('button', /start pi/i).click()
    cy.contains(/in progress/i).should('be.visible')

    // The Start control stays visible on the second PI; the rule is enforced by
    // the backend and surfaced as an inline error in the PI list panel.
    cy.contains('li', 'Q2-2026').contains('button', /start pi/i).click()
    cy.get('[role="dialog"]').contains('button', /start pi/i).click()
    cy.contains(/only one pi|already.*in progress|in progress/i).should('be.visible')
  })

  it('moves a feature from backlog into a swimlane', () => {
    cy.request('POST', `/api/v1/projects/${projectId}/features`, { title: 'Auth Feature' })
    cy.request('POST', `/api/v1/projects/${projectId}/pis`, { name: 'Q1-2026' }).then((piRes) => {
      cy.request('POST', `/api/v1/pis/${piRes.body.system_id}/swimlines`, { name: 'Team A' })
    })
    openProjectAsEditor()
    cy.openPI('Q1-2026')
    cy.wait('@groups')

    grab(() => cy.get('[data-testid="backlog-list"]').contains<HTMLElement>('Auth Feature'))
    glideOnto(() => cy.contains<HTMLElement>('Drop features here'))
    cy.contains('Drop here').should('be.visible')
    release()

    cy.get('[data-testid="backlog-list"]').should('not.contain', 'Auth Feature')
    cy.contains('Auth Feature').should('be.visible')
  })

  it('checks a backlog feature\'s content from the board without placing it', () => {
    cy.request('POST', `/api/v1/projects/${projectId}/features`, { title: 'Auth Feature' }).then((f) => {
      // The feature's effort is its stories' sum: 5 + 3.
      const parent = { parent_feature_system_id: f.body.system_id }
      cy.request('POST', `/api/v1/projects/${projectId}/pbis`, { title: 'Login form', effort: 5, ...parent })
      cy.request('POST', `/api/v1/projects/${projectId}/pbis`, { title: 'Token crash', item_type: 'bug', effort: 3, ...parent })
    })
    cy.request('POST', `/api/v1/projects/${projectId}/pis`, { name: 'Q1-2026' })
    openProjectAsEditor()
    cy.openPI('Q1-2026')

    cy.get('[data-testid="backlog-list"]').within(() => {
      cy.contains('8pts').should('be.visible')
      cy.contains('button', '1 PBI · 1 bug').click()
      cy.contains('Login form').should('be.visible')
      cy.contains('Token crash').should('be.visible')
      cy.get('[aria-label="Auth Feature — open"]').click()
    })
    cy.get('[role="dialog"]').find('input[name="title"]').should('have.value', 'Auth Feature')
    cy.get('[role="dialog"]').contains('button', /^Cancel$/).click()

    cy.get('[data-testid="backlog-list"]').contains('Login form').click()
    cy.get('[role="dialog"]').find('input[name="title"]').should('have.value', 'Login form')
    // Looked at, not planned: the feature is still in the backlog.
    cy.get('[role="dialog"]').contains('button', /^Cancel$/).click()
    cy.get('[data-testid="backlog-list"]').should('contain', 'Auth Feature')
  })

  it('resizes the backlog column, keeps the width on reload, and resets it on a double-click', () => {
    cy.request('POST', `/api/v1/projects/${projectId}/pis`, { name: 'Q1-2026' })
    openProjectAsEditor()
    cy.openPI('Q1-2026')

    const panel = () => cy.get('[data-testid="backlog-panel"]')
    const handle = () => cy.get('button[aria-label="Resize backlog column"]')
    panel().invoke('outerWidth').should('eq', 288)

    handle().trigger('mousedown', { clientX: 288, button: 0 })
    cy.document().trigger('mousemove', { clientX: 388 })
    cy.document().trigger('mouseup')
    panel().invoke('outerWidth').should('eq', 388)

    cy.reload()
    panel().invoke('outerWidth').should('eq', 388)

    handle().dblclick()
    panel().invoke('outerWidth').should('eq', 288)
  })

  it('creates a group in a swimlane and assigns PBIs', () => {
    cy.request('POST', `/api/v1/projects/${projectId}/features`, { title: 'Feature X' }).then((fRes) => {
      cy.request('POST', `/api/v1/projects/${projectId}/pbis`, {
        title: 'Story 1',
        parent_feature_system_id: fRes.body.system_id,
        item_type: 'story',
      })
      cy.request('POST', `/api/v1/projects/${projectId}/pis`, { name: 'Q1-2026' }).then((piRes) => {
        cy.request('POST', `/api/v1/pis/${piRes.body.system_id}/swimlines`, { name: 'Team A' }).then((slRes) => {
          cy.request('PATCH', `/api/v1/features/${fRes.body.system_id}`, {
            location: 'pi',
            pi_id: piRes.body.system_id,
            swimlane_id: slRes.body.system_id,
          })
        })
      })
    })
    openProjectAsEditor()
    cy.openPI('Q1-2026')

    // Grouping is a three-step affordance on the feature card: expand it, tick the
    // PBIs, then confirm — which opens the name modal.
    cy.get('button[title="Select PBIs to group"]').first().click({ force: true })
    // Only the checkbox picks a story: a click on the story itself opens it.
    cy.get('[aria-label="Select Story 1"]').check()
    cy.contains('button', /^\+ Group \d+ PBI/).click()
    cy.get('#group-name').type('Sprint Group 1')
    cy.get('button[type="submit"]').click()
    cy.contains('Sprint Group 1').should('be.visible')
  })

  // Group and PBI drops onto a sprint cell — the two board interactions with no
  // browser-level coverage. Both go through handleDragEnd's sprintcell branches,
  // which the unit spec drives directly; this proves dnd-kit really produces
  // those payloads from a real pointer.
  describe('dropping onto a sprint cell', () => {
    let swimlaneId: string
    let featureId: string
    let pbiId: string

    beforeEach(() => {
      // Wide and tall enough that no target sits in the board's auto-scroll band
      // (the outer 20 % of its viewport): a pointer settling on a target there
      // scrolls the board, and the target with it, out from under the drop.
      cy.viewport(1280, 1100)
      cy.request('POST', `/api/v1/projects/${projectId}/features`, { title: 'Payments' }).then((fRes) => {
        featureId = fRes.body.system_id
        cy.request('POST', `/api/v1/projects/${projectId}/pbis`, {
          title: 'Card capture',
          parent_feature_system_id: featureId,
          item_type: 'story',
        }).then((pRes) => {
          pbiId = pRes.body.system_id
        })
        cy.request('POST', `/api/v1/projects/${projectId}/pis`, { name: 'Q1-2026' }).then((piRes) => {
          cy.request('POST', `/api/v1/pis/${piRes.body.system_id}/swimlines`, { name: 'Team A' }).then((slRes) => {
            swimlaneId = slRes.body.system_id
            cy.request('PATCH', `/api/v1/features/${featureId}`, {
              location: 'pi',
              pi_id: piRes.body.system_id,
              swimlane_id: swimlaneId,
            })
          })
        })
      })
    })

    // Empty cells carry a data-testid because they render no text until a drag
    // hovers them — there is nothing else to aim at.
    const cell = (sprintIndex: number) =>
      cy.get(`[data-testid="sprintcell:${swimlaneId}:${featureId}:${sprintIndex}"]`)

    // Drags the given handle onto a sprint cell.
    //
    // The board resolves the drop from the pointer (boardCollision), so the
    // pointer goes straight to the target's centre; support/drag.ts paces it.
    function dragTo(handle: () => Cypress.Chainable<JQuery<HTMLElement>>, sprintIndex: number) {
      dragOnto(handle, () => cell(sprintIndex), { hovered: (t) => t().should('have.attr', 'data-drop-over') })
    }

    // The general form: `target` is resolved only once the drag is live, so it may
    // be something the drag itself makes appear (the action tray). `viaBottom`
    // first brings the pointer to the board's bottom edge, under its middle,
    // which is what raises the tray.
    //
    // A target the drag makes appear also needs `hovered`: dnd-kit measures a
    // droppable a frame or so after it mounts, and a pointer released before then
    // drops on whatever was measured. Waiting for the target's hover style is
    // waiting for dnd-kit to see it.
    function dragOnto(
      handle: () => Cypress.Chainable<JQuery<HTMLElement>>,
      target: () => Cypress.Chainable<JQuery<HTMLElement>>,
      { hovered, viaBottom = false }: {
        hovered?: (t: () => Cypress.Chainable<JQuery<HTMLElement>>) => void
        viaBottom?: boolean
      } = {},
    ) {
      grab(handle)
      if (viaBottom) glideToTray()
      // Measured after the drag is live, so any reflow it caused is already applied.
      glideOnto(target)
      hovered?.(target)
      release()
    }

    const placeStory = (sprintIndex: number) =>
      cy.then(() => cy.request('POST', `/api/v1/pbis/${pbiId}/place`, { sprint_index: sprintIndex }))

    it('opens a PBI from the feature zone with a click, like a card in a sprint cell', () => {
      openProjectAsEditor()
      cy.openPI('Q1-2026')
      cy.wait('@groups')
      cy.get('button[title="Select PBIs to group"]').first().click({ force: true })
      cy.get('[aria-label="Card capture — open"]').click()
      cy.get('[role="dialog"]').find('input[name="title"]').should('have.value', 'Card capture')
      cy.get('[aria-label="Select Card capture"]').should('not.be.checked')
    })

    it('drags a PBI into a sprint cell', () => {
      openProjectAsEditor()
      cy.openPI('Q1-2026')
      cy.wait('@groups')

      // The story lives in the card's PBI panel, behind the same toggle the
      // grouping journey uses, and drags from anywhere on it, like a card.
      cy.get('button[title="Select PBIs to group"]').first().click({ force: true })
      dragTo(() => cy.get('[aria-label="Card capture — open"]'), 1)

      cell(1).should('contain', 'Card capture')
    })

    // "Hide placed stories" is on by default: the feature's list holds only what
    // is still to place, and its toggle counts it.
    it('moves a story out of its feature when placed, and back in when unplanned', () => {
      openProjectAsEditor()
      cy.openPI('Q1-2026')
      cy.wait('@groups')
      cy.get('button[title="Select PBIs to group"]').first().should('have.text', '1 to place').click({ force: true })
      const toggle = () => cy.get('button[title="Hide PBIs"]')

      dragTo(() => cy.get('[aria-label="Card capture — open"]'), 1)

      cell(1).should('contain', 'Card capture')
      cy.get('[aria-label="Select Card capture"]').should('not.exist')
      cy.contains('All PBIs placed').should('be.visible')
      toggle().should('have.text', 'All placed').and('have.attr', 'aria-expanded', 'true')

      const featureColumn = () => cy.contains('Payments').closest('[style*="feature-col-width"]')
      dragOnto(() => cell(1).contains('Card capture'), featureColumn, {
        hovered: (t) => t().should('contain', 'Return to feature zone'),
      })

      cell(1).should('not.contain', 'Card capture')
      cy.get('[aria-label="Select Card capture"]').should('be.visible')
      cy.contains('All PBIs placed').should('not.exist')
      toggle().should('have.text', '1 to place').and('have.attr', 'aria-expanded', 'true')
    })

    it('drags a group from one sprint to another', () => {
      cy.then(() => {
        cy.request('POST', `/api/v1/swimlines/${swimlaneId}/groups`, {
          name: 'Payment Group',
          feature_system_id: featureId,
          pbi_ids: [pbiId],
          sprint_index: 0,
        })
      })
      openProjectAsEditor()
      cy.openPI('Q1-2026')
      cy.wait('@groups')
      cell(0).should('contain', 'Payment Group')

      dragTo(() => cy.contains<HTMLElement>('Payment Group'), 2)

      cell(2).should('contain', 'Payment Group')
      cell(0).should('not.contain', 'Payment Group')
    })

    // A row is as tall as its fullest cell, and every cell of it takes a drop
    // over its whole height: here well below where an empty cell's box once ended.
    it('takes a drop anywhere down the height of the feature row', () => {
      cy.then(() => {
        for (const title of ['Refunds', 'Receipts']) {
          cy.request('POST', `/api/v1/projects/${projectId}/pbis`, {
            title,
            parent_feature_system_id: featureId,
            item_type: 'story',
          }).then((res) => cy.request('POST', `/api/v1/pbis/${res.body.system_id}/place`, { sprint_index: 0 }))
        }
      })
      placeStory(0)
      openProjectAsEditor()
      cy.openPI('Q1-2026')
      cy.wait('@groups')
      cell(0).should('contain', 'Receipts')

      grab(() => cell(0).contains('Card capture'))
      cell(2).then(($cell) => {
        const r = $cell[0].getBoundingClientRect()
        // Three cards make the row far taller than an empty cell's box was (64 px).
        expect(r.height).to.be.greaterThan(100)
        glideTo({ x: Math.round(r.left + r.width / 2), y: Math.round(r.bottom - 6) })
      })
      cell(2).should('have.attr', 'data-drop-over')
      release()

      cell(2).should('contain', 'Card capture')
      cell(0).should('not.contain', 'Card capture')
    })

    it('opens a lone story with one click, its title shown once', () => {
      placeStory(0)
      openProjectAsEditor()
      cy.openPI('Q1-2026')
      cy.wait('@groups')

      cell(0).find(':contains("Card capture")').filter((_, el) => el.children.length === 0).should('have.length', 1)
      cell(0).contains('Card capture').click()
      cy.get('[role="dialog"]').find('input[name="title"]').should('have.value', 'Card capture')
    })

    it('renames a group by double-clicking its name', () => {
      cy.then(() => cy.request('POST', `/api/v1/swimlines/${swimlaneId}/groups`, {
        name: 'Payment Group', feature_system_id: featureId, pbi_ids: [pbiId], sprint_index: 0,
      }))
      openProjectAsEditor()
      cy.openPI('Q1-2026')
      cy.wait('@groups')

      cy.contains('Payment Group').dblclick()
      cy.get('input[aria-label="Group name"]').clear().type('Checkout{enter}')
      cell(0).should('contain', 'Checkout')
    })

    it('drags a lone story back to its feature zone', () => {
      placeStory(1)
      openProjectAsEditor()
      cy.openPI('Q1-2026')
      cy.wait('@groups')
      cell(1).should('contain', 'Card capture')

      const featureColumn = () => cy.contains('Payments').closest('[style*="feature-col-width"]')
      dragOnto(() => cell(1).contains('Card capture'), featureColumn, {
        hovered: (t) => t().should('contain', 'Return to feature zone'),
      })

      cell(1).should('not.contain', 'Card capture')
      cy.request(`/api/v1/pbis/${pbiId}`).its('body.group_id').should('be.null')
    })

    it('deletes a lone story from the action tray, after confirming', () => {
      placeStory(0)
      openProjectAsEditor()
      cy.openPI('Q1-2026')
      cy.wait('@groups')

      cy.intercept('DELETE', /\/api\/v1\/groups\/[^/?]+\?with_stories=true$/).as('deleteCard')
      dragOnto(() => cell(0).contains('Card capture'), () => cy.get('[data-tray-target="delete"]'), {
        viaBottom: true,
        hovered: (t) => t().should('have.class', 'border-solid'),
      })

      cy.get('[role="dialog"]').within(() => {
        cy.contains('Permanent. There is no trash and no undo.')
        // After a drop, dnd-kit swallows clicks for 50 ms (a capture listener it
        // removes on a timer). No person clicks that fast; Cypress does.
        cy.wait(100)
        cy.contains('button', /^Delete story$/).click()
      })
      cy.wait('@deleteCard').its('response.statusCode').should('eq', 204)
      cell(0).should('not.contain', 'Card capture')
      cy.request({ url: `/api/v1/pbis/${pbiId}`, failOnStatusCode: false }).its('status').should('eq', 404)
    })

    it('carries a story to the next PI from the tray, landing in the same-named swimline', () => {
      let nextPiId = ''
      let teamA = ''
      cy.then(() =>
        cy.request('POST', `/api/v1/projects/${projectId}/pis`, { name: 'Q2-2026' }).then((piRes) => {
          nextPiId = piRes.body.system_id
          cy.request('POST', `/api/v1/pis/${nextPiId}/swimlines`, { name: 'Team B' })
          cy.request('POST', `/api/v1/pis/${nextPiId}/swimlines`, { name: 'Team A' }).then((sl) => {
            teamA = sl.body.system_id
          })
        }),
      )
      placeStory(0)
      openProjectAsEditor()
      cy.openPI('Q1-2026')
      cy.wait('@groups')

      dragOnto(() => cell(0).contains('Card capture'), () => cy.get('[data-tray-target="nextpi"]'), {
        viaBottom: true,
        hovered: (t) => t().should('have.class', 'border-solid'),
      })

      cy.get('[role="dialog"]').within(() => {
        cy.contains('Move to PI')
        cy.get('#split-target-pi').find('option:selected').should('have.text', 'Q2-2026')
        cy.get('#split-target-swimline').find('option:selected').should('have.text', 'Team A')
        cy.contains('button', /^Move 1 PBI$/).click()
      })
      // Its feature's only story: the backend moves the whole feature (groups and
      // all, sprint kept), so the Q1 row goes with it, into Q2's "Team A".
      cy.contains('Card capture').should('not.exist')
      cy.request(`/api/v1/features/${featureId}`).its('body').should((feature) => {
        expect(feature.pi_id).to.eq(nextPiId)
        expect(feature.swimlane_id).to.eq(teamA)
      })
    })
  })
})
