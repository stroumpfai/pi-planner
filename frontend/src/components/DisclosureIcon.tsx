interface Props {
  /** Open points down; closed points right. */
  readonly open: boolean
  /** A colour of its own, such as text-gray-400; without it, the text's colour. */
  readonly className?: string
}

/**
 * The open/closed triangle of a collapsible section: one shape, turned 90° when
 * open, in the colour of its text. An SVG, not "▶": that character has an emoji
 * form, which Windows and macOS draw as a blue Play button.
 */
export function DisclosureIcon({ open, className = '' }: Props) {
  return (
    <svg
      viewBox="0 0 10 10"
      aria-hidden="true"
      data-open={open}
      className={`inline-block w-2.5 h-2.5 shrink-0 fill-current transition-transform ${open ? 'rotate-90' : ''} ${className}`}
    >
      <path d="M3 1.5 8 5 3 8.5Z" />
    </svg>
  )
}
