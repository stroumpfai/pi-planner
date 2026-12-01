describe('Edit lock lifecycle', () => {
  let projectId: string

  beforeEach(() => {
    cy.resetDb()
    cy.login()
    cy.request('POST', '/api/v1/projects/', { name: 'Lock Test' }).then((res) => {
      projectId = res.body.system_id
    })
  })

  it('Request Edit Mode → button becomes You • Editor and editing is enabled', () => {
    cy.openProject('Lock Test')
    cy.contains('button', /request edit mode/i).click()
    cy.contains(/you.*editor/i).should('be.visible')
    cy.contains('button', /\+ feature/i).should('not.be.disabled')
  })

  it('Release lock → button returns to Request Edit Mode', () => {
    cy.openProject('Lock Test')
    cy.contains('button', /request edit mode/i).click()
    cy.contains(/you.*editor/i).should('be.visible')
    cy.contains('button', /release/i).click()
    cy.contains('button', /request edit mode/i).should('be.visible')
    cy.contains('button', /\+ feature/i).should('be.disabled')
  })

  // The heartbeat beats only for a tab that saw input since its last beat (ADR 0018).
  function editWithFrozenClock() {
    cy.openProject('Lock Test')
    // Freeze time only after the page has loaded: a frozen clock stalls the
    // timers React Query needs to fetch the project list. The heartbeat interval
    // is created when isEditing flips true, which is still ahead of us here.
    cy.clock()
    cy.contains('button', /request edit mode/i).click()
    cy.contains(/you.*editor/i).should('be.visible')
    cy.intercept('POST', `/api/v1/projects/${projectId}/edit-lock/keepalive`).as('keepalive')
  }

  it('heartbeat fires keepalive after 1 minute of an editor at work', () => {
    editWithFrozenClock()
    cy.tick(10_000)
    cy.get('body').trigger('pointerdown')
    cy.tick(51_000)
    cy.wait('@keepalive')
  })

  it('heartbeat stays quiet while the editor is idle, so the lock can lapse', () => {
    editWithFrozenClock()
    cy.tick(5 * 61_000)
    cy.get('@keepalive.all').should('have.length', 0)
  })

  it('lock held by another user → Edit button shows Locked by and is not clickable', () => {
    // testuser2 is seeded alongside testuser by scripts/e2e.sh.
    cy.request('POST', '/api/v1/auth/logout')
    cy.request('POST', '/api/v1/auth/login', { username: 'testuser2', password: 'testpass' })
    cy.request('POST', `/api/v1/projects/${projectId}/edit-lock/acquire`)
    cy.request('POST', '/api/v1/auth/logout')

    cy.login()
    cy.openProject('Lock Test')
    cy.contains(/locked by/i).should('be.visible')
    cy.contains('button', /request edit mode/i).should('not.exist')
  })

  // Edit mode follows the lock, not the tab that asked for it (useEditMode), so a
  // second tab — or a reload — on a project whose lock you hold is editing too.
  it('a reload keeps edit mode while you hold the lock', () => {
    cy.openProject('Lock Test')
    cy.enterEditMode()
    cy.reload()
    cy.contains(/you.*editor/i).should('be.visible')
    cy.contains('button', /\+ feature/i).should('not.be.disabled')
  })

  it('a release elsewhere (another tab) ends edit mode here, and says so', () => {
    cy.openProject('Lock Test')
    cy.enterEditMode()
    // What another tab's Release sends; the release event reaches this tab.
    cy.request('POST', `/api/v1/projects/${projectId}/edit-lock/release`)
    cy.contains('Edit mode ended').should('be.visible')
    cy.contains('button', /request edit mode/i).should('be.visible')
    cy.contains('button', /\+ feature/i).should('be.disabled')
  })

  it("edit mode stays with its project: another project opens read-only", () => {
    cy.request('POST', '/api/v1/projects/', { name: 'Other Project' })
    cy.openProject('Lock Test')
    cy.enterEditMode()
    cy.contains('a', 'PI Planner').click()
    cy.contains('Other Project').click()
    cy.contains('button', /request edit mode/i).should('be.visible')
    cy.contains('button', /\+ feature/i).should('be.disabled')

    // Back through the home page to Lock Test: its lock is still ours, so its
    // edit mode comes back with it.
    cy.go('back')
    cy.go('back')
    cy.contains(/you.*editor/i).should('be.visible')
  })
})
