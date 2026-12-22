/**
 * Where a real pointer drop lands on the PI board. The rules live in
 * src/utils/boardDrop.ts and are unit-tested there; this spec proves the board's
 * collision resolves them from actual geometry: the target under the pointer,
 * never the nearest centre, and only targets the dragged item can take.
 */

import { centre, glideOnto, glideTo, grab, release } from '../support/drag'
import { cardTitle } from '../support/cards'

/**
 * Press on *handle*, bring the pointer to the centre of *target*, run *whileOver*
 * there, release. The pointer decides the drop, so it goes straight to the target;
 * support/drag.ts paces the moves so dnd-kit sees each one.
 */
function drag(
  handle: () => Cypress.Chainable<JQuery<HTMLElement>>,
  target: () => Cypress.Chainable<JQuery<HTMLElement>>,
  whileOver?: () => void,
) {
  grab(handle, { scrollBehavior: false })
  glideOnto(target)
  whileOver?.()
  release()
}

const laneHeader = (name: string) => cy.contains('span', name).parent()
const featureCard = cardTitle

describe('Drops on the PI board', () => {
  let piId = ''
  let laneA = ''
  let laneB = ''
  let alpha = ''
  let beta = ''

  beforeEach(() => {
    // Tall enough that the whole board is on screen: nothing scrolls under a
    // measured pointer position.
    cy.viewport(1280, 1100)
    cy.resetDb()
    cy.login()
    cy.request('POST', '/api/v1/projects/', { name: 'Drop Test' }).then((p) => {
      const projectId = p.body.system_id
      cy.request('POST', `/api/v1/projects/${projectId}/pis`, { name: 'Q1-2026' }).then((pi) => {
        piId = pi.body.system_id
        cy.request('POST', `/api/v1/pis/${piId}/swimlines`, { name: 'Lane A' }).then((r) => { laneA = r.body.system_id })
        cy.request('POST', `/api/v1/pis/${piId}/swimlines`, { name: 'Lane B' }).then((r) => { laneB = r.body.system_id })
      })
      // Two features per lane make the lanes tall, the way a planned board is.
      const place = (title: string, lane: () => string, keep?: (id: string) => void) =>
        cy.request('POST', `/api/v1/projects/${projectId}/features`, { title }).then((f) => {
          keep?.(f.body.system_id)
          cy.request('PATCH', `/api/v1/features/${f.body.system_id}`, { location: 'pi', pi_id: piId, swimlane_id: lane() })
        })
      place('Alpha', () => laneA, (id) => { alpha = id })
      place('Alpha two', () => laneA)
      place('Beta', () => laneB, (id) => { beta = id })
      place('Beta two', () => laneB)
    })
    cy.intercept('PATCH', '/api/v1/features/*').as('moveFeature')
    cy.intercept('POST', '/api/v1/swimlines/*/reorder').as('reorder')
    cy.openProject('Drop Test')
    cy.enterEditMode()
    cy.openPI('Q1-2026')
    featureCard('Beta two').should('exist')
  })

  const laneOf = (featureId: string) =>
    cy.then(() => cy.request(`/api/v1/features/${featureId}`)).its('body.swimlane_id')

  /** Wait for the move a drop makes, so the API is read after it. */
  const featureMoved = () => cy.wait('@moveFeature')

  it('reorders swimlanes by dragging a lane onto another', () => {
    drag(
      () => laneHeader('Lane B').find('button[aria-label="Drag to reorder swimlane"]'),
      () => laneHeader('Lane A'),
      // dnd-kit measures the lanes a frame or so into the drag; Lane A sliding
      // aside for Lane B is the sign it has, and that the drop will land.
      // (Every lane carries a zero transform while a lane is dragged; Lane A's
      // moves down by Lane B's height.)
      () => laneHeader('Lane A').parent().should('have.attr', 'style').and('match', /translate3d\(0px, [1-9]/),
    )
    cy.wait('@reorder')
    cy.then(() => cy.request(`/api/v1/pis/${piId}/swimlines`))
      .its('body')
      .then((lanes: { name: string }[]) => expect(lanes.map((l) => l.name)).to.deep.eq(['Lane B', 'Lane A']))
  })

  it('lights no sprint cell under a dragged feature, and leaves it where it was', () => {
    const cell = () => cy.get(`[data-testid="sprintcell:${laneB}:${beta}:1"]`)
    // Aim so the drag preview's centre lands on the cell as well as the pointer:
    // a centre-based collision measures from the preview, and then reports the
    // cell — which is how a feature drag once lit sprint cells up.
    grab(() => featureCard('Alpha'), { scrollBehavior: false }).then((pointer) => {
      cy.get('div.cursor-grabbing').contains('Alpha').then(($preview) => {
        const preview = centre($preview[0])
        cell().then(($cell) => {
          const to = centre($cell[0])
          glideTo({ x: to.x + pointer.x - preview.x, y: to.y + pointer.y - preview.y })
        })
      })
    })
    // Let dnd-kit resolve the pointer's position before looking.
    cy.wait(150)
    cell().should('not.contain', 'Drop group here').and('not.have.attr', 'data-drop-over')
    release()
    cy.wait(50)
    cy.get('@moveFeature.all').should('have.length', 0)
    laneOf(alpha).should('eq', laneA)
  })

  it("moves a feature dropped on another lane's feature", () => {
    drag(() => featureCard('Alpha'), () => featureCard('Beta'))
    featureMoved()
    laneOf(alpha).should('eq', laneB)
  })

  it("moves a feature dropped on a collapsed lane's header", () => {
    laneHeader('Lane B').find('button[aria-label="Collapse swimlane"]').click()
    featureCard('Beta').should('not.exist')
    drag(() => featureCard('Alpha'), () => laneHeader('Lane B'))
    featureMoved()
    laneOf(alpha).should('eq', laneB)
  })
})
