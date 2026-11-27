import { expectLatestRender, exportAndClose, spyOnDownloads } from '../support/exportPreview'

describe('Reports export modal', () => {
  let projectId: string
  let piId: string

  beforeEach(() => {
    cy.resetDb()
    cy.login()
    cy.request('POST', '/api/v1/projects/', { name: 'Report Export Test' }).then((res) => {
      projectId = res.body.system_id
    })
  })

  function setupPI() {
    cy.request('POST', `/api/v1/projects/${projectId}/pis`, {
      name: 'Report PI',
      state: 'draft',
    }).then((res) => {
      piId = res.body.system_id

      cy.request('POST', `/api/v1/pis/${piId}/swimlines`, { name: 'Team Alpha' }).then((slRes) => {
        const slId = slRes.body.system_id
        cy.request('POST', `/api/v1/projects/${projectId}/features`, {
          title: 'Feature A',
        }).then((fRes) => {
          const fId = fRes.body.system_id
          cy.request('PATCH', `/api/v1/features/${fId}`, {
            location: 'pi',
            pi_id: piId,
            swimlane_id: slId,
          })
          cy.request('POST', `/api/v1/projects/${projectId}/pbis`, {
            title: 'Story 1',
            effort: 5,
            parent_feature_system_id: fId,
          }).then((pbiRes) => {
            cy.request('POST', `/api/v1/pbis/${pbiRes.body.system_id}/place`, {
              sprint_index: 0,
            })
          })
        })
      })
    })
  }

  // No URL routing: the active project and PI live in uiStore, so navigation
  // is clicked through and there is nothing in the URL to assert on.
  function goToBoard() {
    cy.openProject('Report Export Test')
    cy.openPI('Report PI')
  }

  it('opens the reports modal with default selections', () => {
    setupPI()
    goToBoard()
    cy.contains('button', 'Reports').click()
    cy.contains('Export report').should('be.visible') // modal title
    cy.get('#report-type-readiness').should('be.checked')
    cy.get('#report-type-readout').should('not.be.checked')
    cy.get('#report-type-breakdown').should('not.be.checked')
    cy.get('#report-type-team').should('not.be.checked')
    cy.get('#report-fmt-markdown').should('be.checked')
    cy.get('#report-fmt-pdf').should('not.be.checked')
    cy.get('#report-show-ids').should('be.checked')
    // The breakdown-only toggles stay hidden until that report is selected.
    cy.get('#report-show-states').should('not.exist')
    cy.get('#report-include-unplaced').should('not.exist')
  })

  it('sends correct query params for a sprint breakdown with states and unplaced off', () => {
    setupPI()
    goToBoard()
    spyOnDownloads()

    cy.intercept('GET', '/api/v1/pis/*/report*').as('report')

    cy.contains('button', 'Reports').click()
    cy.get('#report-type-breakdown').click({ force: true })
    cy.get('#report-show-states').should('be.checked').click({ force: true }) // turn off
    cy.get('#report-include-unplaced').should('be.checked').click({ force: true }) // turn off

    expectLatestRender('report', (url) => {
      expect(url).to.include('report_type=breakdown')
      expect(url).to.include('fmt=markdown')
      expect(url).to.include('show_ids=true')
      expect(url).to.include('show_states=false')
      expect(url).to.include('include_unplaced=false')
    })
    exportAndClose()
  })

  it('sends correct query params for a readout PDF with IDs hidden', () => {
    setupPI()
    goToBoard()
    spyOnDownloads()

    cy.intercept('GET', '/api/v1/pis/*/report*').as('report')

    cy.contains('button', 'Reports').click()
    cy.get('#report-type-readout').click({ force: true })
    cy.get('#report-fmt-pdf').click({ force: true })
    cy.get('#report-show-ids').click({ force: true }) // turn off

    expectLatestRender('report', (url) => {
      expect(url).to.include('report_type=readout')
      expect(url).to.include('fmt=pdf')
      expect(url).to.include('show_ids=false')
    })
    exportAndClose()
  })

  it('exports the Team report with absences shown only as "Absent"', () => {
    setupPI()
    // A dated first sprint, and a team serving the project with one member
    // whose absence carries a label the report must never print. Deferred with
    // cy.then: piId and projectId are only set once setupPI's chain has run.
    cy.then(() => cy.request(`/api/v1/pis/${piId}/sprints`)).then((res) => {
      const first = res.body.find((s: { sprint_index: number }) => s.sprint_index === 0)
      cy.request('PATCH', `/api/v1/sprints/${first.system_id}`, {
        start_date: '2026-10-05',
        end_date: '2026-10-16',
      })
    })
    cy.request('POST', '/api/v1/teams', { name: 'Report Crew' }).then((teamRes) => {
      const teamId = teamRes.body.system_id
      cy.request('POST', `/api/v1/teams/${teamId}/projects`, { project_id: projectId })
      cy.request('POST', `/api/v1/teams/${teamId}/members`, {
        name: 'Rita Report',
        pattern: { effective_from: '2026-01-01' },
      }).then((memberRes) => {
        cy.request('POST', `/api/v1/teams/${teamId}/absences`, {
          member_ids: [memberRes.body.system_id],
          kind: 'range',
          label: 'Private matter',
          start_date: '2026-10-07',
          end_date: '2026-10-08',
        })
      })
    })
    goToBoard()
    spyOnDownloads()

    cy.intercept('GET', '/api/v1/pis/*/report*').as('report')

    cy.contains('button', 'Reports').click()
    cy.get('#report-type-team').click({ force: true })
    cy.get('#report-show-ids').should('not.exist')

    expectLatestRender('report', (url, { response }) => {
      expect(url).to.include('report_type=team')
      expect(url).to.include('fmt=markdown')
      expect(response?.statusCode).to.eq(200)
      const body = String(response?.body)
      expect(body).to.include('Rita Report')
      expect(body).to.include('Absent: 2026-10-07 – 2026-10-08')
      expect(body).not.to.include('Private matter')
    })
    exportAndClose()
  })

  it('persists selections across modal re-opens', () => {
    setupPI()
    goToBoard()
    spyOnDownloads()

    cy.intercept('GET', '/api/v1/pis/*/report*').as('report')

    cy.contains('button', 'Reports').click()
    cy.get('#report-type-readout').click({ force: true })
    cy.get('#report-fmt-pdf').click({ force: true })
    exportAndClose()

    cy.contains('button', 'Reports').click()
    cy.get('#report-type-readout').should('be.checked')
    cy.get('#report-fmt-pdf').should('be.checked')
  })

  it('Cancel closes the modal without triggering a download', () => {
    setupPI()
    goToBoard()
    spyOnDownloads()

    cy.intercept('GET', '/api/v1/pis/*/report*').as('report')

    cy.contains('button', 'Reports').click()
    // Let the preview render first, so Cancel is not just beating it to the punch.
    expectLatestRender('report', (url) => expect(url).to.include('report_type=readiness'))
    cy.contains('button', 'Cancel').click()

    cy.get('#report-type-readiness').should('not.exist')
    cy.get('@download').should('not.have.been.called')
  })
})
