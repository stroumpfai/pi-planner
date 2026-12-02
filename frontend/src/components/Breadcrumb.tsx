import { Link } from 'react-router'
import type { Crumb } from '@/hooks/usePageLabels'

interface Props {
  readonly crumbs: readonly Crumb[]
}

const LEVEL = 'text-sm font-medium truncate max-w-[16rem]'

/** Where the user is, after the app name in the header; every level but the page itself is a link. */
export function Breadcrumb({ crumbs }: Props) {
  if (crumbs.length === 0) return null
  return (
    <nav aria-label="Breadcrumb" className="min-w-0">
      <ol className="flex items-center gap-3 min-w-0">
        {crumbs.map((crumb) => (
          <li key={`${crumb.label}:${crumb.to ?? ''}`} className="flex items-center gap-3 min-w-0">
            <span aria-hidden="true" className="text-gray-300 dark:text-gray-600">/</span>
            {crumb.to ? (
              <Link
                to={crumb.to}
                title={crumb.label}
                className={`${LEVEL} text-gray-600 dark:text-gray-300 hover:text-blue-600 dark:hover:text-blue-400`}
              >
                {crumb.label}
              </Link>
            ) : (
              <span aria-current="page" title={crumb.label} className={`${LEVEL} text-gray-900 dark:text-gray-100`}>
                {crumb.label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  )
}
