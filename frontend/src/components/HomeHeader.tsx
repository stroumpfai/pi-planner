import { Link } from 'react-router'
import { paths, type HomeView } from '@/routes/paths'
import { ImportMenu } from '@/components/ImportMenu'

interface Props {
  readonly view: HomeView
  readonly onViewChange: (view: HomeView) => void
  readonly projectCount: number
  readonly teamCount: number
  readonly canEdit: boolean
  readonly onNewTeam: () => void
  readonly onNewProject: () => void
}

export const HOME_PANEL_ID = 'home-perspective'
const tabId = (view: HomeView) => `home-tab-${view}`

const TAB = 'px-3.5 py-1.5 rounded-md text-[13px] transition-colors'
const TAB_ON = 'bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 font-semibold shadow-sm'
const TAB_OFF = 'text-gray-600 dark:text-gray-300 font-medium hover:text-gray-900 dark:hover:text-gray-100'

/**
 * The home page's title row: which perspective you look through, and the page's
 * actions. Both perspectives share it, so switching moves nothing above the cards.
 */
export function HomeHeader({ view, onViewChange, projectCount, teamCount, canEdit, onNewTeam, onNewProject }: Props) {
  const tab = (value: HomeView, label: string, count: number) => (
    <button
      type="button"
      role="tab"
      id={tabId(value)}
      aria-selected={view === value}
      aria-controls={HOME_PANEL_ID}
      onClick={() => onViewChange(value)}
      className={`${TAB} ${view === value ? TAB_ON : TAB_OFF}`}
    >
      {label} · {count}
    </button>
  )

  return (
    <div className="flex items-center justify-between gap-3 flex-wrap mb-2">
      <div className="flex items-center gap-4 flex-wrap">
        <h1 className="text-[22px] font-bold text-gray-900 dark:text-gray-100">Home</h1>
        <div role="tablist" aria-label="Perspective" className="inline-flex gap-0.5 p-[3px] rounded-lg bg-gray-200/80 dark:bg-gray-800">
          {tab('projects', 'Projects', projectCount)}
          {tab('teams', 'Teams', teamCount)}
        </div>
      </div>
      <div className="flex items-center gap-2 flex-wrap">
        {/* Calendars belong to no team or project, but every team uses them (public-holidays.md §6.1). */}
        <Link to={paths.calendars()} className="px-2 py-2 text-[13px] text-blue-700 dark:text-blue-400 hover:underline">
          Holiday calendars
        </Link>
        {canEdit && (
          <>
            <ImportMenu />
            <button
              type="button"
              onClick={onNewTeam}
              className="px-4 py-2 text-sm font-medium text-blue-700 dark:text-blue-300 bg-canvas shadow-soft-sm hover:shadow-soft rounded-lg transition-shadow"
            >
              + New Team
            </button>
            <button
              type="button"
              onClick={onNewProject}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
            >
              + New Project
            </button>
          </>
        )}
      </div>
    </div>
  )
}

export const homeTabId = tabId
