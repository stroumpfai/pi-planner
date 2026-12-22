import { vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { UserManagementModal } from '../UserManagementModal'
import * as usersService from '@/services/users'
import { useAuthStore } from '@/stores/authStore'
import { useToastStore } from '@/stores/toastStore'

const stamps = { created_at: '2026-01-01T00:00:00Z', last_login_at: null, password_changed_at: null }

vi.mock('@/services/users')
const mockApi = vi.mocked(usersService.usersApi)

function makeWrapper() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  )
}

const fakeAdmin = {
  username: 'admin', display_name: 'Administrator', role: 'admin' as const,
  created_at: '2026-08-10T09:00:00+00:00',
  last_login_at: '2026-08-17T16:05:00+00:00',
  password_changed_at: '2026-08-12T11:30:00+00:00',
}
const fakeEditor = {
  username: 'alice', display_name: 'Alice', role: 'editor' as const,
  created_at: '2026-08-11T09:00:00+00:00',
  last_login_at: '2026-08-16T08:15:00+00:00',
  password_changed_at: null,
}
// Never logged in, never changed their password — both nullable stamps render as 'Never'.
const fakeReader = {
  username: 'bob', display_name: 'Bob', role: 'reader' as const,
  created_at: '2026-08-12T09:00:00+00:00',
  last_login_at: null,
  password_changed_at: null,
}

const toastMessages = () => useToastStore.getState().toasts.map((t) => t.message)

