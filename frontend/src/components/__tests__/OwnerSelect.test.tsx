import { vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { OwnerSelect } from '../OwnerSelect'
import { useProjectTeams } from '@/hooks/useProjectTeams'
import type { ProjectTeam } from '@/types'

vi.mock('@/hooks/useProjectTeams')

const team = (over: Partial<ProjectTeam> = {}): ProjectTeam => ({
  team_id: 't-1', name: 'Alpha', color: 'indigo', available_source: 'manual', is_default: true, area_paths: [], ...over,
})
const TWO = [team(), team({ team_id: 't-2', name: 'Beta', color: 'teal', is_default: false })]

const serve = (teams: ProjectTeam[] | undefined) =>
  vi.mocked(useProjectTeams).mockReturnValue({ data: teams } as ReturnType<typeof useProjectTeams>)

describe('OwnerSelect', () => {
  beforeEach(() => vi.clearAllMocks())

  it('draws nothing unless several teams serve the project', () => {
    serve([team()])
    const { container, rerender } = render(<OwnerSelect projectId="p-1" value={null} onChange={vi.fn()} inherits="default" />)
    expect(container).toBeEmptyDOMElement()
    serve(undefined)
    rerender(<OwnerSelect projectId="p-1" value={null} onChange={vi.fn()} inherits="default" />)
    expect(container).toBeEmptyDOMElement()
  })

  it('offers the teams, and names the default team a feature follows without one', async () => {
    serve(TWO)
    const onChange = vi.fn()
    render(<OwnerSelect projectId="p-1" value={null} onChange={onChange} inherits="default" />)

    const select = screen.getByLabelText('Team')
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Follows the default team (Alpha)', 'Alpha', 'Beta',
    ])
    await userEvent.selectOptions(select, 'Beta')
    expect(onChange).toHaveBeenCalledWith('t-2')
    await userEvent.selectOptions(select, 'Follows the default team (Alpha)')
    expect(onChange).toHaveBeenLastCalledWith(null)
  })

  it('names what a story follows: its feature’s team, the default, or a feature not known here', () => {
    serve(TWO)
    const { rerender } = render(
      <OwnerSelect projectId="p-1" value={null} onChange={vi.fn()} inherits="feature" featureTeamId="t-2" />,
    )
    expect(screen.getByRole('option', { name: 'Follows the feature’s team (Beta)' })).toBeInTheDocument()
    rerender(<OwnerSelect projectId="p-1" value={null} onChange={vi.fn()} inherits="feature" featureTeamId={null} />)
    expect(screen.getByRole('option', { name: 'Follows the default team (Alpha)' })).toBeInTheDocument()
    rerender(<OwnerSelect projectId="p-1" value={null} onChange={vi.fn()} inherits="feature" />)
    expect(screen.getByRole('option', { name: 'Follows its feature’s team' })).toBeInTheDocument()
  })

  it('is read-only on an item with an Area Path, and says where the owner comes from', () => {
    serve(TWO)
    render(<OwnerSelect projectId="p-1" value="t-2" onChange={vi.fn()} inherits="default" areaPath="Shop\Checkout" />)
    expect(screen.getByLabelText('Team')).toBeDisabled()
    expect(screen.getByLabelText('Team')).toHaveValue('t-2')
    expect(screen.getByText(/Set by the Area Path “Shop\\Checkout”/)).toBeInTheDocument()
  })

  it('reads the teams only while enabled', () => {
    serve(TWO)
    render(<OwnerSelect projectId="p-1" value={null} onChange={vi.fn()} inherits="default" enabled={false} />)
    expect(useProjectTeams).toHaveBeenCalledWith('p-1', { enabled: false })
  })
})
