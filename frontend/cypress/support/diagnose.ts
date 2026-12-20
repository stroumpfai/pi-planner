// When a test fails, print what the page saw to the run's log: its URL, the text
// on screen, console errors, uncaught errors and slow resources. A timeout says
// only what never appeared; this says why (scripts/e2e.sh keeps the log).
type Win = Window & typeof globalThis & { __diag?: string[] }

Cypress.on('window:before:load', (aut) => {
  const win = aut as unknown as Win
  const t0 = Date.now()
  const diag: string[] = []
  win.__diag = diag
  const stamp = () => `+${Date.now() - t0}ms`
  const origError = win.console.error.bind(win.console)
  win.console.error = (...args: unknown[]) => {
    diag.push(`${stamp()} console.error ${args.map(String).join(' ').slice(0, 400)}`)
    origError(...args)
  }
  // Capture phase: a script or stylesheet that fails to load fires a non-bubbling
  // error on its element, and a failed module leaves the page blank without one
  // word in the console.
  win.addEventListener('error', (e) => {
    const el = e.target as (HTMLScriptElement & HTMLLinkElement) | null
    const src = el && el !== (win as unknown) ? el.src || el.href || el.tagName : ''
    diag.push(`${stamp()} error ${e.message ?? ''} ${(e as ErrorEvent).filename ?? ''} ${src ?? ''}`)
  }, true)
  win.addEventListener('unhandledrejection', (e) => diag.push(`${stamp()} unhandledrejection ${String(e.reason).slice(0, 400)}`))
})

afterEach(function () {
  if (this.currentTest?.state !== 'failed') return
  cy.window({ log: false }).then((aut) => {
    const win = aut as unknown as Win
    const res = win.performance.getEntriesByType('resource') as PerformanceResourceTiming[]
    const failed = res
      .filter((r) => r.responseStatus !== 200 && r.responseStatus !== 204 && r.responseStatus !== 304)
      .map((r) => `status ${r.responseStatus} ${Math.round(r.startTime)}+${Math.round(r.duration)}ms ${r.name}`)
    const slow = res
      .filter((r) => r.duration > 500)
      .map((r) => `${Math.round(r.startTime)}+${Math.round(r.duration)}ms ${r.name}`)
    const nav = win.performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
    const lines = [
      `DIAG ${this.currentTest?.fullTitle()}`,
      `url ${win.location.href}`,
      `nav load ${nav ? Math.round(nav.loadEventEnd) : '?'}ms, resources ${res.length}`,
      `body: ${(win.document.body?.innerText ?? '').replace(/\s+/g, ' ').slice(0, 300)}`,
      ...failed.slice(0, 20),
      ...slow.slice(0, 10).map((s) => `slow ${s}`),
      ...(win.__diag ?? []).slice(0, 40),
    ]
    cy.task('log', lines.join('\n'), { log: false })
  })
})
