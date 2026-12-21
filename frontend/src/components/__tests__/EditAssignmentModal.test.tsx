import { vi } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { EditAssignmentModal } from '../EditAssignmentModal'
import { useUpdateAssignment } from '@/hooks/useTeamProjects'
import { achievementApi } from '@/services/achievement'
import type { ProjectVelocity, TeamAssignment } from '@/types'

// Ownership has its own spec; here it would only add a preview request.
vi.mock('@/components/OwnershipFields', () => ({ OwnershipFields: () => null }))
vi.mock('@/hooks/useTeamProjects')
vi.mock('@/hooks/useTeams', () => ({
  useTeamOn: () => ({
    data: {
      system_id: 't-1',
      member_loads: [
        { member_id: 'm-1', name: 'Anna', share_pct: 0, days_per_week: 0, contracted_days: 5, remaining_days: 5 },
        { member_id: 'm-2', name: 'Bruno', share_pct: 0, days_per_week: 0, contracted_days: 5, remaining_days: 5 },
      ],
    },
  }),
}))
vi.mock('@/hooks/useTeamMembers', () => ({
  useTeamMembers: () => ({
    data: [
      { system_id: 'm-1', name: 'Anna', counts_towards_capacity: true },
      { system_id: 'm-2', name: 'Bruno', counts_towards_capacity: true },
      { system_id: 'm-3', name: 'Pia', counts_towards_capacity: false },
    ],
  }),
}))
vi.mock('@/services/achievement', () => ({
  achievementApi: { get: vi.fn(), velocity: vi.fn() },
}))

const makeWrapper = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  )
}

const mutateAsync = vi.fn()
const onClose = vi.fn()

const assignment = {
  system_id: 'a-1',
  team_id: 't-1',
  project_id: 'p-1',
  project_name: 'ISK Portal',
  effort_unit: 'pts',
  as_of: '2026-05-04',
  allocation_from: '2000-01-01',
  allocation_count: 1,
  share_pct: 60,
  available_source: 'factor',
  units_per_pd: 1.5,
  etag: 'etag-1',
} as unknown as TeamAssignment

const sprint = (n: number) => ({
  label: `S${n}`,
  start_date: '2026-01-05',
  end_date: '2026-01-16',
  achieved: 17,
  pd_given: 12,
})

const measured = (overrides: Partial<ProjectVelocity> = {}): ProjectVelocity => ({
  project_id: 'p-1',
  effort_unit: 'pts',
  units_per_pd: 1.5,
  sprints_requested: 3,
  sprints: [sprint(1), sprint(2), sprint(3)],
  velocity: 1.41666,
  ...overrides,
})

const renderModal = (props: Partial<React.ComponentProps<typeof EditAssignmentModal>> = {}) =>
  render(
    <EditAssignmentModal
      open
      teamId="t-1"
      assignment={assignment}
      assigned={[assignment]}
      onClose={onClose}
      {...props}
    />,
    { wrapper: makeWrapper() },
  )

const factorInput = () => screen.getByRole('spinbutton', { name: /pts per person-day/i })

beforeEach(() => {
  vi.clearAllMocks()
  mutateAsync.mockResolvedValue({})
  vi.mocked(useUpdateAssignment).mockReturnValue({
    mutateAsync,
    isPending: false,
  } as unknown as ReturnType<typeof useUpdateAssignment>)
  vi.mocked(achievementApi.velocity).mockResolvedValue(measured())
})

