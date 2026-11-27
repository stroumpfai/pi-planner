// The PI Planner mark: three staggered swimlanes, as features sit on the roadmap.
// Drawn inline, so it ships in the bundle and needs no network. The same shapes
// live in src/assets/logo.svg (the browser-tab icon) and in
// backend/app/services/branding.py (PDF reports, HTML dashboard) — keep all three
// in step.

interface Props {
  /** Size and colour via utility classes; the square takes `currentColor`. */
  readonly className?: string
  /** Accessible name; omit when the logo sits next to the app's name. */
  readonly title?: string
}

export function AppLogo({ className = 'w-6 h-6 text-blue-600 dark:text-blue-500', title }: Props) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 32 32"
      className={className}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      <rect x="1" y="1" width="30" height="30" rx="7" fill="currentColor" />
      <rect x="6" y="8" width="14" height="4" rx="2" fill="#ffffff" />
      <rect x="11" y="14" width="15" height="4" rx="2" fill="#ffffff" />
      <rect x="6" y="20" width="10" height="4" rx="2" fill="#ffffff" fillOpacity="0.7" />
    </svg>
  )
}
