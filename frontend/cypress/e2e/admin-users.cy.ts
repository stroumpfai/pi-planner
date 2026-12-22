describe('User management and RBAC', () => {
  let projectId: string

  beforeEach(() => {
    cy.resetDb()
    cy.login()
    cy.request('POST', '/api/v1/projects/', { name: 'RBAC Test' }).then((res) => {
      projectId = res.body.system_id
      cy.request('POST', `/api/v1/projects/${projectId}/features`, { title: 'Existing Feature' })
    })
  })

  function openUserManagement() {
    cy.visit('/')
    cy.get('button[title="Manage users"]').click()
    cy.get('[role="dialog"]').should('be.visible')
  }

  it('admin can open user management and sees the seeded accounts', () => {
    openUserManagement()
    cy.get('[role="dialog"]').within(() => {
      cy.contains('testuser').should('be.visible')
      cy.contains('testuser2').should('be.visible')
    })
  })

  it('admin creates a reader account, whose generated password logs in', () => {
    openUserManagement()
    cy.get('[role="dialog"]').within(() => {
      cy.contains('button', /add user/i).click()
      cy.get('#new-user-username').type('newreader')
      cy.get('#new-user-display-name').type('New Reader')
      cy.get('#new-user-role').select('reader')
      cy.get('input[type="password"]').should('not.exist')
      cy.contains('button', /create user/i).click()
    })
    cy.contains('[role="dialog"]', 'Password for newreader').within(() => {
      cy.get('code').invoke('text').as('password', { type: 'static' })
      cy.contains('button', /i've copied it/i).click()
    })
    cy.contains('[role="dialog"]', 'Password for newreader').should('not.exist')
    cy.contains('newreader').should('be.visible')

    cy.request('POST', '/api/v1/auth/logout')
    cy.get<string>('@password').then((password) => cy.login('newreader', password))
    cy.request('/api/v1/auth/me').its('body.username').should('eq', 'newreader')
  })

  it('admin resets a password: the old one stops working, the new one logs in', () => {
    cy.request('POST', '/api/v1/users/', { username: 'forgetful', role: 'reader' })
      .its('body.password').as('oldPassword', { type: 'static' })
    openUserManagement()
    cy.get('[role="dialog"]').contains('button', 'forgetful').click()
    cy.get('[role="dialog"]').contains('button', /^Reset password$/).click()
    cy.contains('[role="dialog"]', 'Reset the password of forgetful?')
      .contains('button', /^Reset password$/).click()
    cy.contains('[role="dialog"]', 'New password for forgetful').within(() => {
      cy.get('code').invoke('text').as('newPassword', { type: 'static' })
      cy.contains('button', /i've copied it/i).click()
    })

    cy.request('POST', '/api/v1/auth/logout')
    cy.get<string>('@oldPassword').then((password) => {
      cy.request({
        method: 'POST',
        url: '/api/v1/auth/login',
        body: { username: 'forgetful', password },
        failOnStatusCode: false,
      }).its('status').should('eq', 401)
    })
    cy.get<string>('@newPassword').then((password) => cy.login('forgetful', password))
    cy.request('/api/v1/auth/me').its('body.username').should('eq', 'forgetful')
  })

  // The single-writer rule is enforced per role: a reader can never take the lock.
  it('a reader sees the board read-only and cannot request the edit lock', () => {
    cy.request('POST', '/api/v1/users/', {
      username: 'readonly',
      display_name: 'Read Only',
      role: 'reader',
    }).its('body.password').then((password: string) => {
      cy.request('POST', '/api/v1/auth/logout')
      cy.login('readonly', password)
    })

    cy.openProject('RBAC Test')
    cy.contains('Existing Feature').should('be.visible')
    cy.contains('button', /request edit mode/i).should('not.exist')
    cy.contains('button', /\+ feature/i).should('be.disabled')
    cy.get('button[title="Manage users"]').should('not.exist')
  })

  it('an editor can take the lock but cannot manage users', () => {
    cy.request('POST', '/api/v1/auth/logout')
    cy.login('testuser2', 'testpass')   // seeded with the editor role

    cy.openProject('RBAC Test')
    cy.get('button[title="Manage users"]').should('not.exist')
    cy.enterEditMode()
    cy.contains('button', /\+ feature/i).should('not.be.disabled')
  })
})
