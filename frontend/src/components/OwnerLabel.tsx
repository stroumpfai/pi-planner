import type { OwnerMark } from '@/utils/ownership'

interface Props {
  /** Referenced by the card's `aria-describedby`. */
  readonly id: string
  readonly mark: OwnerMark
}

/**
 * A card's owner in words, for assistive technology. The strip says it in
 * colour and the tooltip on hover; this says it to a screen reader, as the
 * description of the card's button — its name stays "<title> — open".
 */
export function OwnerLabel({ id, mark }: Props) {
  return <span id={id} className="sr-only">{mark.label}</span>
}

/** `aria-describedby` for a card: what is already there (dnd-kit's instructions), then the owner. */
export function describedBy(...ids: (string | undefined)[]): string {
  return ids.filter(Boolean).join(' ')
}
