/**
 * The team's Achievement view (spec/team-achievement.md §5).
 *
 * The journey: a team serves a project whose "Done" State is declared done; a
 * story completed inside the first sprint shows up in that sprint's column, and
 * one completed before the calendar begins shows up in the footer, never in a
 * column. Setup is over the API; the reading is done in the view.
 */

const achievementTab = (name: string) => cy.get('nav[aria-label="Team views"]').contains('a', name)

function seedAchievement() {
  cy.request('POST', '/api/v1/teams', { name: 'Platform' }).then((teamRes) => {
    const teamId = teamRes.body.system_id
    cy.request('POST', `/api/v1/teams/${teamId}/members`, {
      name: 'Marta Lindqvist', pattern: { effective_from: '2026-01-01' },
    })
    cy.request('POST', '/api/v1/projects/', { name: 'ISK Portal' }).then((projectRes) => {
      const pid = projectRes.body.system_id
      cy.request('POST', `/api/v1/projects/${pid}/pis`, { name: 'Q2-2026', start_date: '2026-04-06' })
        .then((piRes) => {
          cy.wrap(piRes.body.system_id).as('piId')
          cy.request('GET', `/api/v1/pis/${piRes.body.system_id}/sprints`).then((sprintRes) => {
            const first = sprintRes.body.find((s: { sprint_index: number }) => s.sprint_index === 0)
            cy.request('PATCH', `/api/v1/sprints/${first.system_id}`, {
              start_date: '2026-04-06', end_date: '2026-04-17',
            })
          })
        })
      cy.request('POST', `/api/v1/teams/${teamId}/projects`, {
        project_id: pid, available_source: 'factor', units_per_pd: 1.5,
      })

      // Item writes need the project's edit lock; released again at the end.
      cy.request('POST', `/api/v1/projects/${pid}/edit-lock/acquire`)
      cy.request('POST', `/api/v1/projects/${pid}/states/`, {
        item_type: 'story', value: 'Done', category: 'done',
      }).then((stateRes) => {
        const done = stateRes.body.system_id
        cy.request('POST', `/api/v1/projects/${pid}/features`, { title: 'Checkout' }).then((featureRes) => {
          const story = (title: string, effort: number, completedOn: string) =>
            cy.request('POST', `/api/v1/projects/${pid}/pbis`, {
              title, effort, parent_feature_system_id: featureRes.body.system_id, state_id: done,
            }).then((pbiRes) => {
              cy.request('PATCH', `/api/v1/pbis/${pbiRes.body.system_id}`, { completed_on: completedOn })
            })
          story('Pay by card', 5, '2026-04-10')
          story('Legacy cleanup', 3, '2026-01-15')
        })
      })
      cy.request('POST', `/api/v1/projects/${pid}/edit-lock/release`)
    })
  })
}

describe('Team achievement', () => {
  beforeEach(() => {
    cy.resetDb()
    cy.login()
    seedAchievement()
    cy.openTeam('Platform')
    achievementTab('Achievement').click()
  })

  // The first column's figure in a row of ISK Portal's block.
  const firstCell = (row: RegExp) =>
    cy.get('tbody[aria-label="ISK Portal"]').contains('tr', row).find('td').first()

  it('counts a story in the sprint it was completed in', () => {
    cy.get('table[aria-label="Achievement per sprint"]').should('contain', 'Q2-2026.1')
    // Pay by card (5 pts, 10 April) only: Legacy cleanup was done before the calendar.
    firstCell(/^Velocity \[pts\]/).should('have.text', '5')
  })

  it('puts work completed before the calendar in the footer, not in a column', () => {
    cy.contains('[role="note"]', /^Outside the calendar/).should('contain', '3 pts')
    firstCell(/^Velocity \[pts\]/).should('not.have.text', '8')
  })
})

