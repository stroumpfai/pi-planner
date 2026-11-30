/**
 * Teams on the home page — create, rename, delete (teams.md §3.1, §4.2, §10).
 *
 * Projects and teams are the home page's two perspectives (`/` and `/?view=teams`),
 * and a project card names its team, so **every** selector here scopes to the
 * Teams <section> first. A bare cy.contains('Platform') would match a project
 * row just as happily as a team row, and the failure that causes is silent: the
 * spec passes against the wrong element until somebody names a project after a
 * team.
 *
 * Team writes are outside the edit lock (§4.1) and the Teams section's controls
 * are gated on canEdit() — a role check — exactly like the project rows. So there
 * is no cy.enterEditMode() anywhere in this file; testuser is an admin and sees
 * the buttons on arrival.
 */

const teamsSection = () => cy.get('section[aria-labelledby="teams-heading"]')

/** A team's lane, scoped to the Teams section so a same-named project cannot match. */
const teamRow = (name: string) =>
  teamsSection().find('li').filter((_, el) => el.querySelector('h3')?.textContent === name).should('have.length', 1)

/** Open a team card's ⋯ and choose an item, matched exactly. */
const teamAction = (name: string, item: string) => {
  cy.get(`button[aria-label="Actions for team ${name}"]`).click()
  cy.get('[role="menuitem"]').filter((_, el) => el.textContent === item).click()
}

const EMPTY_STATE = 'No teams yet — a team lets you compute sprint capacity from who is available.'

/** Fill the create/edit team form. Scoped to the dialog: the fields are registered
 *  by react-hook-form as name="name" etc., which the project modals use too. */
const dialog = () => cy.get('[role="dialog"]')

