// Real-pointer drags on the PI board, made the way a hand makes them.
//
// The drags these replace raced the app in two ways, and a lost race fails with
// "no request ever occurred" or a drop on the wrong target:
//
// - They let go mid-screen: `cy.get('body').realMouseUp()` releases at the
//   body's centre, so the browser moved the pointer off the target just before
//   the release (see `release`).
// - They jumped: press, one move, one move onto the target, release. dnd-kit
//   measures the droppables only after the drag goes live and React commits,
//   and a pointer that lands and lifts inside that window drops on whatever was
//   measured before.
//
// Whether a race was lost depended on when React rendered, which is why moving
// to React 19 made these tests fail more often. So here every step waits for the
// app to catch up: the press is measured after it lands (it may scroll), the drag
// counts as live only once its overlay shows, the pointer travels to the target
// in steps and settles there for two frames, and the release happens where the
// pointer is.
//
// Coordinates are the viewport's: the board scrolls inside its own panes, never
// the page, so moves are given relative to <body>, which sits at 0,0.

export interface Point {
  readonly x: number
  readonly y: number
}

export const centre = (el: Element): Point => {
  const r = el.getBoundingClientRect()
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
}

/** Where the pointer is, as far as these helpers moved it. */
let pointer: Point = { x: 0, y: 0 }

function moveTo(p: Point): void {
  cy.get('body', { log: false })
    // No scrollBehavior: each real-events command would otherwise scroll its
    // subject into view first, and a scroll mid-drag moves the targets.
    .realMouseMove(p.x, p.y, { scrollBehavior: false })
    .then(() => {
      pointer = p
    })
}

/**
 * Two animation frames in the app's window: React has committed what the last
 * event changed, and dnd-kit has measured what that commit put on screen.
 */
export function nextFrames(): void {
  cy.window({ log: false }).then(
    (win) =>
      new Cypress.Promise<void>((resolve) => {
        win.requestAnimationFrame(() => win.requestAnimationFrame(() => resolve()))
      }),
  )
}

/**
 * Press on *handle* and move past the board's 6 px activation distance, in the
 * small steps a hand makes. Yields the pointer once the drag is live, that is
 * once dnd-kit's overlay (the only `.cursor-grabbing` element) is on screen.
 */
export function grab(
  handle: () => Cypress.Chainable<JQuery<HTMLElement>>,
  options: { scrollBehavior?: false } = {},
): Cypress.Chainable<Point> {
  handle().then(($handle) => {
    cy.wrap($handle).realMouseDown(options)
    // Measured after the press: its scroll-into-view may have moved the handle.
    cy.wrap($handle).then(($pressed) => {
      pointer = centre($pressed[0])
      const from = pointer
      moveTo({ x: from.x + 3, y: from.y })
      moveTo({ x: from.x + 10, y: from.y })
      moveTo({ x: from.x + 20, y: from.y })
    })
  })
  cy.get('div.cursor-grabbing').should('be.visible')
  nextFrames()
  return cy.then(() => pointer)
}

/**
 * Bring the pointer to *to* in steps, then settle there: two frames, a 1 px
 * nudge and back, so the last move dnd-kit sees comes after it has measured
 * whatever the drag made appear.
 */
export function glideTo(to: Point, steps = 5): void {
  cy.then(() => {
    const from = pointer
    for (let i = 1; i <= steps; i++) {
      moveTo({
        x: Math.round(from.x + ((to.x - from.x) * i) / steps),
        y: Math.round(from.y + ((to.y - from.y) * i) / steps),
      })
    }
  })
  nextFrames()
  moveTo({ x: to.x + 1, y: to.y })
  moveTo(to)
  nextFrames()
}

/** The PI board's scroll viewport, measured now. */
function boardRect(): Cypress.Chainable<DOMRect> {
  return cy.get('[data-board-viewport]', { log: false }).then(($v) => $v[0].getBoundingClientRect())
}

/**
 * Bring the pointer down to the board's bottom edge, under its middle: where the
 * action tray rises (inTrayZone in src/utils/boardDrop.ts).
 */
export function glideToTray(): void {
  boardRect().then((r) => glideTo({ x: Math.round(r.left + r.width / 2), y: Math.round(r.bottom - 8) }))
}

/**
 * Bring the pointer down to the board's bottom *side* corner, beside the tray,
 * where a feature drag auto-scrolls the board down.
 */
export function glideToBottomCorner(side: 'left' | 'right'): void {
  boardRect().then((r) => glideTo({ x: Math.round(side === 'left' ? r.left + 40 : r.right - 40), y: Math.round(r.bottom - 8) }))
}

/** Glide onto the centre of *target*, measured only now, while the drag is live. */
export function glideOnto(target: () => Cypress.Chainable<JQuery<HTMLElement>>): void {
  target().then(($target) => glideTo(centre($target[0])))
}

/**
 * Let go, where the pointer is. realMouseUp releases at a point of its subject,
 * by default the centre, which for <body> is mid-screen. The browser then moves the
 * pointer there before the release, and whether dnd-kit drops on the target or
 * on mid-screen depends on whether React re-renders in between. That was most of
 * the old flakiness.
 *
 * dnd-kit swallows clicks for 50 ms after a drop; no person clicks that fast.
 */
export function release(): void {
  cy.then(() => {
    cy.get('body').realMouseUp({ x: pointer.x, y: pointer.y, scrollBehavior: false })
  })
  cy.wait(100)
}