describe('Measured velocity', () => {
  beforeEach(() => {
    cy.resetDb()
    cy.login()
    seedAchievement()
    // Only closed sprints are measured: an open one is still accumulating.
    cy.get<string>('@piId').then((piId) => {
      cy.request('GET', '/api/v1/projects/').then((res) => {
        const pid = res.body.find((p: { name: string }) => p.name === 'ISK Portal').system_id
        cy.request('POST', `/api/v1/projects/${pid}/edit-lock/acquire`)
        cy.request('PATCH', `/api/v1/pis/${piId}`, { state: 'closed' })
        cy.request('POST', `/api/v1/projects/${pid}/edit-lock/release`)
      })
    })
    cy.openTeam('Platform')
    achievementTab('Projects').click()
  })

  it('suggests the measured factor, and fills it without saving', () => {
    cy.contains('li', 'ISK Portal').contains('button', /^Edit$/).click()
    cy.get('[role="dialog"]').within(() => {
      // 5 pts in the one closed, dated sprint, over 10 PD: ten 8 h days at focus 1.
      cy.get('[role="group"][aria-label="Measured velocity"]')
        .should('contain', '0.50 pts/PD')
        .and('contain', '(of 3 asked)')
      cy.contains('button', 'Use this value').click()
      cy.get('input[name="units_per_pd"]').should('have.value', '0.5')
    })

    // Filled, not saved: the assignment still holds the typed 1.5.
    cy.request('GET', '/api/v1/teams').then((teams) => {
      cy.request(`/api/v1/teams/${teams.body[0].system_id}/projects`).then((res) => {
        expect(res.body[0].units_per_pd).to.eq(1.5)
      })
    })
  })
})


/**
 * The forecast (spec/achievement-forecast.md): ten closed sprints across two PIs
 * in 2025, one member (10 PD a sprint), one project at 2 pts/PD. Velocity is
 * 4, 6, 8, 10 and 12 pts in the first five sprints and nothing after, so with the
 * default window of five:
 *   Ø velocity  4, 5, 6, 7, 8, then 8 carried (a sprint achieving 0 is not measured)
 *   Planning factor = Ø velocity ÷ Ø capacity (10) → 0.40, 0.50, 0.60 …
 *   Predicted velocity = Capacity × the previous sprint's factor → —, 4, 5, 6 …
 * Sprint 1 also holds an unfinished 1 pt story: Effort 5 pts against 4 achieved.
 */
// Stories done per sprint; an effort must be one of the points scale (0.5, 1, 2, 3, 5, 8 …).
const FORECAST_DONE = [[3, 1], [5, 1], [8], [8, 2], [8, 3, 1]]

/** Monday 6 January 2025 plus `weeks`, as YYYY-MM-DD. */
const mondayOf = (weeks: number, plusDays = 0): string => {
  const day = new Date(Date.UTC(2025, 0, 6 + weeks * 7 + plusDays))
  return day.toISOString().slice(0, 10)
}

function seedForecast() {
  cy.request('POST', '/api/v1/teams', { name: 'Forecasters' }).then((teamRes) => {
    const teamId = teamRes.body.system_id
    cy.request('POST', `/api/v1/teams/${teamId}/members`, {
      name: 'Marta Lindqvist', pattern: { effective_from: '2025-01-01' },
    })
    cy.request('POST', '/api/v1/projects/', { name: 'ISK Portal' }).then((projectRes) => {
      const pid = projectRes.body.system_id
      cy.request('POST', `/api/v1/teams/${teamId}/projects`, {
        project_id: pid, available_source: 'factor', units_per_pd: 2,
      })
      cy.request('POST', `/api/v1/projects/${pid}/edit-lock/acquire`)

      // Two PIs of five two-week sprints each, dated back to back.
      ;['Q1-2025', 'Q2-2025'].forEach((name, pi) => {
        cy.request('POST', `/api/v1/projects/${pid}/pis`, { name, start_date: mondayOf(pi * 10) })
          .then((piRes) => {
            if (pi === 0) cy.wrap(piRes.body.system_id).as('firstPi')
            cy.request('GET', `/api/v1/pis/${piRes.body.system_id}/sprints`).then((sprintRes) => {
              for (const sprint of sprintRes.body as { system_id: string; sprint_index: number }[]) {
                const weeks = (pi * 5 + sprint.sprint_index) * 2
                cy.request('PATCH', `/api/v1/sprints/${sprint.system_id}`, {
                  start_date: mondayOf(weeks), end_date: mondayOf(weeks, 11),
                })
              }
            })
          })
      })

      cy.request('POST', `/api/v1/projects/${pid}/states/`, {
        item_type: 'story', value: 'Done', category: 'done',
      }).then((stateRes) => {
        const done = stateRes.body.system_id
        cy.get<string>('@firstPi').then((piId) => {
          cy.request('POST', `/api/v1/pis/${piId}/swimlines`, { name: 'Lane' }).then((laneRes) => {
            cy.request('POST', `/api/v1/projects/${pid}/features`, { title: 'Checkout' }).then((featureRes) => {
              const feature = featureRes.body.system_id
              cy.request('PATCH', `/api/v1/features/${feature}`, {
                location: 'pi', pi_id: piId, swimlane_id: laneRes.body.system_id,
              })
              FORECAST_DONE.forEach((efforts, index) => {
                efforts.forEach((effort, n) => {
                  cy.request('POST', `/api/v1/projects/${pid}/pbis`, {
                    title: `Done in sprint ${index + 1} (${n + 1})`, effort,
                    parent_feature_system_id: feature, state_id: done,
                  }).then((pbiRes) => {
                    const id = pbiRes.body.system_id
                    // Wednesday of the sprint's first week.
                    cy.request('PATCH', `/api/v1/pbis/${id}`, { completed_on: mondayOf(index * 2, 2) })
                    if (index === 0) cy.request('POST', `/api/v1/pbis/${id}/place`, { sprint_index: 0 })
                  })
                })
              })
              cy.request('POST', `/api/v1/projects/${pid}/pbis`, {
                title: 'Still open', effort: 1, parent_feature_system_id: feature,
              }).then((pbiRes) => {
                cy.request('POST', `/api/v1/pbis/${pbiRes.body.system_id}/place`, { sprint_index: 0 })
              })
            })
          })
        })
      })
      cy.request('POST', `/api/v1/projects/${pid}/edit-lock/release`)
    })
  })
}

