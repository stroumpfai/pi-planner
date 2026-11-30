// The top of the PI board: toolbar, sprint headers and the timeline row. What jsdom
// can't show is the part this spec is for — the markers and lines laid out in a real
// browser, the sticky block, and the settings wired through the user menu.
describe('PI board header', () => {
  let projectId: string

  // PI 8 from the design review: five three-week sprints from 14.08.26.
  const SPRINTS = [
    ['2026-08-14', '2026-09-03'],
    ['2026-09-04', '2026-09-24'],
    ['2026-09-25', '2026-10-15'],
    ['2026-10-16', '2026-11-05'],
    ['2026-11-06', '2026-11-26'],
  ]

  beforeEach(() => {
    // Wide enough that all five sprints fit beside the backlog without scrolling.
    cy.viewport(1600, 900)
    cy.resetDb()
    cy.login()
    // Freeze only the date: "today" is 02.10.26, inside Sprint 3.
    cy.clock(new Date('2026-10-02T10:00:00').getTime(), ['Date'])
    cy.request('POST', '/api/v1/projects/', { name: 'Header Test' }).then((res) => {
      projectId = res.body.system_id
      cy.request('POST', `/api/v1/projects/${projectId}/pis`, { name: 'PI 8', state: 'draft' }).then((piRes) => {
        const piId = piRes.body.system_id
        cy.request('POST', `/api/v1/pis/${piId}/swimlines`, { name: 'Verbesserungen' })
        cy.request(`/api/v1/pis/${piId}/sprints`).then((sprintRes) => {
          for (const s of sprintRes.body as { system_id: string; sprint_index: number }[]) {
            const [start_date, end_date] = SPRINTS[s.sprint_index]
            cy.request('PATCH', `/api/v1/sprints/${s.system_id}`, { start_date, end_date })
          }
        })
        cy.request('POST', `/api/v1/pis/${piId}/events`, {
          name: 'Release X', event_date: '2026-10-20', color: 'green',
        })
        cy.request('POST', `/api/v1/pis/${piId}/events`, {
          name: 'Go-live', event_date: '2026-11-04', color: 'red',
        })
        cy.request('POST', `/api/v1/pis/${piId}/events`, {
          name: 'Customer demo', event_date: '2026-11-06', color: 'blue',
        })
      })
    })
  })

  function openBoard() {
    cy.openProject('Header Test')
    cy.openPI('PI 8')
  }

  it('shows a reader where the PI stands, and no create actions', () => {
    openBoard()
    cy.contains('PI capacity').should('be.visible')
    cy.contains('Sprint 3 in progress').should('be.visible')
    cy.contains('button', /^Export\s*▾$/).should('be.visible')
    cy.contains('button', /^\+ Swimlane$/).should('not.exist')
    cy.contains('button', /^\+ Event$/).should('not.exist')
    cy.get('[data-current]').should('have.length', 1).and('contain.text', 'Sprint 3')
    // Under the cards, in each lane's own cells: one per lane row in the Sprint 3 column.
    cy.get('[data-current-sprint]').should('have.length.at.least', 1)
  })

  it('places each event at its date, stacking markers so none hides another', () => {
    openBoard()
    cy.get('button[aria-label^="Release X,"], button[aria-label^="Go-live,"], button[aria-label^="Customer demo,"]')
      .should('have.length', 3)
      .then(($markers) => {
        const boxes = [...$markers].map((m) => m.getBoundingClientRect())
        for (let i = 0; i < boxes.length; i++) {
          for (let j = i + 1; j < boxes.length; j++) {
            const a = boxes[i]
            const b = boxes[j]
            const overlap = a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
            expect(overlap, `markers ${i} and ${j} overlap`).to.equal(false)
          }
        }
        // Three events within 17 days cannot share one row at this width.
        expect(new Set(boxes.map((r) => Math.round(r.top))).size).to.be.greaterThan(1)
      })
    // Release X (20.10) sits inside the Sprint 4 column, well right of its left edge.
    cy.contains('span', /^Sprint 4$/).then(($header) => {
      cy.get('button[aria-label^="Release X,"]').should(($m) => {
        expect($m[0].getBoundingClientRect().left).to.be.greaterThan($header[0].getBoundingClientRect().left + 20)
      })
    })
  })

  it('lets an editor open an event from its marker and add one from the toolbar', () => {
    openBoard()
    cy.enterEditMode()
    cy.get('button[aria-label^="Release X,"]').click()
    cy.get('[role="dialog"]').should('be.visible').within(() => {
      cy.contains('button', /^Cancel$/).click()
    })
    cy.get('[role="dialog"]').should('not.exist')

    cy.contains('button', /^\+ Event$/).click()
    cy.get('[role="dialog"]').should('be.visible')
  })

  it('adds an event with a short date, a colour and notes, then moves it with the calendar', () => {
    openBoard()
    cy.enterEditMode()
    cy.contains('button', /^\+ Event$/).click()
    cy.get('[role="dialog"]').within(() => {
      cy.get('#event-name').type('Kickoff')
      cy.get('#event-date').type('28.10.26').blur()
      cy.get('#event-date').should('have.value', '28.10.2026')
      cy.get('[role="radio"][aria-label="Purple"]').click().should('have.attr', 'aria-checked', 'true')
      cy.get('#event-notes').type('Whole team on site')
      cy.contains('button', /^Add$/).click()
    })
    cy.get('[role="dialog"]').should('not.exist')

    // The chip carries the notes icon, and the tooltip shows the notes.
    cy.get('button[aria-label="Kickoff, 28.10.2026, has notes"]').should('exist').find('svg').should('exist')
    cy.get('button[aria-label="Kickoff, 28.10.2026, has notes"]').focus()
    cy.get('[role="tooltip"]').should('contain.text', 'Whole team on site').and('contain.text', 'Wed 28.10.2026')

    // Reopen it and pick a new day in the calendar.
    cy.get('button[aria-label="Kickoff, 28.10.2026, has notes"]').click()
    cy.get('[role="dialog"]').within(() => {
      cy.get('#event-notes').should('have.value', 'Whole team on site')
      cy.get('button[aria-label="Open calendar"]').click()
    })
    cy.contains('October 2026').should('be.visible')
    cy.get('button[aria-label*="October 30th, 2026"]').click()
    cy.get('#event-date').should('have.value', '30.10.2026')
    cy.get('[role="dialog"]').contains('button', /^Save$/).click()
    cy.get('button[aria-label="Kickoff, 30.10.2026, has notes"]').should('exist')
  })

  it('keeps an impossible date in the field and does not save it', () => {
    openBoard()
    cy.enterEditMode()
    cy.contains('button', /^\+ Event$/).click()
    cy.get('[role="dialog"]').within(() => {
      cy.get('#event-name').type('Never')
      cy.get('#event-date').type('31.02.26').blur()
      cy.contains('31.02.2026 is not a real date').should('be.visible')
      cy.get('#event-date').should('have.value', '31.02.26')
      cy.contains('button', /^Add$/).click()
    })
    cy.get('[role="dialog"]').should('be.visible')
    cy.get('button[aria-label^="Never,"]').should('not.exist')
  })

  it('drops a line per event, which the user menu turns off', () => {
    openBoard()
    cy.get('[data-testid="event-line"]').should('have.length', 3)

    cy.contains('button', 'Test User').click()
    cy.get('[role="switch"][aria-label="Show event lines"]').should('have.attr', 'aria-checked', 'true').click()
    cy.get('[data-testid="event-line"]').should('not.exist')
    // The markers stay: only the lines went.
    cy.get('button[aria-label^="Release X,"]').should('exist')
  })

  it('keeps the sprint headers and the timeline in one sticky block', () => {
    openBoard()
    cy.contains('span', /^Timeline$/).parents().filter((_, el) => getComputedStyle(el).position === 'sticky')
      .should('have.length', 1)
      .and('contain.text', 'Sprint 1')
  })
})
