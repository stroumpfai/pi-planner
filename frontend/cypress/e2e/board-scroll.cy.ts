/**
 * A feature dragged to the bottom of a long PI board scrolls the board down, so
 * it can reach a lane below the fold. The action tray rises only under the
 * board's middle; the bottom corners either side stay board, and auto-scroll
 * (inTrayZone in src/utils/boardDrop.ts). A feature from the backlog scrolls
 * the board too, even over sprint cells that refuse it (BoardAreaData).
 */

import { glideOnto, glideToBottomCorner, grab, release } from '../support/drag'
import { cardTitle } from '../support/cards'

const LANES = 8
const laneHeader = (name: string) => cy.contains('span', name).parent()
const viewport = () => cy.get('[data-board-viewport]')

/** Wait until the board has scrolled all the way down under the held pointer. */
const scrolledToBottom = () =>
  viewport().should(($v) => {
    const v = $v[0]
    expect(v.scrollTop + v.clientHeight).to.be.at.least(v.scrollHeight - 2)
  })

describe('Auto-scrolling the PI board under a dragged feature', () => {
  let projectId = ''
  let lastLane = ''
  let alpha = ''

  beforeEach(() => {
    // Short enough that the last lanes start below the fold.
    cy.viewport(1280, 700)
    cy.resetDb()
    cy.login()
    cy.request('POST', '/api/v1/projects/', { name: 'Scroll Test' }).then((p) => {
      projectId = p.body.system_id
      cy.request('POST', `/api/v1/projects/${projectId}/pis`, { name: 'Q1-2026' }).then((pi) => {
        const piId = pi.body.system_id
        for (let i = 1; i <= LANES; i++) {
          cy.request('POST', `/api/v1/pis/${piId}/swimlines`, { name: `Lane ${i}` }).then((sl) => {
            lastLane = sl.body.system_id
            // Two features a lane make the lanes as tall as a planned board's.
            for (const title of i === 1 ? ['Alpha', 'Alpha two'] : [`Filler ${i}a`, `Filler ${i}b`]) {
              cy.request('POST', `/api/v1/projects/${projectId}/features`, { title }).then((f) => {
                if (title === 'Alpha') alpha = f.body.system_id
                cy.request('PATCH', `/api/v1/features/${f.body.system_id}`, { location: 'pi', pi_id: piId, swimlane_id: sl.body.system_id })
              })
            }
          })
        }
      })
      cy.request('POST', `/api/v1/projects/${projectId}/features`, { title: 'From backlog' })
    })
    cy.intercept('PATCH', '/api/v1/features/*').as('moveFeature')
    cy.openProject('Scroll Test')
    cy.enterEditMode()
    cy.openPI('Q1-2026')
    cardTitle(`Filler ${LANES}b`).should('exist')
    viewport().its('0.scrollTop').should('eq', 0)
    // The last lane starts below the fold: reaching it takes a scroll.
    viewport().then(($v) => {
      laneHeader(`Lane ${LANES}`).then(($h) => {
        expect($h[0].getBoundingClientRect().top).to.be.greaterThan($v[0].getBoundingClientRect().bottom)
      })
    })
  })

  const laneOf = (featureId: string) =>
    cy.then(() => cy.request(`/api/v1/features/${featureId}`)).its('body.swimlane_id')

  it('scrolls a board feature down from the bottom-left corner, beside the tray, into the last lane', () => {
    grab(() => cardTitle('Alpha'), { scrollBehavior: false })
    glideToBottomCorner('left')
    cy.get('[role="region"][aria-label="Feature actions"]').should('not.exist')
    scrolledToBottom()
    glideOnto(() => laneHeader(`Lane ${LANES}`))
    laneHeader(`Lane ${LANES}`).should('have.class', 'ring-blue-300')
    release()
    cy.wait('@moveFeature')
    laneOf(alpha).should('eq', lastLane)
  })

  it('scrolls a backlog feature down over the sprint cells, which refuse it, into the last lane', () => {
    grab(() => cy.get('[data-testid="backlog-list"]').contains<HTMLElement>('From backlog'), { scrollBehavior: false })
    glideToBottomCorner('right')
    scrolledToBottom()
    glideOnto(() => laneHeader(`Lane ${LANES}`))
    laneHeader(`Lane ${LANES}`).should('have.class', 'ring-blue-300')
    release()
    cy.wait('@moveFeature')
    cy.then(() => cy.request(`/api/v1/projects/${projectId}/features`))
      .its('body')
      .then((features: { title: string; swimlane_id: string | null }[]) => {
        expect(features.find((f) => f.title === 'From backlog')?.swimlane_id).to.eq(lastLane)
      })
  })
})