describe('UserManagementModal', () => {
  const onClose = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    useAuthStore.setState({ user: { username: 'admin', display_name: 'Administrator', role: 'admin', ...stamps } })
    useToastStore.setState({ toasts: [] })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  // ── Rendering ───────────────────────────────────────────────────────────────

  it('renders user list from API', async () => {
    mockApi.list = vi.fn().mockResolvedValue([fakeAdmin, fakeEditor, fakeReader])
    render(<UserManagementModal open onClose={onClose} />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getAllByText('admin').length).toBeGreaterThan(0))
    expect(screen.getByText('alice')).toBeInTheDocument()
    expect(screen.getByText('bob')).toBeInTheDocument()
  })

  it('shows loading state while fetching', () => {
    mockApi.list = vi.fn().mockReturnValue(new Promise(() => {}))
    render(<UserManagementModal open onClose={onClose} />, { wrapper: makeWrapper() })
    expect(screen.getByText('Loading…')).toBeInTheDocument()
  })

  it('does not fetch when closed', () => {
    mockApi.list = vi.fn().mockResolvedValue([])
    render(<UserManagementModal open={false} onClose={onClose} />, { wrapper: makeWrapper() })
    expect(mockApi.list).not.toHaveBeenCalled()
  })

  it('shows role badges', async () => {
    mockApi.list = vi.fn().mockResolvedValue([fakeAdmin, fakeEditor, fakeReader])
    render(<UserManagementModal open onClose={onClose} />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getAllByText('admin').length).toBeGreaterThan(0))
    const badges = screen.getAllByText(/^(admin|editor|reader)$/i)
    expect(badges.length).toBeGreaterThanOrEqual(3)
  })

  // ── Expand / collapse card ──────────────────────────────────────────────────

  it('expands a user card on click to show edit form', async () => {
    mockApi.list = vi.fn().mockResolvedValue([fakeEditor])
    render(<UserManagementModal open onClose={onClose} />, { wrapper: makeWrapper() })
    await waitFor(() => screen.getByText('alice'))
    await userEvent.click(screen.getByText('alice'))
    expect(screen.getByText('Display name')).toBeInTheDocument()
    expect(screen.getByText('Role')).toBeInTheDocument()
    expect(screen.getByText('Reset password')).toBeInTheDocument()
  })

  it('expanded card shows account timestamps', async () => {
    mockApi.list = vi.fn().mockResolvedValue([fakeEditor])
    render(<UserManagementModal open onClose={onClose} />, { wrapper: makeWrapper() })
    await waitFor(() => screen.getByText('alice'))
    await userEvent.click(screen.getByText('alice'))

    expect(screen.getByText('Created:')).toBeInTheDocument()
    expect(screen.getByText('Last login:')).toBeInTheDocument()
    expect(screen.getByText('Password changed:')).toBeInTheDocument()
    // Both created_at and last_login_at render a date; the exact wall clock
    // depends on the runner's TZ, so assert the stable parts only.
    expect(screen.getAllByText(/\d{2}\.08\.2026 \d{2}:\d{2}/).length).toBe(2)
  })

  it('renders Never for a user who has not logged in or changed their password', async () => {
    mockApi.list = vi.fn().mockResolvedValue([fakeReader])
    render(<UserManagementModal open onClose={onClose} />, { wrapper: makeWrapper() })
    await waitFor(() => screen.getByText('bob'))
    await userEvent.click(screen.getByText('bob'))

    expect(screen.getAllByText('Never')).toHaveLength(2)
  })

  it('does not show timestamps on a collapsed card', async () => {
    mockApi.list = vi.fn().mockResolvedValue([fakeEditor])
    render(<UserManagementModal open onClose={onClose} />, { wrapper: makeWrapper() })
    await waitFor(() => screen.getByText('alice'))
    expect(screen.queryByText('Last login:')).not.toBeInTheDocument()
  })

  // ── Self-row guards ─────────────────────────────────────────────────────────

  it('shows text instead of role dropdown for current user card', async () => {
    mockApi.list = vi.fn().mockResolvedValue([fakeAdmin])
    render(<UserManagementModal open onClose={onClose} />, { wrapper: makeWrapper() })
    // fakeAdmin has username='admin' and role badge='admin' → getAllByText to avoid ambiguity
    await waitFor(() => expect(screen.getAllByText('admin').length).toBeGreaterThan(0))
    await userEvent.click(screen.getAllByText('admin')[0])
    expect(screen.getByText('You cannot change your own role')).toBeInTheDocument()
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    expect(screen.getByText(/use "change password"/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^reset password$/i })).not.toBeInTheDocument()
  })

  it('Delete button is disabled for current user card', async () => {
    mockApi.list = vi.fn().mockResolvedValue([fakeAdmin])
    render(<UserManagementModal open onClose={onClose} />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getAllByText('admin').length).toBeGreaterThan(0))
    await userEvent.click(screen.getAllByText('admin')[0])
    expect(screen.getByRole('button', { name: /delete/i })).toBeDisabled()
  })

  // ── Delete flow ─────────────────────────────────────────────────────────────

  it('clicking Delete on non-self opens confirm dialog', async () => {
    mockApi.list = vi.fn().mockResolvedValue([fakeEditor])
    render(<UserManagementModal open onClose={onClose} />, { wrapper: makeWrapper() })
    await waitFor(() => screen.getByText('alice'))
    await userEvent.click(screen.getByText('alice'))
    await userEvent.click(screen.getByRole('button', { name: /delete/i }))
    expect(screen.getByText(/delete alice\?/i)).toBeInTheDocument()
  })

  it('confirming delete calls delete API', async () => {
    mockApi.list = vi.fn().mockResolvedValue([fakeEditor])
    mockApi.delete = vi.fn().mockResolvedValue(undefined)
    render(<UserManagementModal open onClose={onClose} />, { wrapper: makeWrapper() })
    await waitFor(() => screen.getByText('alice'))
    await userEvent.click(screen.getByText('alice'))
    await userEvent.click(screen.getByRole('button', { name: /delete/i }))
    // ConfirmDialog is the last dialog in the DOM
    const dialogs = screen.getAllByRole('dialog')
    await userEvent.click(within(dialogs[dialogs.length - 1]).getByRole('button', { name: /delete/i }))
    await waitFor(() => expect(mockApi.delete).toHaveBeenCalledWith('alice'))
  })

  it('cancelling delete does not call API', async () => {
    mockApi.list = vi.fn().mockResolvedValue([fakeEditor])
    mockApi.delete = vi.fn()
    render(<UserManagementModal open onClose={onClose} />, { wrapper: makeWrapper() })
    await waitFor(() => screen.getByText('alice'))
    await userEvent.click(screen.getByText('alice'))
    await userEvent.click(screen.getByRole('button', { name: /delete/i }))
    const dialogs = screen.getAllByRole('dialog')
    await userEvent.click(within(dialogs[dialogs.length - 1]).getByRole('button', { name: /cancel/i }))
    expect(mockApi.delete).not.toHaveBeenCalled()
  })

  // ── Add User form ───────────────────────────────────────────────────────────

  it('shows Add User toggle button', async () => {
    mockApi.list = vi.fn().mockResolvedValue([])
    render(<UserManagementModal open onClose={onClose} />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getByRole('button', { name: /^add user$/i })).toBeInTheDocument())
  })

  it('clicking Add User shows create form', async () => {
    mockApi.list = vi.fn().mockResolvedValue([])
    render(<UserManagementModal open onClose={onClose} />, { wrapper: makeWrapper() })
    await waitFor(() => screen.getByRole('button', { name: /^add user$/i }))
    await userEvent.click(screen.getByRole('button', { name: /^add user$/i }))
    expect(screen.getByRole('button', { name: /create user/i })).toBeInTheDocument()
  })

  it('shows validation errors when creating with empty username', async () => {
    mockApi.list = vi.fn().mockResolvedValue([])
    render(<UserManagementModal open onClose={onClose} />, { wrapper: makeWrapper() })
    await waitFor(() => screen.getByRole('button', { name: /^add user$/i }))
    await userEvent.click(screen.getByRole('button', { name: /^add user$/i }))
    await userEvent.click(screen.getByRole('button', { name: /create user/i }))
    await waitFor(() => expect(screen.getByText('Username is required')).toBeInTheDocument())
  })

  it('has no password fields: the server generates the password', async () => {
    mockApi.list = vi.fn().mockResolvedValue([])
    render(<UserManagementModal open onClose={onClose} />, { wrapper: makeWrapper() })
    await waitFor(() => screen.getByRole('button', { name: /^add user$/i }))
    await userEvent.click(screen.getByRole('button', { name: /^add user$/i }))
    expect(screen.queryByLabelText(/password/i)).not.toBeInTheDocument()
    expect(screen.getByText(/generated and shown once/i)).toBeInTheDocument()
  })

  it('creates the user and shows the generated password once', async () => {
    mockApi.list = vi.fn().mockResolvedValue([])
    mockApi.create = vi.fn().mockResolvedValue({ ...fakeEditor, username: 'newuser', password: 'gen-Secret_123' })
    render(<UserManagementModal open onClose={onClose} />, { wrapper: makeWrapper() })
    await waitFor(() => screen.getByRole('button', { name: /^add user$/i }))
    await userEvent.click(screen.getByRole('button', { name: /^add user$/i }))
    await userEvent.type(screen.getByLabelText(/username/i), 'newuser')
    await userEvent.click(screen.getByRole('button', { name: /create user/i }))

    await waitFor(() =>
      expect(mockApi.create).toHaveBeenCalledWith({ username: 'newuser', display_name: null, role: 'editor' })
    )
    const reveal = await screen.findByRole('dialog', { name: 'Password for newuser' })
    expect(within(reveal).getByText('gen-Secret_123')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /create user/i })).not.toBeInTheDocument()

    await userEvent.click(within(reveal).getByRole('button', { name: /i've copied it/i }))
    expect(screen.queryByText('gen-Secret_123')).not.toBeInTheDocument()
  })

  it('shows duplicate username error on 409', async () => {
    mockApi.list = vi.fn().mockResolvedValue([])
    mockApi.create = vi.fn().mockRejectedValue({ response: { status: 409 } })
    render(<UserManagementModal open onClose={onClose} />, { wrapper: makeWrapper() })
    await waitFor(() => screen.getByRole('button', { name: /^add user$/i }))
    await userEvent.click(screen.getByRole('button', { name: /^add user$/i }))
    await userEvent.type(screen.getByLabelText(/username/i), 'dup')
    await userEvent.click(screen.getByRole('button', { name: /create user/i }))
    await waitFor(() => expect(screen.getByText('Username is already taken')).toBeInTheDocument())
  })

  it('Cancel button collapses add form', async () => {
    mockApi.list = vi.fn().mockResolvedValue([])
    render(<UserManagementModal open onClose={onClose} />, { wrapper: makeWrapper() })
    await waitFor(() => screen.getByRole('button', { name: /^add user$/i }))
    await userEvent.click(screen.getByRole('button', { name: /^add user$/i }))
    expect(screen.getByRole('button', { name: /create user/i })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /cancel/i }))
    expect(screen.queryByRole('button', { name: /create user/i })).not.toBeInTheDocument()
  })

  // ── Save (update user) ──────────────────────────────────────────────────────

  async function expandAlice() {
    mockApi.list = vi.fn().mockResolvedValue([fakeEditor])
    render(<UserManagementModal open onClose={onClose} />, { wrapper: makeWrapper() })
    await waitFor(() => screen.getByText('alice'))
    await userEvent.click(screen.getByText('alice'))
  }

  it('saves a new display name and role', async () => {
    mockApi.update = vi.fn().mockResolvedValue({ ...fakeEditor, role: 'admin' })
    await expandAlice()
    await userEvent.clear(screen.getByLabelText('Display name'))
    await userEvent.type(screen.getByLabelText('Display name'), 'Alice Smith')
    await userEvent.selectOptions(screen.getByLabelText('Role'), 'admin')
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }))

    await waitFor(() =>
      expect(mockApi.update).toHaveBeenCalledWith('alice', {
        display_name: 'Alice Smith',
        role: 'admin',
      })
    )
    await waitFor(() => expect(toastMessages()).toContain('Updated alice'))
  })

  it('collapses the card after a successful save', async () => {
    mockApi.update = vi.fn().mockResolvedValue(fakeEditor)
    await expandAlice()
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }))

    await waitFor(() => expect(screen.queryByLabelText('Display name')).not.toBeInTheDocument())
  })

  it('sends null when the display name is cleared', async () => {
    mockApi.update = vi.fn().mockResolvedValue(fakeEditor)
    await expandAlice()
    await userEvent.clear(screen.getByLabelText('Display name'))
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }))

    await waitFor(() =>
      expect(mockApi.update).toHaveBeenCalledWith('alice', { display_name: null, role: 'editor' })
    )
  })

  it('omits the role when saving your own account', async () => {
    mockApi.list = vi.fn().mockResolvedValue([fakeAdmin])
    mockApi.update = vi.fn().mockResolvedValue(fakeAdmin)
    render(<UserManagementModal open onClose={onClose} />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getAllByText('admin').length).toBeGreaterThan(0))
    await userEvent.click(screen.getAllByText('admin')[0])
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }))

    await waitFor(() =>
      expect(mockApi.update).toHaveBeenCalledWith('admin', {
        display_name: 'Administrator',
        role: undefined,
      })
    )
  })

  it('toasts and stays expanded when the save fails', async () => {
    mockApi.update = vi.fn().mockRejectedValue(new Error('boom'))
    await expandAlice()
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }))

    await waitFor(() => expect(toastMessages()).toContain('Failed to update user'))
    expect(screen.getByLabelText('Display name')).toBeInTheDocument()
  })

  // ── Reset password ──────────────────────────────────────────────────────────

  const resetButton = () => screen.getByRole('button', { name: /^reset password$/i })
  const lastDialog = () => {
    const dialogs = screen.getAllByRole('dialog')
    return dialogs[dialogs.length - 1]
  }

  it('asks before resetting, and cancelling resets nothing', async () => {
    mockApi.resetPassword = vi.fn()
    await expandAlice()
    await userEvent.click(resetButton())

    expect(within(lastDialog()).getByText(/reset the password of alice\?/i)).toBeInTheDocument()
    await userEvent.click(within(lastDialog()).getByRole('button', { name: /cancel/i }))
    expect(mockApi.resetPassword).not.toHaveBeenCalled()
  })

  it('resets the password and shows the generated one once', async () => {
    mockApi.resetPassword = vi.fn().mockResolvedValue({ password: 'fresh-Gen_456' })
    await expandAlice()
    await userEvent.click(resetButton())
    await userEvent.click(within(lastDialog()).getByRole('button', { name: /^reset password$/i }))

    await waitFor(() => expect(mockApi.resetPassword).toHaveBeenCalledWith('alice'))
    const reveal = await screen.findByRole('dialog', { name: 'New password for alice' })
    expect(within(reveal).getByText('fresh-Gen_456')).toBeInTheDocument()

    await userEvent.click(within(reveal).getByRole('button', { name: /i've copied it/i }))
    expect(screen.queryByText('fresh-Gen_456')).not.toBeInTheDocument()
  })

  it('toasts when the reset fails', async () => {
    mockApi.resetPassword = vi.fn().mockRejectedValue(new Error('boom'))
    await expandAlice()
    await userEvent.click(resetButton())
    await userEvent.click(within(lastDialog()).getByRole('button', { name: /^reset password$/i }))

    await waitFor(() => expect(toastMessages()).toContain('Failed to reset password'))
  })

  // ── Delete outcomes ─────────────────────────────────────────────────────────

  async function confirmDeleteAlice() {
    await expandAlice()
    await userEvent.click(screen.getByRole('button', { name: /delete/i }))
    const dialogs = screen.getAllByRole('dialog')
    await userEvent.click(within(dialogs[dialogs.length - 1]).getByRole('button', { name: /delete/i }))
  }

  it('toasts on a successful delete', async () => {
    mockApi.delete = vi.fn().mockResolvedValue(undefined)
    await confirmDeleteAlice()

    await waitFor(() => expect(toastMessages()).toContain('Deleted alice'))
  })

  it('toasts when the delete fails', async () => {
    mockApi.delete = vi.fn().mockRejectedValue(new Error('boom'))
    await confirmDeleteAlice()

    await waitFor(() => expect(toastMessages()).toContain('Failed to delete user'))
  })

  // ── Create user, non-409 failure ────────────────────────────────────────────

  it('toasts on a create failure that is not a duplicate username', async () => {
    mockApi.list = vi.fn().mockResolvedValue([])
    mockApi.create = vi.fn().mockRejectedValue({ response: { status: 500 } })
    render(<UserManagementModal open onClose={onClose} />, { wrapper: makeWrapper() })
    await waitFor(() => screen.getByRole('button', { name: /^add user$/i }))
    await userEvent.click(screen.getByRole('button', { name: /^add user$/i }))
    await userEvent.type(screen.getByLabelText(/username/i), 'newuser')
    await userEvent.click(screen.getByRole('button', { name: /create user/i }))

    await waitFor(() => expect(toastMessages()).toContain('Failed to create user'))
    expect(screen.queryByText('Username is already taken')).not.toBeInTheDocument()
  })
})