describe('Teams', () => {
  beforeEach(() => {
    cy.resetDb()
    cy.login()
    // Teams are the home page's second perspective; cy.reload() keeps the query.
    cy.visit('/?view=teams')
  })

  it('shows the empty state on a fresh instance, and clears it once a team exists', () => {
    teamsSection().contains(EMPTY_STATE).should('be.visible')

    cy.request('POST', '/api/v1/teams', { name: 'Platform' })
    cy.reload()

    teamsSection().contains(EMPTY_STATE).should('not.exist')
    teamRow('Platform').should('be.visible')
  })

  it('creates a team from the home page and lists it with its counts', () => {
    cy.contains('button', /^\+ New Team$/).click()

    dialog().find('input[name="name"]').type('Platform')
    dialog().find('textarea[name="description"]').type('Runs the shared services')
    dialog().contains('button', /^Create Team$/).click()

    // A brand-new team has nobody in it and serves nothing, and its lane says so
    // rather than leaving the space blank.
    teamRow('Platform').should('contain', '0 members · 0 projects')
    teamRow('Platform').should('contain', 'No project yet — assign one from the team page')
    teamsSection().contains(EMPTY_STATE).should('not.exist')
  })

  it('renames a team and the new name replaces the old one', () => {
    cy.request('POST', '/api/v1/teams', { name: 'Original Team' })
    cy.reload()

    teamAction('Original Team', 'Edit')
    // The modal shows "Loading…" until its own read lands; the form only exists
    // after that, so wait for the field rather than for the dialog.
    dialog().find('input[name="name"]').should('have.value', 'Original Team')
    dialog().find('input[name="name"]').clear().type('Renamed Team')
    dialog().contains('button', /^Save$/).click()

    teamRow('Renamed Team').should('be.visible')
    teamsSection().contains('Original Team').should('not.exist')
  })

  it('deletes a team and returns to the empty state', () => {
    cy.request('POST', '/api/v1/teams', { name: 'Doomed Team' })
    cy.reload()

    teamAction('Doomed Team', 'Delete…')
    // Anchored, and scoped to the dialog: a team named "Delete" would match a substring.
    dialog().contains('button', /^Delete$/).click()

    teamsSection().contains('Doomed Team').should('not.exist')
    teamsSection().contains(EMPTY_STATE).should('be.visible')
  })

  it('runs the whole journey without a reload: create, rename, delete', () => {
    cy.contains('button', /^\+ New Team$/).click()
    dialog().find('input[name="name"]').type('Journey Team')
    dialog().contains('button', /^Create Team$/).click()
    teamRow('Journey Team').should('be.visible')

    teamAction('Journey Team', 'Edit')
    dialog().find('input[name="name"]').should('have.value', 'Journey Team')
    dialog().find('input[name="name"]').clear().type('Journey Team Renamed')
    dialog().contains('button', /^Save$/).click()
    teamRow('Journey Team Renamed').should('be.visible')

    teamAction('Journey Team Renamed', 'Delete…')
    dialog().contains('button', /^Delete$/).click()
    teamsSection().contains(EMPTY_STATE).should('be.visible')
  })

  it('keeps a project and a team of the same name in their own perspectives', () => {
    // The reason every selector above is scoped. If this passes with the scoping
    // removed, the scoping is not doing its job.
    cy.request('POST', '/api/v1/projects/', { name: 'Atlas' })
    cy.request('POST', '/api/v1/teams', { name: 'Atlas' })
    cy.reload()

    teamRow('Atlas').should('contain', '0 members')
    // The project card has Snapshots behind its ⋯; the team card does not.
    cy.get('button[aria-label="Actions for team Atlas"]').click()
    cy.get('[role="menuitem"]').should('have.length', 3).and('not.contain', 'Snapshots')
    cy.get('body').type('{esc}')

    cy.contains('[role="tab"]', /^Projects/).click()
    cy.location('search').should('equal', '')
    cy.projectCard('Atlas').should('contain', 'No team')
    cy.projectAction('Atlas', 'Snapshots')
    cy.get('[role="dialog"]').contains('h2', 'Snapshots').should('be.visible')
  })

  it('shows "No team" on a project card while nothing is assigned', () => {
    cy.request('POST', '/api/v1/projects/', { name: 'Apollo' })
    cy.request('POST', '/api/v1/teams', { name: 'Platform' })
    cy.visit('/')

    cy.projectCard('Apollo').should('contain', 'No team')
  })

  it('switches perspective in the URL, keeps it on reload, and files a project under its team', () => {
    cy.request('POST', '/api/v1/projects/', { name: 'Apollo' }).then((projectRes) => {
      cy.request('POST', '/api/v1/teams', { name: 'Platform', color: 'teal' }).then((teamRes) => {
        cy.request('POST', `/api/v1/teams/${teamRes.body.system_id}/projects`, {
          project_id: projectRes.body.system_id,
        })
      })
    })
    cy.request('POST', '/api/v1/projects/', { name: 'Loner' })
    cy.visit('/')

    // Projects: the card names its team in a pill that leads to the team.
    cy.projectCard('Apollo').contains('a', 'Platform').should('have.attr', 'href').and('match', /^\/teams\/.+\/members$/)
    cy.projectCard('Loner').should('contain', 'No team')

    cy.contains('[role="tab"]', /^Teams · 1$/).click()
    cy.location('search').should('equal', '?view=teams')
    cy.reload()
    cy.contains('[role="tab"]', /^Teams · 1$/).should('have.attr', 'aria-selected', 'true')

    // Teams: Apollo sits in Platform's lane, Loner in the No team lane.
    teamRow('Platform').find('article').should('have.length', 1).and('contain', 'Apollo')
    cy.get('section[aria-labelledby="no-team-heading"]').should('contain', 'Loner').and('not.contain', 'Apollo')

    cy.contains('[role="tab"]', /^Projects · 2$/).click()
    cy.location('search').should('equal', '')
  })

  it('opens a team from anywhere on its card, but not from its ⋯', () => {
    cy.request('POST', '/api/v1/teams', { name: 'Clickable Team' }).then((res) => {
      cy.reload()
      cy.get('button[aria-label="Actions for team Clickable Team"]').click()
      cy.get('[role="menu"]').should('be.visible')
      cy.get('body').type('{esc}')
      cy.location('pathname').should('eq', '/')

      // The card's lower edge, by the counts, not the name: the whole card is the way in.
      teamRow('Clickable Team').children().first().click('bottom')
      cy.location('pathname').should('eq', `/teams/${res.body.system_id}/members`)
    })
  })

  it('opens a team with cy.openTeam and leaves the home page behind', () => {
    cy.request('POST', '/api/v1/teams', { name: 'Platform' })

    cy.openTeam('Platform')

    // The shell is a left rail carrying the team, its size and the way out.
    cy.get('nav[aria-label="Team views"]').within(() => {
      cy.contains('Platform').should('be.visible')
      cy.contains('a', 'Members').should('be.visible')
      cy.contains('a', 'Capacity').should('be.visible')
      cy.contains('a', '◄ All teams').should('be.visible')
    })
    cy.contains('h2', 'Teams').should('not.exist')
    // A team view has no project to lock, so the lock button must not follow you
    // in here (implementation plan §1.4).
    cy.contains('button', 'Request Edit Mode').should('not.exist')
  })

  it('rejects a duplicate team name inline', () => {
    cy.request('POST', '/api/v1/teams', { name: 'Platform' })
    cy.reload()

    cy.contains('button', /^\+ New Team$/).click()
    dialog().find('input[name="name"]').type('Platform')
    dialog().contains('button', /^Create Team$/).click()

    dialog().contains('A team with this name already exists').should('be.visible')
  })
})
