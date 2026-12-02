import { vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AxiosError, type AxiosResponse } from 'axios'
import App from '../../App'

import userEvent from '@testing-library/user-event'

const fakeUser = { username: 'admin', display_name: 'Admin', is_admin: true }

// The header names the open project or team; these specs route on ids alone.
// Each lookup is a vi.fn so a spec can make one 404, the way a stale bookmark does.
const notFound = new AxiosError('Not Found', 'ERR_BAD_REQUEST', undefined, undefined, { status: 404 } as AxiosResponse)
const useProjectMock = vi.fn((_id: string): { data: undefined; error: unknown } => ({ data: undefined, error: null }))
const useTeamReadMock = vi.fn((_id: string): { data: undefined; error: unknown } => ({ data: undefined, error: null }))
const usePIsMock = vi.fn((_id: string): { data: { system_id: string }[] | undefined } => ({ data: undefined }))
vi.mock('@/hooks/useProjects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/useProjects')>()),
  useProject: (id: string) => useProjectMock(id),
}))
vi.mock('@/hooks/useTeams', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/useTeams')>()),
  useTeamRead: (id: string) => useTeamReadMock(id),
}))
vi.mock('@/hooks/usePIs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/usePIs')>()),
  usePIs: (id: string) => usePIsMock(id),
}))
// The breadcrumb names the open calendar; its labels are usePageLabels' own spec.
vi.mock('@/hooks/useHolidays', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/useHolidays')>()),
  useHolidayCalendars: () => ({ data: undefined }),
}))
vi.mock('@/hooks/useAuth', () => ({
  useCurrentUser: vi.fn(),
  useLogout: vi.fn(),
  useLogin: vi.fn(),
}))
vi.mock('@/hooks/useSSE', () => ({ useSSE: vi.fn(), useTeamSSE: vi.fn() }))
vi.mock('@/pages/ProjectListPage', () => ({ ProjectListPage: () => <div>project list</div> }))
vi.mock('@/pages/BacklogPage', () => ({ BacklogPage: () => <div>backlog</div> }))
vi.mock('@/pages/PIBoardPage', () => ({ PIBoardPage: ({ piId }: { piId: string }) => <div>pi board {piId}</div> }))
vi.mock('@/pages/CalendarsPage', () => ({ CalendarsPage: () => <div>calendars page</div> }))
vi.mock('@/pages/LoginPage', () => ({ LoginPage: () => <div>login page</div> }))
vi.mock('@/components/PIListPanel', () => ({ PIListPanel: () => null }))
vi.mock('@/components/EditLockButton', () => ({ EditLockButton: () => <div>edit lock</div> }))
vi.mock('@/pages/TeamPage', () => ({ TeamPage: ({ view }: { view: string }) => <div>team page {view}</div> }))

import { useCurrentUser, useLogout } from '@/hooks/useAuth'
import { withRouter } from '@/test/router'

function renderAt(path = '/') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={qc}>{withRouter(<App />, path)}</QueryClientProvider>)
}

const location = () => screen.getByTestId('location')

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(useCurrentUser).mockReturnValue({ data: null, isLoading: false, isError: true } as unknown as ReturnType<typeof useCurrentUser>)
  vi.mocked(useLogout).mockReturnValue({ mutate: vi.fn() } as unknown as ReturnType<typeof useLogout>)
  useProjectMock.mockReturnValue({ data: undefined, error: null })
  useTeamReadMock.mockReturnValue({ data: undefined, error: null })
  usePIsMock.mockReturnValue({ data: undefined })
})

function signedIn() {
  vi.mocked(useCurrentUser).mockReturnValue(
    { data: fakeUser, isLoading: false, isError: false } as unknown as ReturnType<typeof useCurrentUser>,
  )
}

