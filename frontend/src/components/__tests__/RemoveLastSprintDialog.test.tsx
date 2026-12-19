import { vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RemoveLastSprintDialog, removedSprintMessage } from '../RemoveLastSprintDialog'
import * as sprintsService from '@/services/sprints'
import * as projectsService from '@/services/projects'
import { useToastStore } from '@/stores/toastStore'
import type { SprintRemovalPreview } from '@/types'

vi.mock('@/services/sprints')
vi.mock('@/services/projects')
const sprintsApi = vi.mocked(sprintsService.sprintsApi)

const makeWrapper = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  )
}

const preview = (over: Partial<SprintRemovalPreview> = {}): SprintRemovalPreview => ({
  sprint_id: 's-5',
  sprint_number: 5,
  removable: true,
  reason: null,
  groups: [
    { system_id: 'g-1', name: 'Late', feature_system_id: 'f-1', feature_id: 42, feature_title: 'Billing', effort: 8 },
  ],
  ...over,
})

const onClose = vi.fn()
const props = { open: true, piId: 'pi-1', projectId: 'p-1', onClose }

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(projectsService.projectsApi).get = vi.fn().mockResolvedValue({ system_id: 'p-1', effort_unit: 'pts' })
})

describe('RemoveLastSprintDialog', () => {
  it('names the groups that will be unscheduled before anything happens', async () => {
    sprintsApi.removalPreview = vi.fn().mockResolvedValue(preview())
    sprintsApi.removeLast = vi.fn()
    render(<RemoveLastSprintDialog {...props} />, { wrapper: makeWrapper() })

    expect(await screen.findByRole('heading', { name: 'Remove Sprint 5?' })).toBeInTheDocument()
    const list = screen.getByRole('list', { name: /groups to unschedule/i })
    expect(within(list).getByText('Late')).toBeInTheDocument()
    expect(list).toHaveTextContent('[42] Billing')
    expect(list).toHaveTextContent('8 pts')
    expect(screen.getByText(/stay in their swimlane with their stories/i)).toBeInTheDocument()
    expect(sprintsApi.removeLast).not.toHaveBeenCalled()
  })

  it('says so when nothing is planned in the sprint', async () => {
    sprintsApi.removalPreview = vi.fn().mockResolvedValue(preview({ groups: [] }))
    render(<RemoveLastSprintDialog {...props} />, { wrapper: makeWrapper() })
    expect(await screen.findByText('Nothing is planned in Sprint 5.')).toBeInTheDocument()
  })

  it('removes on confirm, tells which groups lost their sprint, and closes', async () => {
    sprintsApi.removalPreview = vi.fn().mockResolvedValue(preview())
    sprintsApi.removeLast = vi.fn().mockResolvedValue({
      removed_sprint_number: 5,
      sprint_count: 4,
      unscheduled_groups: [{ system_id: 'g-1', name: 'Late', sprint_number: 5 }],
    })
    const push = vi.spyOn(useToastStore.getState(), 'push')
    render(<RemoveLastSprintDialog {...props} />, { wrapper: makeWrapper() })

    await userEvent.click(await screen.findByRole('button', { name: 'Remove sprint' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(sprintsApi.removeLast).toHaveBeenCalledWith('pi-1')
    expect(push).toHaveBeenCalledWith('Sprint 5 removed. 1 group is now unscheduled: “Late”.', 'info')
    push.mockRestore()
  })

  it('cannot confirm when the server says the sprint cannot go, and shows why', async () => {
    sprintsApi.removalPreview = vi.fn().mockResolvedValue(
      preview({ removable: false, reason: 'Q1 is not a draft. Move it back to Draft first.' }),
    )
    render(<RemoveLastSprintDialog {...props} />, { wrapper: makeWrapper() })
    expect(await screen.findByText(/Move it back to Draft first/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove sprint' })).toBeDisabled()
  })

  it('keeps the dialog open on a refused removal, naming the reason', async () => {
    sprintsApi.removalPreview = vi.fn().mockResolvedValue(preview())
    sprintsApi.removeLast = vi.fn().mockRejectedValue({
      isAxiosError: true,
      response: { status: 409, data: { detail: { error: 'PI_NOT_DRAFT', message: 'Q1 is not a draft.' } } },
    })
    render(<RemoveLastSprintDialog {...props} />, { wrapper: makeWrapper() })
    await userEvent.click(await screen.findByRole('button', { name: 'Remove sprint' }))
    expect(await screen.findByText(/Q1 is not a draft|could not remove/i)).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('removedSprintMessage', () => {
  it('counts several groups', () => {
    expect(removedSprintMessage({
      removed_sprint_number: 6,
      sprint_count: 5,
      unscheduled_groups: [
        { system_id: 'a', name: 'A', sprint_number: 6 },
        { system_id: 'b', name: 'B', sprint_number: 6 },
      ],
    })).toBe('Sprint 6 removed. 2 groups are now unscheduled: “A”, “B”.')
  })

  it('is short when nothing moved', () => {
    expect(removedSprintMessage({ removed_sprint_number: 6, sprint_count: 5, unscheduled_groups: [] }))
      .toBe('Sprint 6 removed.')
  })
})
