import { vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState } from 'react'
import { OwnershipFields } from '../OwnershipFields'
import { api } from '@/services/api'

vi.mock('@/services/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/api')>()
  return { ...actual, api: { get: vi.fn(), post: vi.fn() } }
})
const mockApi = vi.mocked(api)

const PREVIEW_URL = '/teams/t-2/projects/p-1/ownership/preview'

function Harness({ wasDefault = false, initial }: { readonly wasDefault?: boolean; readonly initial?: readonly string[] }) {
  const [paths, setPaths] = useState((initial ?? []).join('\n'))
  const [isDefault, setIsDefault] = useState(wasDefault)
  return (
    <OwnershipFields
      idPrefix="t"
      teamId="t-2"
      projectId="p-1"
      areaPaths={paths}
      onAreaPaths={setPaths}
      isDefault={isDefault}
      onDefault={setIsDefault}
      wasDefault={wasDefault}
      initialAreaPaths={initial}
    />
  )
}

function renderFields(props: Parameters<typeof Harness>[0] = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={qc}><Harness {...props} /></QueryClientProvider>)
}

describe('OwnershipFields', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockApi.post.mockResolvedValue({ data: { moves: [], default_team_before: 'Alpha', default_team_after: 'Alpha', unowned_stories: 0 } })
  })

  it('asks nothing while an existing assignment is unchanged', async () => {
    renderFields({ initial: ['Shop\\Checkout'] })
    expect(screen.getByLabelText('Area paths, one per line')).toHaveValue('Shop\\Checkout')
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(mockApi.post).not.toHaveBeenCalled()
    expect(screen.queryByRole('status', { name: 'Ownership preview' })).not.toBeInTheDocument()
  })

  it('previews the items a new area path would move, once typing rests', async () => {
    mockApi.post.mockResolvedValue({
      data: {
        moves: [{ from_team_id: 't-1', from_team_name: 'Alpha', to_team_id: 't-2', to_team_name: 'Beta', features: 3, stories: 12 }],
        default_team_before: 'Alpha', default_team_after: 'Alpha', unowned_stories: 0,
      },
    })
    renderFields({ initial: [] })
    await userEvent.type(screen.getByLabelText('Area paths, one per line'), 'Shop\\Search')

    const preview = await screen.findByRole('status', { name: 'Ownership preview' })
    expect(preview).toHaveTextContent('3 features and 12 stories move from Alpha to Beta.')
    expect(mockApi.post).toHaveBeenLastCalledWith(PREVIEW_URL, { unassign: false, area_paths: ['Shop\\Search'] })
  })

  it('says so when nothing changes owner', async () => {
    renderFields({ initial: [] })
    await userEvent.type(screen.getByLabelText('Area paths, one per line'), 'Empty')
    expect(await screen.findByText('No item changes owner.')).toBeInTheDocument()
  })

  it('shows the refusal of a path another team holds', async () => {
    mockApi.post.mockRejectedValue({
      response: { status: 409, data: { detail: { error: 'AREA_PATH_TAKEN', message: "The area path 'Shop' already belongs to 'Alpha' on this project." } } },
    })
    renderFields({ initial: [] })
    await userEvent.type(screen.getByLabelText('Area paths, one per line'), 'Shop')
    expect(await screen.findByRole('alert')).toHaveTextContent("already belongs to 'Alpha'")
  })

  it('previews making the team the default, naming the stories that follow it', async () => {
    mockApi.post.mockResolvedValue({
      data: { moves: [], default_team_before: 'Alpha', default_team_after: 'Beta', unowned_stories: 7 },
    })
    renderFields({ initial: [] })
    await userEvent.click(screen.getByRole('checkbox', { name: /Default team/ }))

    await waitFor(() =>
      expect(mockApi.post).toHaveBeenLastCalledWith(PREVIEW_URL, { unassign: false, is_default: true }),
    )
    expect(await screen.findByRole('status', { name: 'Ownership preview' })).toHaveTextContent(
      'Default team: Alpha → Beta. 7 stories with no team of their own follow it.',
    )
  })

  it('cannot clear the default from the team that is it', () => {
    renderFields({ wasDefault: true, initial: [] })
    expect(screen.getByRole('checkbox', { name: /Default team/ })).toBeDisabled()
    expect(screen.getByText(/make another team the default/)).toBeInTheDocument()
  })
})
