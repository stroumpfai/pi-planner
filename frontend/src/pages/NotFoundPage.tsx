import { isAxiosError } from 'axios'
import { Link } from 'react-router'
import { paths } from '@/routes/paths'

interface Props {
  /** What the URL pointed at, e.g. "project". Omitted for an unknown path. */
  readonly what?: string
}

/** A bookmark or typed URL whose target is gone (or never existed). */
export function isNotFoundError(error: unknown): boolean {
  const status = isAxiosError(error) ? error.response?.status : undefined
  return status === 404 || status === 422
}

export function NotFoundPage({ what }: Props) {
  return (
    <div className="flex-1 flex items-center justify-center p-6">
      <div className="bg-canvas shadow-soft rounded-xl p-6 max-w-md text-center space-y-3">
        <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
          {what ? `This ${what} no longer exists` : 'Page not found'}
        </h2>
        <p className="text-sm text-gray-500 dark:text-gray-400">
          {what
            ? `The link may point at a ${what} that was deleted.`
            : 'Nothing lives at this address.'}
        </p>
        <Link
          to={paths.home()}
          className="inline-block px-3 py-1.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md"
        >
          Go to projects
        </Link>
      </div>
    </div>
  )
}
