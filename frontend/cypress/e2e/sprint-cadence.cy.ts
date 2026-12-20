import { glideOnto, glideToTray, grab, release } from '../support/drag'
import { exportAndClose, spyOnDownloads } from '../support/exportPreview'

/**
 * A project's sprints per PI (plan-sprint-cadence.md, step 4): set on the project,
 * prefilled in New PI, and the board has that many columns — the last one as
 * usable as any other.
 */
describe('Sprints per PI', () => {
  beforeEach(() => {
    cy.resetDb()
    cy.login()
    cy.request('POST', '/api/v1/projects/', { name: 'Quarterly' })
    cy.visit('/')
  })

  it('a six-sprint project gets six-sprint PIs, and a group can go in Sprint 6', () => {
    cy.projectAction('Quarterly', 'Edit')
    cy.get('[role="dialog"]').within(() => {
      cy.get('#edit-proj-sprints').should('have.value', '5').clear().type('6')
      cy.contains('button', /^Save$/).click()
    })
    cy.get('[role="dialog"]').should('not.exist')

    cy.openProject('Quarterly')
    cy.enterEditMode()
    cy.contains('button', /\+ new pi/i).click()
    cy.get('[role="dialog"]').within(() => {
      cy.get('input[name="name"]').type('Q3-2027')
      cy.get('#pi-sprints').should('have.value', '6')
      cy.contains('button', /^Create PI$/).click()
    })
    cy.get('[role="dialog"]').should('not.exist')

    // A swimlane and a feature in it, over the API: the journey under test is the
    // sprint count, not lane or feature creation.
    cy.request('GET', '/api/v1/projects/').then((projects) => {
      const project = projects.body.find((p: { name: string }) => p.name === 'Quarterly')
      cy.request('GET', `/api/v1/projects/${project.system_id}/pis`).then((pis) => {
        const pi = pis.body[0]
        expect(pi.sprint_count).to.eq(6)
        cy.request('POST', `/api/v1/pis/${pi.system_id}/swimlines`, { name: 'Team A' }).then((lane) => {
          cy.request('POST', `/api/v1/projects/${project.system_id}/features`, { title: 'Billing' }).then((f) => {
            cy.request('PATCH', `/api/v1/features/${f.body.system_id}`, { swimlane_id: lane.body.system_id })
            cy.request('POST', `/api/v1/projects/${project.system_id}/pbis`, {
              title: 'Invoices', parent_feature_system_id: f.body.system_id, item_type: 'story',
            })
            cy.wrap({ laneId: lane.body.system_id, featureId: f.body.system_id }).as('ids')
          })
        })
      })
    })

    cy.openPI('Q3-2027')
    cy.contains('Sprint 6').should('be.visible')
    cy.contains('Sprint 7').should('not.exist')

    cy.get('button[title="Select PBIs to group"]').first().click({ force: true })
    cy.get('[aria-label="Select Invoices"]').check()
    cy.contains('button', /^\+ Group \d+ PBI/).click()
    cy.get('[role="dialog"]').within(() => {
      cy.get('#group-name').type('Late work')
      cy.get('#group-sprint').select('Sprint 6')
      cy.get('#group-sprint option').should('have.length', 6)
      cy.get('button[type="submit"]').click()
    })

    cy.get<{ laneId: string; featureId: string }>('@ids').then(({ laneId, featureId }) => {
      cy.get(`[data-testid="sprintcell:${laneId}:${featureId}:5"]`).should('contain', 'Late work')
    })
  })
  it('a two-week sprint length dates a new PI’s sprints and its end', () => {
    cy.projectAction('Quarterly', 'Edit')
    cy.get('[role="dialog"]').within(() => {
      cy.get('#edit-proj-sprints').clear().type('3')
      cy.get('#edit-proj-sprint-length').select('2 weeks')
      cy.contains('button', /^Save$/).click()
    })
    cy.get('[role="dialog"]').should('not.exist')

    cy.openProject('Quarterly')
    cy.enterEditMode()
    cy.contains('button', /\+ new pi/i).click()
    cy.get('[role="dialog"]').within(() => {
      cy.get('input[name="name"]').type('Q1-2027')
      cy.get('#pi-start').type('04.01.2027').blur()
      cy.get('[aria-label="Sprint dates"] li').should('have.length', 3)
        .last().should('contain', '01.02.2027 – 14.02.2027')
      cy.contains('The PI will end on 14.02.2027, with its last sprint.')
      cy.contains('button', /^Create PI$/).click()
    })
    cy.get('[role="dialog"]').should('not.exist')
    cy.contains('li', 'Q1-2027').should('contain', '14.02.2027')

    cy.openPI('Q1-2027')
    cy.contains('04.01.2027 – 17.01.2027').should('be.visible')
    cy.contains('01.02.2027 – 14.02.2027').should('be.visible')
  })
  it('a project that says Quarter says it in the planner, and the routes still say pis', () => {
    cy.projectAction('Quarterly', 'Edit')
    cy.get('[role="dialog"]').within(() => {
      cy.get('#edit-proj-term').select('Quarter / Quarters')
      cy.contains('label', 'Sprints per Quarter')
      cy.contains('button', /^Save$/).click()
    })
    cy.get('[role="dialog"]').should('not.exist')

    cy.openProject('Quarterly')
    cy.contains('No quarters yet')
    cy.enterEditMode()
    cy.contains('button', /^\+ New Quarter$/).click()
    cy.get('[role="dialog"]').within(() => {
      cy.contains('h2', 'New Quarter')
      cy.get('input[name="name"]').type('Q1-2027')
      cy.contains('button', /^Create Quarter$/).click()
    })
    cy.contains('li', 'Q1-2027').contains('button', /^Start Quarter$/)

    cy.openPI('Q1-2027')
    cy.location('pathname').should('match', /\/pis\//)
    cy.contains('Quarter capacity')
    cy.contains('button', 'Toolbox').click()
    cy.contains('[role="menuitem"]', 'Quarter forecast…')
  })
})

/**
 * Two journeys across the cadence (plan-test-cadence.md §3.3): a Quarter project
 * from creation to a group left unscheduled by a shorter Quarter, and a 26-sprint
 * increment used at its far end.
 */
describe('Planning cadence, end to end', () => {
  const dialog = () => cy.get('[role="dialog"]')
  const cell = (laneId: string, featureId: string, index: number) =>
    cy.get(`[data-testid="sprintcell:${laneId}:${featureId}:${index}"]`)

  /** Drag *handle* onto *target* once the drag is live; support/drag.ts paces it. */
  function dragOnto(
    handle: () => Cypress.Chainable<JQuery<HTMLElement>>,
    target: () => Cypress.Chainable<JQuery<HTMLElement>>,
    hovered: string,
    viaBottom = false,
  ) {
    grab(handle)
    if (viaBottom) glideToTray()
    glideOnto(target)
    target().should('have.class', hovered)
    release()
  }

  beforeEach(() => {
    cy.resetDb()
    cy.login()
    cy.visit('/')
  })

  it('E1: a Quarter project, from creation to a group a shorter Quarter cannot hold', () => {
    cy.contains('button', /new project/i).click()
    dialog().within(() => {
      cy.get('#proj-name').type('Quarterly')
      cy.get('#proj-sprints').clear().type('6')
      cy.get('#proj-sprint-length').select('2 weeks')
      cy.get('#proj-term').select('Quarter / Quarters')
      cy.contains('button', /^Create Project$/).click()
    })
    dialog().should('not.exist')

    cy.openProject('Quarterly')
    cy.enterEditMode()
    cy.contains('button', /^\+ New Quarter$/).click()
    dialog().within(() => {
      cy.get('input[name="name"]').type('Q1-2027')
      cy.get('#pi-sprints').should('have.value', '6')
      cy.get('#pi-start').type('04.01.2027').blur()
      cy.get('[aria-label="Sprint dates"] li').should('have.length', 6)
      cy.contains('button', /^Create Quarter$/).click()
    })
    dialog().should('not.exist')

    // The rest of the board over the API: a lane, a feature with one story, and a
    // 5-sprint Quarter to move it to. The journey is the cadence, not their creation.
    cy.request('GET', '/api/v1/projects/').then((projects) => {
      const pid = projects.body.find((p: { name: string }) => p.name === 'Quarterly').system_id
      cy.request('POST', `/api/v1/projects/${pid}/pis`, { name: 'Q2-2027', sprint_count: 5 }).then((q2) => {
        cy.request('POST', `/api/v1/pis/${q2.body.system_id}/swimlines`, { name: 'Team A' })
      })
      cy.request('GET', `/api/v1/projects/${pid}/pis`).then((pis) => {
        const q1 = pis.body.find((pi: { name: string }) => pi.name === 'Q1-2027')
        cy.request('POST', `/api/v1/pis/${q1.system_id}/swimlines`, { name: 'Team A' }).then((lane) => {
          cy.request('POST', `/api/v1/projects/${pid}/features`, { title: 'Billing' }).then((f) => {
            cy.request('PATCH', `/api/v1/features/${f.body.system_id}`, { swimlane_id: lane.body.system_id })
            cy.request('POST', `/api/v1/projects/${pid}/pbis`, {
              title: 'Invoices', parent_feature_system_id: f.body.system_id, item_type: 'story',
            })
            cy.wrap({ laneId: lane.body.system_id, featureId: f.body.system_id }).as('ids')
          })
        })
      })
    })

    cy.openPI('Q1-2027')
    cy.contains('04.01.2027 – 17.01.2027').should('be.visible')
    cy.contains('15.03.2027 – 28.03.2027').should('exist')  // Sprint 6

    cy.get('button[title="Select PBIs to group"]').first().click({ force: true })
    cy.get('[aria-label="Select Invoices"]').check()
    cy.contains('button', /^\+ Group \d+ PBI/).click()
    dialog().within(() => {
      cy.get('#group-name').type('Late work')
      cy.get('#group-sprint').select('Sprint 6')
      cy.get('button[type="submit"]').click()
    })
    dialog().should('not.exist')

    // The card holds the feature's only story, so Next Quarter… moves the whole
    // feature, groups and all, into a Quarter with no Sprint 6.
    cy.get<{ laneId: string; featureId: string }>('@ids').then(({ laneId, featureId }) => {
      cell(laneId, featureId, 5).should('contain', 'Late work')
      dragOnto(() => cell(laneId, featureId, 5).contains('Late work'), () => cy.get('[data-tray-target="nextpi"]'), 'border-solid', true)
    })
    dialog().within(() => {
      cy.contains('Move to Quarter')
      cy.get('#split-target-pi').select('Q2-2027')
      cy.get('#split-target-swimline').select('Team A')
      cy.contains('button', /^Move 1 PBI$/).click()
    })
    cy.contains('1 group was past the last sprint of its new quarter and is now unscheduled: “Late work” (was Sprint 6).')
      .should('be.visible')

    cy.openPI('Q2-2027')
    cy.contains('Sprint 6').should('not.exist')
    cy.get('[aria-label="Not in a sprint"]').should('contain', 'Late work')
  })

  it('E3: a 26-sprint increment scrolls to Sprint 26, takes a group there, and exports', () => {
    cy.request('POST', '/api/v1/projects/', { name: 'Semester', sprints_per_increment: 26 }).then((p) => {
      const pid = p.body.system_id
      cy.request('POST', `/api/v1/projects/${pid}/pis`, { name: 'H1-2027' }).then((pi) => {
        expect(pi.body.sprint_count).to.eq(26)
        cy.request('POST', `/api/v1/pis/${pi.body.system_id}/swimlines`, { name: 'Team A' }).then((lane) => {
          cy.request('POST', `/api/v1/projects/${pid}/features`, { title: 'Billing' }).then((f) => {
            cy.request('PATCH', `/api/v1/features/${f.body.system_id}`, { swimlane_id: lane.body.system_id })
            cy.request('POST', `/api/v1/projects/${pid}/pbis`, {
              title: 'Invoices', effort: 3, parent_feature_system_id: f.body.system_id,
            }).then((story) => {
              cy.request('POST', `/api/v1/pbis/${story.body.system_id}/place`, { sprint_index: 24 }).then((placed) => {
                cy.wrap({ laneId: lane.body.system_id, featureId: f.body.system_id, groupId: placed.body.group.system_id }).as('ids')
              })
            })
          })
        })
      })
    })
    cy.intercept('PATCH', '/api/v1/groups/*').as('moveGroup')

    cy.openProject('Semester')
    cy.enterEditMode()
    cy.openPI('H1-2027')
    cy.contains('Sprint 26').should('exist')
    cy.get('[data-board-viewport]').scrollTo('right')
    cy.contains('Sprint 26').should('be.visible')

    cy.get<{ laneId: string; featureId: string; groupId: string }>('@ids').then(({ laneId, featureId, groupId }) => {
      dragOnto(() => cell(laneId, featureId, 24).contains('Invoices'), () => cell(laneId, featureId, 25), 'ring-blue-200')
      cy.wait('@moveGroup')
      cell(laneId, featureId, 25).should('contain', 'Invoices')
      cy.request(`/api/v1/groups/${groupId}`).its('body.sprint_index').should('eq', 25)
    })

    spyOnDownloads()
    cy.intercept('GET', '/api/v1/pis/*/export/png*').as('pngExport')
    cy.openExport('PNG image')
    cy.wait('@pngExport').its('response.statusCode').should('eq', 200)
    exportAndClose()
  })
})
