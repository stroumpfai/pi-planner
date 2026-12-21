// Text must stay on its card, however long its words and however narrow the column.
// jsdom has no layout, so this is the one place that can measure it.

const LONG_WORD = 'Rechnungsstellungsschnittstellenkonfigurationsverwaltungsoberfläche'
const TITLES = [
  LONG_WORD,
  `Anbindung ${LONG_WORD} an das Kernsystem`,
  'snake_case_identifier_for_the_new_interface_component_v2_final',
]

/**
 * Every piece of text inside a *card* whose visible part, after the clipping of
 * its overflow-hidden ancestors, lies more than 1 px outside the card.
 */
function textOutsideCards(win: Window, cardSelector: string): string[] {
  const out: string[] = []
  win.document.querySelectorAll<HTMLElement>(cardSelector).forEach((card) => {
    const c = card.getBoundingClientRect()
    const walker = win.document.createTreeWalker(card, NodeFilter.SHOW_TEXT)
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!n.textContent?.trim()) continue
      const range = win.document.createRange()
      range.selectNodeContents(n)
      for (const r of Array.from(range.getClientRects())) {
        let { left, right, top, bottom } = r
        for (let el = n.parentElement; el; el = el.parentElement) {
          const cs = win.getComputedStyle(el)
          const b = el.getBoundingClientRect()
          if (cs.overflowX !== 'visible') { left = Math.max(left, b.left); right = Math.min(right, b.right) }
          if (cs.overflowY !== 'visible') { top = Math.max(top, b.top); bottom = Math.min(bottom, b.bottom) }
          if (el === card) break
        }
        if (right <= left || bottom <= top) continue
        const dx = Math.max(c.left - left, right - c.right)
        const dy = Math.max(c.top - top, bottom - c.bottom)
        if (dx > 1 || dy > 1) out.push(`"${n.textContent.slice(0, 30)}" leaves its card by ${Math.max(dx, dy).toFixed(1)}px`)
      }
    }
  })
  return out
}

describe('Card text stays on its card', () => {
  let projectId: string

  beforeEach(() => {
    cy.resetDb()
    cy.login()
    cy.request('POST', '/api/v1/projects/', { name: 'Overflow' }).then((p) => {
      projectId = p.body.system_id
      cy.request('POST', `/api/v1/projects/${projectId}/pis`, { name: 'Q1' }).then((pi) => {
        cy.request('POST', `/api/v1/pis/${pi.body.system_id}/swimlines`, { name: 'Team' }).then((sl) => {
          TITLES.forEach((title, i) => {
            cy.request('POST', `/api/v1/projects/${projectId}/features`, { title, id: 900001 + i }).then((f) => {
              const parent = { parent_feature_system_id: f.body.system_id }
              // Bugs with an ID and a 0.5 effort ("0.5pts", the widest pill): the widest line a story has.
              const ids: string[] = []
              TITLES.forEach((t, j) => {
                cy.request('POST', `/api/v1/projects/${projectId}/pbis`, { title: t, id: 1000 + i * 10 + j, effort: 0.5, item_type: 'bug', ...parent })
                  .then((r) => { ids.push(r.body.system_id) })
              })
              if (i === 2) return // stays in the backlog
              cy.request('PATCH', `/api/v1/features/${f.body.system_id}`, { location: 'pi', pi_id: pi.body.system_id, swimlane_id: sl.body.system_id })
              cy.then(() => {
                cy.request('POST', `/api/v1/swimlines/${sl.body.system_id}/groups`, {
                  name: title.slice(0, 100), feature_system_id: f.body.system_id, pbi_ids: ids.slice(0, 2), sprint_index: i,
                })
                // A lone story: its group carries the story's own title (once: names are unique per swimlane).
                if (i === 0) cy.request('POST', `/api/v1/swimlines/${sl.body.system_id}/groups`, {
                  name: TITLES[2], feature_system_id: f.body.system_id, pbi_ids: [ids[2]], sprint_index: i + 2,
                })
              })
            })
          })
        })
      })
    })
  })

  it('on the board in narrow sprint columns, and in the backlog column', () => {
    cy.viewport(1000, 800) // sprint columns at their 8rem minimum
    cy.openProject('Overflow')
    cy.openPI('Q1')
    cy.contains('Team').should('be.visible')
    cy.get('button[title="Select PBIs to group"]').each(($b) => $b[0].click())
    cy.get('[data-testid="backlog-list"] button[title="Show PBIs"]').click()
    cy.get('[aria-label^="Group "]').should('have.length', 2) // the lone story has no group header

    cy.window().then((win) => {
      // Every card and card face (rounded-xl2), every story row of a group (rounded-lg).
      expect(textOutsideCards(win, '[class*="rounded-xl2"]')).to.deep.equal([])
      expect(textOutsideCards(win, '[class*="rounded-lg"]')).to.deep.equal([])
    })
  })
})