describe('EditAssignmentModal', () => {
  it('renders the assignment’s current values', async () => {
    renderModal()
    await screen.findByRole('group', { name: /measured velocity/i })
    expect(screen.getByRole('dialog', { name: 'ISK Portal' })).toBeInTheDocument()
    expect(screen.getByRole('spinbutton', { name: /share of the team/i })).toHaveValue(60)
    expect(screen.getByRole('radio', { name: /derived from the team/i })).toBeChecked()
    expect(factorInput()).toHaveValue(1.5)
  })

  it('sends the whole allocation when the share changes', async () => {
    mutateAsync.mockResolvedValue({})
    renderModal()

    await userEvent.clear(screen.getByLabelText('Share of the team'))
    await userEvent.type(screen.getByLabelText('Share of the team'), '50')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(mutateAsync).toHaveBeenCalled())
    expect(mutateAsync.mock.calls[0][0].body).toMatchObject({
      share_pct: 50, all_members: true, member_ids: [], member_shares: [],
    })
  })

  it('sends the new scope when members are ticked', async () => {
    mutateAsync.mockResolvedValue({})
    renderModal()

    await userEvent.click(screen.getByRole('radio', { name: 'Specific members' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Bruno' }))
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(mutateAsync).toHaveBeenCalled())
    expect(mutateAsync.mock.calls[0][0].body).toMatchObject({
      all_members: false,
      member_ids: ['m-2'],
      share_pct: 100,
    })
  })

  it('opens a scoped assignment with each member’s effective share in their field', async () => {
    renderModal({
      assignment: {
        ...assignment,
        all_members: false,
        member_ids: ['m-1', 'm-2'],
        member_shares: [{ member_id: 'm-2', share_pct: null, share_days: 2 }],
      } as TeamAssignment,
    })

    expect(screen.getByRole('radio', { name: 'Specific members' })).toBeChecked()
    expect(screen.getByLabelText("Anna's share")).toHaveValue(60)
    expect(screen.getByLabelText("Bruno's share")).toHaveValue(2)
    expect(screen.getByRole('combobox', { name: "Bruno's share unit" })).toHaveValue('days')
    expect(screen.queryByLabelText('Share of the team')).not.toBeInTheDocument()
  })

  it('sends no allocation when a scoped one is saved unchanged', async () => {
    renderModal({
      assignment: { ...assignment, all_members: false, member_ids: ['m-1', 'm-2'] } as TeamAssignment,
    })

    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(mutateAsync).toHaveBeenCalled())
    expect(mutateAsync.mock.calls[0][0].body).toEqual({ as_of: '2026-05-04', available_source: 'factor', units_per_pd: 1.5 })
  })

  it('opens the remaining project on Remaining capacity, and can give it a share again', async () => {
    const rest = { ...assignment, remaining: true } as TeamAssignment
    renderModal({ assignment: rest, assigned: [rest] })

    expect(screen.getByRole('radio', { name: 'Remaining capacity' })).toBeChecked()
    expect(screen.getByRole('radio', { name: 'Remaining capacity' })).toBeEnabled()

    await userEvent.click(screen.getByRole('radio', { name: 'Whole team' }))
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(mutateAsync).toHaveBeenCalled())
    expect(mutateAsync.mock.calls[0][0].body).toMatchObject({ share_pct: 100, all_members: true })
  })

  it('does not count the edited project’s own share against what is left', async () => {
    // This project books everyone fully; counted against itself, nothing would be left.
    const everyone = { ...assignment, share_pct: 100, all_members: true } as TeamAssignment
    renderModal({ assignment: everyone, assigned: [everyone] })

    await userEvent.click(screen.getByRole('radio', { name: 'Remaining capacity' }))
    expect(screen.getByRole('status')).toHaveTextContent(/Today this is the whole team/)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(mutateAsync).toHaveBeenCalled())
    expect(mutateAsync.mock.calls[0][0].body).toMatchObject({ remaining: true })
  })

  it('opens a share entered in days in days, with each member share in place', async () => {
    mutateAsync.mockResolvedValue({})
    renderModal({
      assignment: {
        ...assignment,
        share_days: 2,
        member_shares: [{ member_id: 'm-2', share_pct: 40, share_days: null }],
      } as TeamAssignment,
    })

    expect(screen.getByLabelText('Share of the team')).toHaveValue(2)
    expect(screen.getByRole('combobox', { name: 'Share of the team unit' })).toHaveValue('days')
    expect(screen.getByLabelText("Bruno's share")).toHaveValue(40)

    // Clearing Bruno's own share sends the change; nothing else about the scope.
    await userEvent.clear(screen.getByLabelText("Bruno's share"))
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(mutateAsync).toHaveBeenCalled())
    const { body } = mutateAsync.mock.calls[0][0]
    expect(body).toMatchObject({ share_days: 2, member_shares: [] })
  })

  it('saves the typed factor', async () => {
    renderModal()
    await screen.findByRole('group', { name: /measured velocity/i })
    await userEvent.clear(factorInput())
    await userEvent.type(factorInput(), '1.8')
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }))

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1))
    expect(mutateAsync).toHaveBeenCalledWith({
      projectId: 'p-1',
      etag: 'etag-1',
      body: { as_of: '2026-05-04', available_source: 'factor', units_per_pd: 1.8 },
    })
    expect(onClose).toHaveBeenCalled()
  })

  describe('the measured velocity suggestion (§6.3)', () => {
    it('shows the velocity with the project’s unit and the closed sprints used', async () => {
      renderModal()
      const block = await screen.findByRole('group', { name: /measured velocity/i })
      expect(block).toHaveTextContent('Last 3 closed sprints: 1.42 pts/PD')
      expect(screen.getByRole('button', { name: /^use this value$/i })).toBeInTheDocument()
      expect(screen.getByRole('combobox', { name: /closed sprints to measure/i })).toHaveValue('3')
      expect(achievementApi.velocity).toHaveBeenCalledWith('t-1', 'p-1', 3)
    })

    it('says so when fewer closed sprints exist than were asked for', async () => {
      vi.mocked(achievementApi.velocity).mockResolvedValue(
        measured({ sprints: [sprint(1), sprint(2)], velocity: 1.25 }),
      )
      renderModal()
      const block = await screen.findByRole('group', { name: /measured velocity/i })
      expect(block).toHaveTextContent('Last 2 closed sprints (of 3 asked): 1.25 pts/PD')
    })

    it('fills the input on “Use this value” without saving or changing the source', async () => {
      renderModal()
      await userEvent.click(await screen.findByRole('button', { name: /^use this value$/i }))

      expect(factorInput()).toHaveValue(1.42)
      expect(screen.getByRole('radio', { name: /derived from the team/i })).toBeChecked()
      expect(mutateAsync).not.toHaveBeenCalled()
      expect(onClose).not.toHaveBeenCalled()
    })

    it('sends the filled value when the user then saves', async () => {
      renderModal()
      await userEvent.click(await screen.findByRole('button', { name: /^use this value$/i }))
      await userEvent.click(screen.getByRole('button', { name: /^save$/i }))

      await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1))
      expect(mutateAsync).toHaveBeenCalledWith({
        projectId: 'p-1',
        etag: 'etag-1',
        body: { as_of: '2026-05-04', available_source: 'factor', units_per_pd: 1.42 },
      })
    })

    it('shows nothing when there is no closed sprint to measure', async () => {
      vi.mocked(achievementApi.velocity).mockResolvedValue(
        measured({ sprints: [], velocity: null }),
      )
      renderModal()
      await waitFor(() => expect(achievementApi.velocity).toHaveBeenCalled())
      // Let the resolved query render before asserting on its absence.
      await act(() => new Promise((resolve) => setTimeout(resolve, 0)))

      expect(screen.queryByRole('group', { name: /measured velocity/i })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /use this value/i })).not.toBeInTheDocument()
      expect(screen.queryByText(/pts\/PD/)).not.toBeInTheDocument()
      expect(factorInput()).toHaveValue(1.5)
    })

    it('refetches with the new sprint count when it is changed', async () => {
      renderModal()
      const select = await screen.findByRole('combobox', { name: /closed sprints to measure/i })
      vi.mocked(achievementApi.velocity).mockResolvedValue(
        measured({
          sprints_requested: 5,
          sprints: [sprint(1), sprint(2), sprint(3), sprint(4), sprint(5)],
          velocity: 1.6,
        }),
      )
      await userEvent.selectOptions(select, '5')

      await waitFor(() => expect(achievementApi.velocity).toHaveBeenLastCalledWith('t-1', 'p-1', 5))
      await waitFor(() =>
        expect(screen.getByRole('group', { name: /measured velocity/i })).toHaveTextContent(
          'Last 5 closed sprints: 1.60 pts/PD',
        ),
      )
    })

    it('does not fetch while the modal is closed', () => {
      renderModal({ open: false })
      expect(achievementApi.velocity).not.toHaveBeenCalled()
    })

    it('does not fetch while Available is typed by hand, and does once the factor is chosen', async () => {
      renderModal({ assignment: { ...assignment, available_source: 'manual' } })
      expect(achievementApi.velocity).not.toHaveBeenCalled()

      await userEvent.click(screen.getByRole('radio', { name: /derived from the team/i }))
      expect(await screen.findByRole('group', { name: /measured velocity/i })).toBeInTheDocument()
      expect(achievementApi.velocity).toHaveBeenCalledWith('t-1', 'p-1', 3)
    })
  })
})
