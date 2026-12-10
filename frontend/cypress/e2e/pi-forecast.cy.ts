/**
 * The PI forecast modal and the saved PI plan (spec/pi-plan-baseline.md).
 *
 * The journey: a PI is planned on the board and opened through Toolbox › PI
 * forecast… while still a draft (live values); starting it saves the plan; an
 * absence lowers the live Available, which the Forecast block shows as a change
 * since the save; a CSV import completes a story, which fills Done and dates the
 * import. Setup is over the API; the reading is done in the modal.
 *
 * Every sprint is in 2025, so all of them are closed whatever day the suite runs:
 * the Done block is filled and the figures never depend on today.
 */

const PROJECT = 'Forecast Portal'
const PI = 'PI 25'

/** Monday 6 January 2025 plus `weeks`, as YYYY-MM-DD. */
const forecastMonday = (weeks: number, plusDays = 0): string =>
  new Date(Date.UTC(2025, 0, 6 + weeks * 7 + plusDays)).toISOString().slice(0, 10)

function seedPIForecast() {
  cy.request('POST', '/api/v1/teams', { name: 'Planners' }).then((teamRes) => {
    const teamId = teamRes.body.system_id
    cy.wrap(teamId).as('teamId')
    cy.request('POST', `/api/v1/teams/${teamId}/members`, {
      name: 'Marta Lindqvist', pattern: { effective_from: '2025-01-01' },
    })
    cy.request('POST', '/api/v1/projects/', { name: PROJECT }).then((projectRes) => {
      const pid = projectRes.body.system_id
      cy.wrap(pid).as('projectId')
      cy.request('POST', `/api/v1/teams/${teamId}/projects`, {
        project_id: pid, available_source: 'factor', units_per_pd: 1,
      })
      cy.request('POST', `/api/v1/projects/${pid}/edit-lock/acquire`)
      cy.request('POST', `/api/v1/projects/${pid}/states/`, {
        item_type: 'story', value: 'Done', category: 'done',
      })
      cy.request('POST', `/api/v1/projects/${pid}/pis`, { name: PI, start_date: forecastMonday(0) }).then((piRes) => {
        const piId = piRes.body.system_id
        cy.wrap(piId).as('piId')
        // Five two-week sprints, back to back: one member gives 10 PD in each.
        cy.request('GET', `/api/v1/pis/${piId}/sprints`).then((sprintRes) => {
          for (const sprint of sprintRes.body as { system_id: string; sprint_index: number }[]) {
            const weeks = sprint.sprint_index * 2
            cy.request('PATCH', `/api/v1/sprints/${sprint.system_id}`, {
              start_date: forecastMonday(weeks), end_date: forecastMonday(weeks, 11),
            })
          }
        })
        cy.request('POST', `/api/v1/pis/${piId}/swimlines`, { name: 'Lane' }).then((laneRes) => {
          cy.request('POST', `/api/v1/projects/${pid}/features`, { title: 'Checkout', id: 100 }).then((featureRes) => {
            const feature = featureRes.body.system_id
            cy.request('PATCH', `/api/v1/features/${feature}`, {
              location: 'pi', pi_id: piId, swimlane_id: laneRes.body.system_id,
            })
            const story = (title: string, id: number, effort: number, sprintIndex: number) =>
              cy.request('POST', `/api/v1/projects/${pid}/pbis`, {
                title, id, effort, parent_feature_system_id: feature,
              }).then((pbiRes) => {
                cy.request('POST', `/api/v1/pbis/${pbiRes.body.system_id}/place`, { sprint_index: sprintIndex })
              })
            story('Pay by card', 101, 5, 0)
            story('Refunds', 102, 3, 1)
          })
        })
      })
      cy.request('POST', `/api/v1/projects/${pid}/edit-lock/release`)
    })
  })
}

/** Run `body` holding the project's edit lock, as the app's writes require. */
function withLock(body: (projectId: string) => void) {
  cy.get<string>('@projectId').then((pid) => {
    cy.request('POST', `/api/v1/projects/${pid}/edit-lock/acquire`)
    body(pid)
    cy.request('POST', `/api/v1/projects/${pid}/edit-lock/release`)
  })
}