describe('Achievement forecast', () => {
  beforeEach(() => {
    cy.resetDb()
    cy.login()
    seedForecast()
    cy.openTeam('Forecasters')
    achievementTab('Achievement').click()
  })

  /** The figure under a sprint's column in a row of the given block. */
  const cell = (block: string, row: RegExp, sprint: string) =>
    cy.get('table[aria-label="Achievement per sprint"] thead th').then((heads) => {
      const column = [...heads].findIndex((th) => th.textContent?.startsWith(sprint))
      expect(column, `column ${sprint}`).to.be.greaterThan(0)
      return cy.get(`tbody[aria-label="${block}"]`).contains('tr', row).find('td').eq(column - 1)
    })

  it('predicts each sprint from the factor of the one before, and reads both Realised rows', () => {
    cell('ISK Portal', /^Predicted velocity/, 'Q1-2025.1').should('have.text', '—')
    cell('ISK Portal', /^Predicted velocity/, 'Q1-2025.3').should('have.text', '5')
    cell('ISK Portal', /^Planning factor/, 'Q1-2025.3').should('have.text', '0.60')
    cell('ISK Portal', /^Effort \[pts\]/, 'Q1-2025.1').should('have.text', '5')

    // In PD through the factor: 4 pts achieved = 2 PD, 5 pts placed = 2.5 PD, 10 PD available.
    cell('Team', /^Realised of effort/, 'Q1-2025.1').should('have.text', '80%')
    cell('Team', /^Realised of available/, 'Q1-2025.1').should('have.text', '20%')
  })

  it('keeps every figure when the window scrolls', () => {
    cell('ISK Portal', /^Ø velocity/, 'Q1-2025.5').should('have.text', '8.0')
    cell('ISK Portal', /^Predicted velocity/, 'Q1-2025.5').should('have.text', '7')
    cy.get('button[aria-label="Later sprints"]').click()
    cy.get('table[aria-label="Achievement per sprint"] thead').should('contain', 'Q2-2025.5')
    cell('ISK Portal', /^Ø velocity/, 'Q1-2025.5').should('have.text', '8.0')
    cell('ISK Portal', /^Predicted velocity/, 'Q1-2025.5').should('have.text', '7')
    // Achieving nothing is not a measurement: the average carries.
    cell('ISK Portal', /^Ø velocity/, 'Q2-2025.5').should('have.text', '8.0')
  })

  it('averages over the window set in Edit team', () => {
    cy.contains('p', 'Forecast window:').should('contain', 'last 5 sprints')
    cy.contains('button', /^Edit team$/).click()
    cy.get('[role="dialog"]').within(() => {
      cy.get('input#edit-team-forecast-sprints').clear().type('2')
      cy.contains('button', /^Save$/).click()
    })
    cy.get('[role="dialog"]').should('not.exist')

    cy.contains('p', 'Forecast window:').should('contain', 'last 2 sprints')
    // Sprints 4 and 5 alone: (10 + 12) ÷ 2.
    cell('ISK Portal', /^Ø velocity \[pts\] · last 2/, 'Q1-2025.5').should('have.text', '11.0')
  })
})
