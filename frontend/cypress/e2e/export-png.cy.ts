import { expectLatestRender, exportAndClose, spyOnDownloads } from '../support/exportPreview'

describe('PNG export modal', () => {
  let projectId: string
  let piId: string

  beforeEach(() => {
    cy.resetDb()
    cy.login()
    cy.request('POST', '/api/v1/projects/', { name: 'PNG Export Test' }).then((res) => {
      projectId = res.body.system_id
    })
  })

  function setupPI() {
    cy.request('POST', `/api/v1/projects/${projectId}/pis`, {
      name: 'Export PI',
      state: 'draft',
    }).then((res) => {
      piId = res.body.system_id

      // Create a swimline and place a PBI so the PNG has content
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

  // Clicked through, the way a user arrives: the spec does not hold the ids a
  // cy.visit() of the board URL would need.
  function goToBoard() {
    cy.openProject('PNG Export Test')
    cy.openPI('Export PI')
  }

  it('opens the export modal when clicking Export PNG', () => {
    setupPI()
    goToBoard()
    cy.openExport('PNG image')
    cy.contains('Export PNG').should('be.visible')  // modal title
    cy.get('#export-pi-effort').should('not.be.checked')
    cy.get('#export-sprint-effort').should('not.be.checked')
    cy.get('#export-swimlane-effort').should('not.be.checked')
    cy.get('#export-events').should('not.be.checked')
    cy.get('#export-swimlane-center').should('not.be.checked')
    cy.get('#export-date').should('not.be.checked')
    // Event lines belong to the timeline: offered only once Events is on.
    cy.get('#export-event-lines').should('be.disabled')
  })

  it('sends correct query params when options are toggled', () => {
    setupPI()
    goToBoard()
    spyOnDownloads()

    cy.intercept('GET', '/api/v1/pis/*/export/png*').as('pngExport')

    cy.openExport('PNG image')
    cy.get('#export-events').click({ force: true })
    cy.get('#export-sprint-effort').click({ force: true })
    // On by default, like the board's "Show event lines".
    cy.get('#export-event-lines').should('be.checked').click({ force: true })

    expectLatestRender('pngExport', (url) => {
      expect(url).to.include('show_events=true')
      expect(url).to.include('show_event_lines=false')
      expect(url).to.include('show_sprint_effort=true')
      expect(url).to.include('show_pi_effort=false')
    })
    exportAndClose()
  })

  it('exports the PBI list layout with split-by-swimline and show-id', () => {
    setupPI()
    goToBoard()
    spyOnDownloads()

    cy.intercept('GET', '/api/v1/pis/*/export/png*').as('pngExport')

    cy.openExport('PNG image')
    // Switch to the PBI list layout and enable its options
    cy.get('#export-layout-list').click({ force: true })
    cy.get('#export-split-swimline').click({ force: true })
    cy.get('#export-show-id').click({ force: true })
    // the Roadmap section folds in the list layout
    cy.get('#export-swimlane-effort').should('not.exist')
    cy.contains('[role="dialog"]', 'Not used by PBI list').should('be.visible')

    expectLatestRender('pngExport', (url) => {
      expect(url).to.include('layout=list')
      expect(url).to.include('split_by_swimline=true')
      expect(url).to.include('show_id=true')
    })
    exportAndClose()
  })

  it('persists toggle settings across modal re-opens', () => {
    setupPI()
    goToBoard()
    spyOnDownloads()

    cy.intercept('GET', '/api/v1/pis/*/export/png*').as('pngExport')

    // First export: enable PI effort and export date
    cy.openExport('PNG image')
    cy.get('#export-pi-effort').click({ force: true })
    cy.get('#export-date').click({ force: true })
    exportAndClose()

    // Re-open modal and verify settings were saved
    cy.openExport('PNG image')
    cy.get('#export-pi-effort').should('be.checked')
    cy.get('#export-date').should('be.checked')
    cy.get('#export-events').should('not.be.checked')
  })

  it('exports the forecast, opened from the forecast modal', () => {
    setupPI()
    goToBoard()
    spyOnDownloads()

    cy.intercept('GET', '/api/v1/pis/*/export/png*').as('pngExport')

    cy.openExport('PI forecast…')
    cy.get('[role="dialog"]').contains('button', /^Export PNG…$/).click()

    // The forecast modal hands over to the export dialog, on the Forecast layout.
    cy.contains('[role="dialog"]', 'forecast vs plan').should('not.exist')
    cy.get('#export-layout-forecast').should('be.checked')
    cy.get('#export-pi-effort').should('be.disabled')
    cy.get('#export-provenance').should('be.checked')
    cy.get('#export-forecast-summary').click({ force: true })

    expectLatestRender('pngExport', (url) => {
      expect(url).to.include('layout=forecast')
      expect(url).to.include('show_forecast_summary=true')
      expect(url).to.include('show_provenance=true')
    })
    exportAndClose()
  })

  it('Cancel closes the modal without triggering a download', () => {
    setupPI()
    goToBoard()
    spyOnDownloads()

    cy.intercept('GET', '/api/v1/pis/*/export/png*').as('pngExport')

    cy.openExport('PNG image')
    // Let the preview render first, so Cancel is not just beating it to the punch.
    expectLatestRender('pngExport', (url) => expect(url).to.include('layout=roadmap'))
    cy.contains('button', 'Cancel').click()

    // Modal should be gone
    cy.get('#export-pi-effort').should('not.exist')

    // Nothing downloaded
    cy.get('@download').should('not.have.been.called')
  })
})
