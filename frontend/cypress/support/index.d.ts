declare namespace Cypress {
  interface Chainable {
    login(username?: string, password?: string): Chainable<void>
    resetDb(): Chainable<void>
    /** Visit the app and open a project by name (clicks, the way a user arrives). */
    openProject(name: string): Chainable<void>
    /** Open a PI from the left-hand PI list panel. Call after openProject. */
    openPI(name: string): Chainable<void>
    /** Open a team from the home page's Teams section (scoped — names can collide with projects). */
    openTeam(name: string): Chainable<void>
    /** Click "Request Edit Mode" and wait for the editor badge. */
    enterEditMode(): Chainable<void>
    /** Open the PI board's Toolbox menu and choose an item ("PI forecast…", "CSV file", "PNG image", "Reports"). */
    openExport(item: string): Chainable<void>
    /** A project's card on the home page, by its exact name (the card's accessible name). */
    projectCard(name: string): Chainable<JQuery<HTMLElement>>
    /** Open a home-page project card's ⋯ menu and choose an item ("Edit", "Snapshots", "Export", "Delete…"). */
    projectAction(name: string, item: string): Chainable<void>
  }
}
