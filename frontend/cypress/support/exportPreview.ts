// The PNG and report dialogs preview the export live: they re-render it on the
// server as the options change (debounced), and Export saves the render the
// preview already holds instead of asking again. So "what did we export" is the
// newest render request, not "the request after the Export click" — that one
// may never be sent.

/** The fields of a cy.intercept interception read here (Cypress's own type sits
 * on a subpath its package exports do not expose). */
interface RenderCall {
  request: { url: string }
  response?: { statusCode: number; body: unknown }
}

/** Retry until the newest request on `alias` has its response and passes `check`. */
export function expectLatestRender(alias: string, check: (url: string, call: RenderCall) => void): void {
  cy.get(`@${alias}.all`).should((value) => {
    const calls = value as unknown as RenderCall[]
    expect(calls, `${alias} requests`).to.not.be.empty
    const latest = calls[calls.length - 1]
    expect(latest.response, 'latest render answered').to.exist
    check(latest.request.url, latest)
  })
}

/** Spy on the anchor click that downloads an export (the fallback the support
 * file forces by removing `showSaveFilePicker`); call after the page loaded. */
export function spyOnDownloads(): void {
  cy.window().then((win) => {
    cy.spy(win.HTMLAnchorElement.prototype, 'click').as('download')
  })
}

/** Export from the open dialog and wait for it to save and close. */
export function exportAndClose(): void {
  cy.get('[role="dialog"]').contains('button', /^Export$/).click()
  cy.get('[role="dialog"]').should('not.exist')
  cy.get('@download').should('have.been.calledOnce')
}
