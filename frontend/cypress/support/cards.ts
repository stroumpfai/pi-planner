/**
 * The title of a feature card, on the board or in the backlog column, found by
 * its tooltip — the full title even where the card clamps it.
 *
 * The tooltip's first line is the title; a second line names the owning team
 * ("Team: Borealis" / "No team"), so an exact `[title="…"]` no longer matches.
 */
export const cardTitle = (title: string): Cypress.Chainable<JQuery<HTMLElement>> =>
  cy.get('span[title]').filter((_, el) => el.title.split('\n')[0] === title)
