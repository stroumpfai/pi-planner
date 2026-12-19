/**
 * Staffing a team, and dating a contract change (teams.md §3.2, §3.3, §7.2, §7.3).
 *
 * The journey these specs walk is the one the feature exists for: add a person,
 * change their contract from a date, and see that figures before that date do
 * not move. Everything else here supports that.
 *
 * Two house rules apply throughout. Team writes take **no edit lock** (§4.1), so
 * there is no `cy.enterEditMode()` anywhere below — `testuser` is an admin and
 * the controls are gated on their role alone. And the team is opened by clicking,
 * through `cy.openTeam`, the way a user arrives.
 */

const memberDialog = () => cy.get('[role="dialog"]')
const memberTab = (name: string) =>
  cy.get('nav[aria-label="Team views"]').contains('a', name)
const memberRow = (name: string) => cy.contains('li', name)

/** Open a member row's ⋯ menu — where Edit, Move up/down and Remove live. */
const memberActions = (name: string) =>
  cy.get(`button[aria-label="Actions for ${name}"]`).click()

/** A half-day toggle, addressed the way a screen reader would: "<who> <day> <half>". */
const halfDay = (member: string, label: string) =>
  cy.get(`[role="switch"][aria-label="${member} ${label}"]`)

function openPlatform() {
  cy.request('POST', '/api/v1/teams', { name: 'Platform' })
  cy.openTeam('Platform')
}

/** Seed a member through the API — for the specs whose subject is not the form. */
function seedMember(name: string, pattern: Record<string, unknown> = {}) {
  cy.request('GET', '/api/v1/teams').then((res) => {
    const team = res.body.find((t: { name: string }) => t.name === 'Platform')
    cy.request('POST', `/api/v1/teams/${team.system_id}/members`, {
      name,
      pattern: { effective_from: '2026-01-01', ...pattern },
    })
  })
}