describe('App', () => {
  it('shows login page when unauthenticated', async () => {
    renderAt()
    await waitFor(() => expect(screen.getByText('login page')).toBeInTheDocument())
  })

  it('keeps a deep link through the login page, so signing in lands on it', () => {
    renderAt('/projects/p-1/pis/pi-1')
    expect(screen.getByText('login page')).toBeInTheDocument()
    expect(location()).toHaveTextContent('/projects/p-1/pis/pi-1')
  })

  it('renders header with PI Planner when authenticated', async () => {
    signedIn()
    renderAt()
    await waitFor(() => expect(screen.getByText('PI Planner')).toBeInTheDocument())
    expect(screen.getByRole('button', { name: /sign out/i })).toBeInTheDocument()
  })

  it('signing out calls logout.mutate and returns to the home URL', async () => {
    const logoutMutate = vi.fn((_: unknown, opts?: { onSuccess?: () => void }) => opts?.onSuccess?.())
    signedIn()
    vi.mocked(useLogout).mockReturnValue({ mutate: logoutMutate } as unknown as ReturnType<typeof useLogout>)
    renderAt('/teams/t-1/capacity')
    await userEvent.click(screen.getByRole('button', { name: /sign out/i }))
    expect(logoutMutate).toHaveBeenCalled()
    expect(location()).toHaveTextContent(/^\/$/)
  })

  it('the PI Planner home button goes to the project list', async () => {
    signedIn()
    renderAt('/projects/p-1')
    await userEvent.click(screen.getByRole('link', { name: /pi planner/i }))
    expect(location()).toHaveTextContent(/^\/$/)
    expect(screen.getByText('project list')).toBeInTheDocument()
  })

  it.each([
    ['/', 'project list'],
    ['/projects/p-1', 'backlog'],
    ['/teams/t-1/capacity', 'team page capacity'],
    ['/calendars', 'calendars page'],
    ['/calendars/c-1', 'calendars page'],
  ])('routes %s to the %s', (path, text) => {
    signedIn()
    renderAt(path)
    expect(screen.getByText(text)).toBeInTheDocument()
  })

  it('opens a PI board from its URL once the PI is in the project list', () => {
    signedIn()
    usePIsMock.mockReturnValue({ data: [{ system_id: 'pi-1' }] })
    renderAt('/projects/p-1/pis/pi-1')
    expect(screen.getByText('pi board pi-1')).toBeInTheDocument()
  })

  it('falls back to the backlog URL when the PI is not in the project', async () => {
    signedIn()
    usePIsMock.mockReturnValue({ data: [{ system_id: 'pi-other' }] })
    renderAt('/projects/p-1/pis/pi-gone')
    await waitFor(() => expect(location()).toHaveTextContent(/^\/projects\/p-1$/))
    expect(screen.getByText('backlog')).toBeInTheDocument()
  })

  it.each([
    ['/teams/t-1', 'a bare team URL'],
    ['/teams/t-1/not-a-view', 'an unknown team view'],
  ])('redirects %s (%s) to Members', async (path) => {
    signedIn()
    renderAt(path)
    await waitFor(() => expect(location()).toHaveTextContent('/teams/t-1/members'))
    expect(screen.getByText('team page members')).toBeInTheDocument()
  })

  it('says so when a bookmarked project no longer exists', () => {
    signedIn()
    useProjectMock.mockReturnValue({ data: undefined, error: notFound })
    renderAt('/projects/p-gone')
    expect(screen.getByText('This project no longer exists')).toBeInTheDocument()
    expect(screen.queryByText('backlog')).not.toBeInTheDocument()
  })

  it('says so when a bookmarked team no longer exists', () => {
    signedIn()
    useTeamReadMock.mockReturnValue({ data: undefined, error: notFound })
    renderAt('/teams/t-gone/members')
    expect(screen.getByText('This team no longer exists')).toBeInTheDocument()
  })

  it('shows Page not found for an unknown path, with a way home', async () => {
    signedIn()
    renderAt('/no/such/page')
    expect(screen.getByText('Page not found')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('link', { name: /go to projects/i }))
    expect(location()).toHaveTextContent(/^\/$/)
  })

  it('offers no edit lock in a team view', () => {
    /* Team data is edited without the project lock (teams.md §4.1), so the button
       stays gated on the project id in the URL — "any active thing" would be wrong. */
    signedIn()
    renderAt('/teams/t-1/members')
    expect(screen.getByText('team page members')).toBeInTheDocument()
    expect(screen.queryByText('edit lock')).not.toBeInTheDocument()
  })

  it('offers the edit lock in a project view', () => {
    signedIn()
    renderAt('/projects/p-1')
    expect(screen.getByText('edit lock')).toBeInTheDocument()
  })
})
