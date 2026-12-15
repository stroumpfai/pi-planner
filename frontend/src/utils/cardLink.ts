/**
 * A whole home-page card opens what it shows, by the "stretched link" pattern: the
 * card's name link draws an invisible ::after over the card, so a click anywhere on
 * it follows that one real link — middle-click and Ctrl+click still open a new tab,
 * and keyboard and screen-reader users meet one link, not a clickable <div>.
 *
 * Anything else interactive on the card (the ⋯, the team pill, the Azure link) is
 * `relative z-10`, so it sits above the overlay and keeps its own click.
 */

/** On the card: positions the overlay, and shows the focus ring when the link has it. */
export const CARD_LINK_HOST =
  'group relative cursor-pointer has-[.card-link:focus-visible]:ring-2 has-[.card-link:focus-visible]:ring-blue-500'

/** On the name link: the overlay, and no focus ring of its own (the card shows it). */
export const CARD_LINK = "card-link after:absolute after:inset-0 after:rounded-xl after:content-[''] focus-visible:outline-hidden"