describe('Team members', () => {
  beforeEach(() => {
    cy.resetDb()
    cy.login()
  })

  it('adds a member with their first working pattern, in one dialog', () => {
    openPlatform()

    cy.contains('button', /^\+ Add member$/).click()
    memberDialog().find('input[name="name"]').type('Marta Lindqvist')
    memberDialog().find('#role').type('PO')
    memberDialog().find('#organisation').type('BIT')
    memberDialog().contains('button', /^Add member$/).click()

    // Role and Org are their own columns in the members table (design §3).
    memberRow('Marta Lindqvist').should('contain', 'PO').and('contain', 'BIT')
    // The row carries the pattern the same dialog created: a member without one
    // would compute as zero capacity and read as a bug (§3.3).
    memberRow('Marta Lindqvist').should('contain', '8.0 h')
    memberRow('Marta Lindqvist').should('contain', '1.00')
    cy.contains('1 member').should('be.visible')
  })

  it('adds someone for their absences only, and says so on their row', () => {
    openPlatform()
    seedMember('Rui Domingues')
    cy.reload()
    cy.openTeam('Platform')

    cy.contains('button', /^\+ Add member$/).click()
    memberDialog().find('input[name="name"]').type('Pia Moser')
    memberDialog().find('#role').type('PO')
    memberDialog().contains('label', /^Counts towards capacity$/).click()
    memberDialog().contains('button', /^Add member$/).click()

    // On the team, marked — and only her (§3.2).
    memberRow('Pia Moser').should('contain', 'not counted')
    memberRow('Rui Domingues').should('not.contain', 'not counted')

    // And back on again from the edit dialog.
    memberActions('Pia Moser')
    cy.contains('[role="menuitem"]', /^Edit$/).click()
    memberDialog().find('#edit-counts-towards-capacity').should('not.be.checked').check()
    memberDialog().contains('button', /^Save$/).click()
    memberRow('Pia Moser').should('not.contain', 'not counted')
  })

  it('sends the hours chip to Working days instead of editing in place', () => {
    openPlatform()
    seedMember('Rui Domingues', { hours_per_day: 6 })
    cy.reload()
    cy.openTeam('Platform')

    memberRow('Rui Domingues').contains('6.0 h').click()

    // Changing hours means dating a new version, so the chip navigates (§7.2).
    memberTab('Working days').should('have.attr', 'aria-current', 'page')
    halfDay('Rui Domingues', 'Mon am').should('exist')
  })

  it('changes a contract from a date, and leaves the days before it alone', () => {
    // The worked case from the spec: 100% until 31.08., 80% from 01.09. Two
    // versions, nothing edited, and nothing before September moves (§3.3).
    openPlatform()
    seedMember('Katrin Hofstetter')
    cy.reload()
    cy.openTeam('Platform')
    memberTab('Working days').click()

    cy.get('button[aria-label="Versions of Katrin Hofstetter"]').click()
    memberDialog().contains('button', /^\+ New version from…$/).click()
    memberDialog().find('#version-from').clear().type('01.09.2026').blur()
    halfDay('New version for Katrin Hofstetter', 'Fri am').click()
    halfDay('New version for Katrin Hofstetter', 'Fri pm').click()
    memberDialog().contains('button', /^Save version$/).click()

    // The view moves to the date just written, where Friday is now off — and the
    // drawer stays open beside it, listing both versions…
    cy.get('#as-of').should('have.value', '01.09.2026')
    halfDay('Katrin Hofstetter', 'Fri am').should('have.attr', 'aria-checked', 'false')
    memberDialog().find('ol[aria-label="Versions"] > li').should('have.length', 2)
    memberDialog().find('button[aria-label="Close"]').click()

    // …and August still reads the contract it was planned with.
    cy.get('#as-of').clear().type('31.08.2026').blur()
    halfDay('Katrin Hofstetter', 'Fri am').should('have.attr', 'aria-checked', 'true')
    cy.contains('version from 01.01.2026').should('be.visible')
  })

  it('takes back a version entered by mistake, after showing it changes nothing', () => {
    // ADR 0019: a version that repeats the one before it is flagged, and deleting
    // it hands its days back to that one — previewed before it is done.
    openPlatform()
    seedMember('Lea Brunner')
    cy.reload()
    cy.openTeam('Platform')
    memberTab('Working days').click()

    cy.get('button[aria-label="Versions of Lea Brunner"]').click()
    memberDialog().contains('button', /^\+ New version from…$/).click()
    memberDialog().find('#version-from').clear().type('01.09.2026').blur()
    memberDialog().contains('No day changes').should('be.visible')
    memberDialog().contains('button', /^Save version$/).click()

    memberDialog().contains('same as the previous version').should('be.visible')
    cy.get('button[aria-label="Versions of Lea Brunner"]').should('contain', 'Versions (2)')

    memberDialog().find('button[aria-label="Delete — version from 01.09.2026"]').click()
    memberDialog().contains('Its days go back to the version from 01.01.2026').should('be.visible')
    memberDialog().contains('No day changes').should('be.visible')
    memberDialog().find('form[aria-label="Delete version"]').contains('button', /^Delete version$/).click()

    memberDialog().find('ol[aria-label="Versions"] > li').should('have.length', 1)
    cy.get('button[aria-label="Versions of Lea Brunner"]').should('contain', 'Versions (1)')
    // The first version is the beginning of the history: it has no Delete.
    memberDialog().find('button[aria-label="Delete — version from 01.01.2026"]').should('not.exist')
  })

  it('edits the version in force, warning that closed PIs will not move', () => {
    openPlatform()
    seedMember('Tomas Bergerat')
    cy.reload()
    cy.openTeam('Platform')
    memberTab('Working days').click()

    // The seeded version took effect on 1 Jan 2026, which is in the past.
    cy.contains('sprints in closed increments are not recomputed').should('be.visible')

    halfDay('Tomas Bergerat', 'Sat am').click()
    halfDay('Tomas Bergerat', 'Sat am').should('have.attr', 'aria-checked', 'true')

    // It is one version, not two: the timeline still says so.
    cy.contains('1 version').should('be.visible')
  })

  it('reorders members, and keeps the order after a reload', () => {
    openPlatform()
    seedMember('Marta Lindqvist')
    seedMember('Tomas Bergerat')
    cy.reload()
    cy.openTeam('Platform')

    cy.get('li').filter(':contains("Lindqvist"), :contains("Bergerat")').first().should('contain', 'Marta')
    memberActions('Tomas Bergerat')
    cy.contains('[role="menuitem"]', 'Move up').click()

    cy.reload()
    cy.openTeam('Platform')
    cy.get('li').filter(':contains("Lindqvist"), :contains("Bergerat")').first().should('contain', 'Tomas')
  })

  it('says what removing a member takes with them before it happens', () => {
    openPlatform()
    seedMember('Jonas Wehrli')
    cy.reload()
    cy.openTeam('Platform')

    memberActions('Jonas Wehrli')
    cy.contains('[role="menuitem"]', 'Remove').click()
    memberDialog().should('contain', '1 working-pattern version')
    memberDialog().should('contain', '"until" date instead')
    memberDialog().contains('button', /^Remove$/).click()

    cy.contains('Jonas Wehrli').should('not.exist')
    cy.contains('No members yet — capacity will read 0').should('be.visible')
  })

  it('refuses a name the team already holds, in the form', () => {
    openPlatform()
    seedMember('Marta Lindqvist')
    cy.reload()
    cy.openTeam('Platform')

    cy.contains('button', /^\+ Add member$/).click()
    memberDialog().find('input[name="name"]').type('marta lindqvist')
    memberDialog().contains('button', /^Add member$/).click()

    memberDialog().contains('already has a member with that name').should('be.visible')
  })
})
