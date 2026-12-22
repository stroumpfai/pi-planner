/**
 * The PI board's filters (plan-team-colours-filters.md, F1–F6).
 *
 * One Filter button in the board's header opens every group; each group that
 * narrows something gets a chip beside it. Cards that do not match dim — none
 * is hidden, and a dimmed card still opens. The selection is kept per PI in the
 * browser. What jsdom cannot show is here: the chips, then the count, really
 * leave the row when it has no room for them, and the toolbar never wraps for them.
 *
 * Nobody takes the edit lock in these tests: filtering is for readers too.
 * Setup is over the API, on a project two teams serve (as several-teams.cy.ts).
 */

const FILTER_PROJECT = 'Filter Shop'
const FILTER_PI = 'PI 26'
/** A window wide enough for a row of chips beside the Filter button; the fallback test narrows it. */
const WIDE = 2200

function seedBoard() {
  cy.request('POST', '/api/v1/projects/', { name: FILTER_PROJECT }).then((projectRes) => {
    const pid = projectRes.body.system_id
    // Alpha is assigned first, so it is the project's default team.
    for (const name of ['Alpha', 'Beta']) {
      cy.request('POST', '/api/v1/teams', { name }).then((teamRes) => {
        cy.wrap(teamRes.body.system_id).as(`team${name}`)
        cy.request('POST', `/api/v1/teams/${teamRes.body.system_id}/projects`, { project_id: pid })
      })
    }
    cy.request('POST', `/api/v1/projects/${pid}/edit-lock/acquire`)
    cy.request('POST', `/api/v1/projects/${pid}/states/`, { item_type: 'story', value: 'Doing', category: 'in_progress' })
      .then((res) => cy.wrap(res.body.system_id).as('doing'))
    cy.request('POST', `/api/v1/projects/${pid}/pis`, { name: FILTER_PI, start_date: '2026-04-06' }).then((piRes) => {
      const piId = piRes.body.system_id
      cy.request('POST', `/api/v1/pis/${piId}/swimlines`, { name: 'Lane' }).then((laneRes) => {
        const lane = laneRes.body.system_id
        cy.get<string>('@teamBeta').then((beta) => {
          cy.get<string>('@doing').then((doing) => {
            const feature = (title: string, id: number, teamId: string | null, onBoard: boolean) =>
              cy.request('POST', `/api/v1/projects/${pid}/features`, { title, id, team_id: teamId }).then((res) => {
                if (onBoard) {
                  cy.request('PATCH', `/api/v1/features/${res.body.system_id}`, { location: 'pi', pi_id: piId, swimlane_id: lane })
                }
                return cy.wrap(res.body.system_id as string)
              })
            const story = (featureId: string, title: string, id: number, extra: Record<string, unknown>, sprint: number | null) =>
              cy.request('POST', `/api/v1/projects/${pid}/pbis`, {
                title, id, effort: 2, parent_feature_system_id: featureId, ...extra,
              }).then((res) => {
                if (sprint !== null) cy.request('POST', `/api/v1/pbis/${res.body.system_id}/place`, { sprint_index: sprint })
              })

            // Checkout follows the default team (Alpha); one of its stories is Beta's by hand.
            feature('Checkout', 100, null, true).then((checkout) => {
              story(checkout, 'Pay by card', 101, { state_id: doing }, 0)
              story(checkout, 'Search box', 102, { team_id: beta }, 0)
              story(checkout, 'Crash on pay', 103, { item_type: 'bug' }, 1)
            })
            // Catalogue is Beta's, with one story still to place.
            feature('Catalogue', 200, beta, true).then((catalogue) => {
              story(catalogue, 'List items', 201, {}, null)
            })
            // The backlog column: one feature per team.
            feature('Wishlist', 300, beta, false)
            feature('Returns', 400, null, false)
          })
        })
      })
    })
    cy.request('POST', `/api/v1/projects/${pid}/edit-lock/release`)
  })
}

const boardToolbar = () => cy.contains('h2', FILTER_PI).parent().parent()
const filterButton = () => boardToolbar().contains('button', /^Filter/)
const tick = (label: RegExp) => cy.get('[role="menu"]').contains('[role="menuitemcheckbox"]', label).click()
const closeMenu = () => {
  cy.get('[role="menu"]').type('{esc}')
  cy.get('[role="menu"]').should('not.exist')
}
/** Open the menu, tick these boxes, close it. */
function filterBy(...labels: RegExp[]) {
  filterButton().click()
  labels.forEach(tick)
  closeMenu()
}
/** The count as shown; a live region beside it says the same to a screen reader. */
const matchCount = () => boardToolbar().find('[data-match-count]')

