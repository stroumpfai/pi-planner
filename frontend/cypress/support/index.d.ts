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
    /** Open the PI board's Export menu and choose an item ("CSV file", "PNG image", "Reports"). */
    openExport(item: string): Chainable<void>
  }
}
