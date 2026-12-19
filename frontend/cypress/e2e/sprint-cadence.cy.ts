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