/** A story's card in a sprint cell, and a feature's row and card on the board. */
const storyCard = (title: string) => cy.get(`[aria-label="${title} — open"]`).parent()
const filteredFeatureCard = (title: string) => cy.get(`[role="button"][aria-label="${title} — open"]`).parent()
const featureRow = (title: string) => filteredFeatureCard(title).closest('.min-h-16')
const backlogCard = (title: string) =>
  cy.get('[data-testid="backlog-panel"]').find(`[aria-label="${title} — open"]`).parent()

const lit = (card: Cypress.Chainable<JQuery<HTMLElement>>) =>
  card.should(($card) => {
    expect($card).not.to.have.attr('data-filter-dim')
    expect($card).to.have.css('opacity', '1')
  })
const dimmed = (card: Cypress.Chainable<JQuery<HTMLElement>>) =>
  card.should('have.attr', 'data-filter-dim', 'true').and('have.css', 'opacity', '0.3')

describe('Board filters', () => {
  beforeEach(() => {
    cy.viewport(WIDE, 800)
    cy.resetDb()
    cy.login()
    seedBoard()
    cy.openProject(FILTER_PROJECT)
    cy.openPI(FILTER_PI)
    cy.get('[aria-label="Pay by card — open"]').should('be.visible')
  })

  it('filters by team, on the board and in the backlog column', () => {
    cy.get('[data-filter-dim]').should('not.exist')
    filterButton().click()
    // Both teams serving the project, then No team.
    cy.get('[role="menu"]').contains('Team').parent().find('[role="menuitemcheckbox"]')
      .then(($boxes) => [...$boxes].map((el) => el.textContent))
      .should('deep.equal', ['Alpha', 'Beta', 'No team'])
    tick(/^Beta$/)
    closeMenu()

    boardToolbar().contains('button', /^Team: Beta$/).should('be.visible')
    matchCount().should('be.visible').and('have.text', '2 of 4 stories match')
    boardToolbar().find('[role="status"]').should('have.text', '2 of 4 stories match')

    // Checkout is Alpha's: its row is lit only through Beta's story, so its card steps half back.
    lit(featureRow('Checkout'))
    filteredFeatureCard('Checkout').should('have.attr', 'data-filter-dim', 'half')
    lit(storyCard('Search box'))
    dimmed(storyCard('Pay by card'))
    dimmed(storyCard('Crash on pay'))
    // Catalogue is Beta's, card and story.
    lit(featureRow('Catalogue'))
    filteredFeatureCard('Catalogue').should('not.have.attr', 'data-filter-dim')

    // The backlog column dims too, and hides nothing.
    backlogCard('Wishlist').parent().should('not.have.attr', 'data-filter-dim')
    dimmed(backlogCard('Returns').parent())

    // The sprint headers keep counting everything: Sprint 1 still holds 4 of effort.
    cy.get('ul[aria-label="Sprint 1 by team"]').contains('li', 'Alpha').should('contain.text', '2/')
    cy.get('ul[aria-label="Sprint 1 by team"]').contains('li', 'Beta').should('contain.text', '2/')
  })

  it('filters by State category', () => {
    filterBy(/^In progress$/)
    boardToolbar().contains('button', /^State: In progress$/).should('be.visible')
    matchCount().should('have.text', '1 of 4 stories match')
    lit(storyCard('Pay by card'))
    dimmed(storyCard('Search box'))
    // No story of Catalogue is in progress, nor is the feature: its row dims whole.
    dimmed(featureRow('Catalogue'))

    // OR inside the group: with No state as well, every other story is lit again.
    filterBy(/^No state$/)
    boardToolbar().contains('button', /^State: In progress \+1$/).should('be.visible')
    matchCount().should('have.text', '4 of 4 stories match')
    cy.get('[data-filter-dim="true"]').should('not.exist')
  })

  it('shows bugs only', () => {
    filterBy(/^Bug$/)
    boardToolbar().contains('button', /^Type: Bug$/).should('be.visible')
    matchCount().should('have.text', '1 of 4 stories match')
    lit(storyCard('Crash on pay'))
    dimmed(storyCard('Pay by card'))
    dimmed(storyCard('Search box'))
    // A feature passes a story-only filter through its stories: Checkout has the bug, Catalogue none.
    lit(featureRow('Checkout'))
    filteredFeatureCard('Checkout').should('not.have.attr', 'data-filter-dim')
    dimmed(featureRow('Catalogue'))
    dimmed(backlogCard('Wishlist').parent())

    // AND between groups: no bug is Beta's.
    filterBy(/^Beta$/)
    matchCount().should('have.text', '0 of 4 stories match')
    dimmed(featureRow('Checkout'))
  })

  it('shows a chip per group, removes a value, a group, and clears everything', () => {
    filterBy(/^Alpha$/, /^Beta$/, /^Bug$/, /^To place$/)
    filterButton().should('contain.text', '4')
    boardToolbar().find('[data-board-filter]').should('have.attr', 'data-board-filter', 'chips')
    boardToolbar().contains('button', /^Team: Alpha \+1$/).should('be.visible')
    boardToolbar().contains('button', /^Type: Bug$/).should('be.visible')
    boardToolbar().contains('button', /^Placement: To place$/).should('be.visible')

    // The chip's name lists its values; each can go on its own.
    boardToolbar().contains('button', /^Team: Alpha \+1$/).click()
    cy.get('[role="menu"]').find('[role="menuitem"]').should('have.length', 2)
    cy.get('[role="menu"]').find('[role="menuitem"][aria-label="Remove Alpha"]').click()
    boardToolbar().contains('button', /^Team: Beta$/).should('be.visible')

    // Its × takes the whole group.
    boardToolbar().find('button[aria-label="Remove Type filter"]').click()
    boardToolbar().contains('button', /^Type: Bug$/).should('not.exist')
    filterButton().should('contain.text', '2')

    boardToolbar().contains('button', /^Clear$/).click()
    boardToolbar().find('[role="group"][aria-label="Active filters"] button').should('not.exist')
    boardToolbar().contains('button', /^Clear$/).should('not.exist')
    matchCount().should('not.exist')
    boardToolbar().find('[role="status"]').should('have.text', '')
    cy.get('[data-filter-dim]').should('not.exist')
  })

  it('says on a collapsed lane how many of its features match', () => {
    const laneHeader = () => cy.contains('span[title="Lane"]', 'Lane').parent()
    laneHeader().find('button[aria-label="Collapse swimlane"]').click()
    cy.get('[role="button"][aria-label="Checkout — open"]').should('not.exist')
    // Nothing is filtered: the header has the lane's feature count only.
    laneHeader().contains(/\d+ match/).should('not.exist')

    // Checkout has the bug, Catalogue none.
    filterBy(/^Bug$/)
    laneHeader().contains(/^1 match$/).should('be.visible')
      .and('have.attr', 'title', '1 of 2 features match the filter')

    // Both features have something of Beta's.
    filterBy(/^Bug$/, /^Beta$/)
    laneHeader().contains(/^2 match$/).should('be.visible')

    // With the find as well, one count: the features passing both. The find opens
    // its match's lane, so it is collapsed again.
    cy.get('button[aria-label="Search the board"]').click()
    cy.get('input[aria-label^="Find a feature"]').type('cat')
    cy.contains('[role="status"]', '1 of 1').should('be.visible')
    laneHeader().find('button[aria-label="Collapse swimlane"]').click()
    laneHeader().contains(/^1 match$/).should('have.attr', 'title', '1 of 2 features match the find and the filter')
    laneHeader().contains(/found/).should('not.exist')

    // Open again, the rows say it themselves.
    laneHeader().find('button[aria-label="Expand swimlane"]').click()
    laneHeader().contains(/\d+ match/).should('not.exist')
    lit(featureRow('Catalogue'))
    featureRow('Checkout').should('have.class', 'opacity-30')
  })

  it('keeps the selection across a reload, per PI', () => {
    filterBy(/^Bug$/, /^Beta$/)
    dimmed(featureRow('Checkout'))

    cy.reload()
    cy.contains('h2', FILTER_PI).should('be.visible')
    filterButton().should('contain.text', '2')
    boardToolbar().contains('button', /^Team: Beta$/).should('be.visible')
    boardToolbar().contains('button', /^Type: Bug$/).should('be.visible')
    matchCount().should('have.text', '0 of 4 stories match')
    dimmed(featureRow('Checkout'))

    // The boxes are still ticked in the menu.
    filterButton().click()
    cy.get('[role="menu"]').contains('[role="menuitemcheckbox"]', /^Bug$/).should('have.attr', 'aria-checked', 'true')
    cy.get('[role="menu"]').contains('[role="menuitemcheckbox"]', /^PBI$/).should('have.attr', 'aria-checked', 'false')
  })

  it('still opens a dimmed card', () => {
    filterBy(/^Bug$/)
    dimmed(storyCard('Pay by card'))
    cy.get('[aria-label="Pay by card — open"]').click()
    cy.get('[role="dialog"]').should('be.visible').find('input[name="title"]').should('have.value', 'Pay by card')
    cy.get('[role="dialog"]').contains('button', /^Close$/).click()
    cy.get('[role="dialog"]').should('not.exist')

    // A feature in a row dimmed whole opens too.
    dimmed(featureRow('Catalogue'))
    cy.get('[role="button"][aria-label="Catalogue — open"]').click()
    cy.get('[role="dialog"]').should('be.visible').find('input[name="title"]').should('have.value', 'Catalogue')
  })

  it('gives up the chips, then the count, when the row has no room — and never wraps the toolbar for it', () => {
    const middle = (el: HTMLElement) => {
      const box = el.getBoundingClientRect()
      return box.top + box.height / 2
    }
    /** The controls on the right stand on the Filter button's line. */
    const onOneLine = () =>
      filterButton().then(($filter) => {
        boardToolbar().contains('button', /^Toolbox/).should(($toolbox) => {
          expect(Math.abs(middle($toolbox[0]) - middle($filter[0]))).to.be.lessThan(8)
        })
      })
    const bar = () => boardToolbar().find('[data-board-filter]')
    const fit = (name: string) => bar().find(`[data-fit="${name}"]`)
    const widthOf = ($el: JQuery<HTMLElement>) => $el[0].getBoundingClientRect().width

    onOneLine()
    filterBy(/^Alpha$/, /^Beta$/, /^In progress$/, /^Bug$/, /^To place$/)
    bar().should('have.attr', 'data-board-filter', 'chips')
    onOneLine()

    // Narrow the window by what the row has to spare, less a part of what the
    // filter shows: first so that the count fits and the chips do not, then so
    // that not even the count does.
    fit('chips').then(($chips) => fit('tail').then(($tail) => fit('spare').then(($spare) => {
      const [chips, tail, spare] = [widthOf($chips), widthOf($tail), widthOf($spare)]
      expect(spare, 'room left with everything showing').to.be.at.least(chips + tail)
      cy.wrap({ count: Math.round(WIDE - (spare - tail - chips / 2)), button: Math.round(WIDE - (spare - tail / 2)) }).as('widths')
    })))

    cy.get<{ count: number; button: number }>('@widths').then((widths) => {
      cy.viewport(widths.count, 800)
      bar().should('have.attr', 'data-board-filter', 'count')
      fit('chips').should('not.be.visible')
      // Not pushed to a second line: the fallback is what avoids it.
      onOneLine()
      // The button keeps the count of filters; the match count and Clear stay beside it.
      filterButton().should('contain.text', '5')
      matchCount().should('be.visible').and('contain.text', 'stories match')
      boardToolbar().contains('button', /^Clear$/).should('be.visible')

      filterButton().click()
      cy.get('[role="menu"]').contains('Active').parent().within(() => {
        cy.get('[role="menuitem"]').should('have.length', 5)
        cy.get('[role="menuitem"][aria-label="Remove Team: Alpha"]').click()
        cy.get('[role="menuitem"]').should('have.length', 4)
      })
      closeMenu()
      filterButton().should('contain.text', '4')

      // Narrower still: the button alone, and the menu has the count and Clear.
      cy.viewport(widths.button, 800)
      bar().should('have.attr', 'data-board-filter', 'button')
      boardToolbar().contains('button', /^Clear$/).should('not.be.visible')
      onOneLine()
      filterButton().should('contain.text', '4').click()
      cy.get('[role="menu"]').contains('Active').parent().should('contain.text', 'stories match')
      cy.get('[role="menu"]').contains('[role="menuitem"]', /^Clear all$/).should('be.visible')
      closeMenu()
    })

    // With room again, everything comes back.
    cy.viewport(WIDE, 800)
    bar().should('have.attr', 'data-board-filter', 'chips')
    boardToolbar().contains('button', /^Team: Beta$/).should('be.visible')
    boardToolbar().contains('button', /^Clear$/).should('be.visible')
    onOneLine()
  })
})