function openForecast() {
  cy.openExport('PI forecast…')
  cy.get('[role="dialog"]').should('contain', `${PI}: forecast vs plan`)
  cy.get('[role="dialog"] table').should('be.visible')
}

function closeForecast() {
  cy.get('[role="dialog"]').find('button[aria-label="Close"]').click()
  cy.get('[role="dialog"]').should('not.exist')
}

/** A block of the table, by its title: Forecast, PI Planning or Done. */
const block = (title: string) =>
  cy.get('[role="dialog"] tbody').filter(
    (_, el) => el.querySelector('th[scope="rowgroup"]')?.textContent?.startsWith(title) ?? false,
  )

/** The first sprint's cell in a row of a block. */
const firstCell = (title: string, row: RegExp) => block(title).contains('tr', row).find('td').first()

describe('PI forecast', () => {
  beforeEach(() => {
    cy.resetDb()
    cy.login()
    seedPIForecast()
    cy.openProject(PROJECT)
    cy.openPI(PI)
  })

  it('shows a draft live, saves the plan when the PI starts, and shows what changed since', () => {
    openForecast()
    block('PI Planning').should('contain', 'Live · saved when the PI starts')
    firstCell('PI Planning', /^Plan \[/).should('have.text', '5')
    block('PI Planning').contains('tr', /^Plan \[/).find('td').eq(1).should('have.text', '3')
    firstCell('Forecast', /^Available \[PD\]/).should('have.text', '10.0')
    closeForecast()

    withLock(() => {
      cy.get<string>('@piId').then((piId) => cy.request('PATCH', `/api/v1/pis/${piId}`, { state: 'in_progress' }))
    })

    // A week off in the first sprint: 5 PD fewer than when the plan was saved.
    cy.get<string>('@teamId').then((teamId) => {
      cy.request('GET', `/api/v1/teams/${teamId}/members`).then((members) => {
        cy.request('POST', `/api/v1/teams/${teamId}/absences`, {
          member_ids: [members.body[0].system_id],
          label: 'Holiday', kind: 'range', start_date: forecastMonday(0), end_date: forecastMonday(0, 4),
        })
      })
    })

    openForecast()
    block('PI Planning').should('contain', 'PI started')
    firstCell('PI Planning', /^Available \[PD\]/).should('have.text', '10.0')
    firstCell('Forecast', /^Available \[PD\]/).should('have.text', '5.0−5.0')

    // The save took a snapshot, which the snapshots list labels and keeps.
    cy.get<string>('@projectId').then((pid) => {
      cy.request('GET', `/api/v1/projects/${pid}/snapshots/`).its('body').should((snapshots) => {
        expect(snapshots.map((s: { pi_plan_of: string | null }) => s.pi_plan_of)).to.deep.equal([PI])
      })
    })
  })

  it('fills Done from a CSV import, and dates it', () => {
    openForecast()
    block('Done').should('contain', 'no CSV import yet')
    firstCell('Done', /^Achieved \[/).should('have.text', '0')
    closeForecast()

    withLock((pid) => {
      cy.request('POST', `/api/v1/projects/${pid}/import/csv`, {
        has_state_column: true,
        has_completion_columns: true,
        rows: [
          { row_number: 1, item_type: 'feature', user_id: 100, title: 'Checkout' },
          {
            row_number: 2, item_type: 'story', user_id: 101, title: 'Pay by card', effort: 5,
            parent_id: 100, state: 'Done', completed_on: forecastMonday(0, 2),
          },
          { row_number: 3, item_type: 'story', user_id: 102, title: 'Refunds', effort: 3, parent_id: 100, state: '' },
        ],
      })
    })

    openForecast()
    firstCell('Done', /^Achieved \[/).should('have.text', '5')
    // Not flagged Committed in the file: all of it is uncommitted.
    firstCell('Done', /^Uncommitted \[/).should('have.text', '5')
    block('Done').should('contain', 'last CSV import')
  })
})
