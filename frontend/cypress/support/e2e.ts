import 'cypress-real-events'
import './diagnose'

// Cypress runs in Electron, a Chromium, so the export dialogs would open the
// native "Save as" picker (showSaveFilePicker) and hang the run waiting on it.
// Hide it: exports then take the plain-download path Firefox and Safari use.
Cypress.on('window:before:load', (win) => {
  Object.defineProperty(win, 'showSaveFilePicker', { value: undefined, configurable: true })
})

Cypress.Commands.add('login', (username = 'testuser', password = 'testpass') => {
  cy.request('POST', '/api/v1/auth/login', { username, password })
  cy.visit('/')
})

// The reset endpoint requires an authenticated editor/admin, so log in first,
// then clear cookies so each test starts from a logged-out state.
Cypress.Commands.add('resetDb', () => {
  cy.request('POST', '/api/v1/auth/login', { username: 'testuser', password: 'testpass' })
  cy.request('POST', '/api/v1/test/reset')
  cy.clearCookies()
})

// Every page has a URL (src/routes/paths.ts), so cy.location() can be asserted on
// and a reload stays put. These helpers still click, the way a user arrives,
// because a spec rarely knows the system_id a UI journey would need for cy.visit().
Cypress.Commands.add('openProject', (name: string) => {
  cy.visit('/')
  cy.contains(name).click()
  cy.contains('a', 'Backlog').should('be.visible')
})

// force: true because Radix briefly puts `pointer-events: none` on <body> (its
// dialog scroll lock) around this transition, which makes an unforced click flaky.
//
// The wait is for the board's own heading, not just the panel: when one board opens
// another, the router renders the new PI as a transition, so for a moment the URL
// is the new PI's while the old board — panel, cards and all — is still on screen.
Cypress.Commands.add('openPI', (name: string) => {
  cy.contains('a', name).click({ force: true })
  cy.contains('h2', new RegExp(`^${Cypress._.escapeRegExp(name)}$`)).should('be.visible')
  cy.get('[data-testid="backlog-panel"]').should('be.visible')
})

// Edit mode follows the lock (ADR 0015), but an API acquire reaches an open page
// only when its lock status refetches. Clicking, then waiting for the badge, is
// the one way that is never racing that refetch.
// The PI forecast, CSV, PNG and Reports sit in the board toolbar's Toolbox menu.
Cypress.Commands.add('openExport', (item: string) => {
  cy.contains('button', /^Toolbox\s*▾$/).click()
  cy.contains('[role="menuitem"]', item).click()
})

// Home-page cards are <article>s named by their heading. An item name can collide
// with an action label ("To Delete"), so actions are matched exactly.
Cypress.Commands.add('projectCard', (name: string) =>
  cy.get(`article[aria-labelledby]`).filter((_, el) => el.querySelector('h3')?.textContent === name).should('have.length', 1),
)

Cypress.Commands.add('projectAction', (name: string, item: string) => {
  cy.get(`button[aria-label="Actions for project ${name}"]`).click()
  cy.get('[role="menuitem"]').filter((_, el) => el.textContent === item).click()
})

Cypress.Commands.add('enterEditMode', () => {
  cy.contains('button', 'Request Edit Mode').click()
  cy.contains('You • Editor').should('be.visible')
})

// Projects and teams share the landing page, so a bare cy.contains(name) can just
// as easily hit a project row. Every team selector — this one included — scopes to
// the Teams section first. Like openProject this clicks; the assertion is that the
// home page is gone rather than anything about the team view itself.
Cypress.Commands.add('openTeam', (name: string) => {
  cy.visit('/?view=teams')
  cy.get('section[aria-labelledby="teams-heading"]').contains('a', name).click()
  cy.contains('h2', 'Projects').should('not.exist')
})
