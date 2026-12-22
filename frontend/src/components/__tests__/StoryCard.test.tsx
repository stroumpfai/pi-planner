import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StoryCard } from '../StoryCard'
import { RowDimScope } from '@/hooks/useBoardFilterMatch'
import type { RowMatch } from '@/utils/boardFilter'
import { NO_TEAM_STRIP, teamColor } from '@/utils/teamColors'
import type { Feature, PBI, ProjectTeam } from '@/types'

const data = vi.hoisted(() => ({ teams: [] as ProjectTeam[], features: [] as Feature[] }))
vi.mock('@/hooks/useProjectTeams', () => ({ useProjectTeams: () => ({ data: data.teams }) }))
vi.mock('@/hooks/useFeatures', () => ({ useFeatures: () => ({ data: data.features }) }))
vi.mock('@/hooks/useProjects', () => ({ useEffortUnit: () => 'pts' }))
// No State List: the card draws no progress icon.
vi.mock('../ProgressIcon', () => ({ ProgressIcon: () => null, useProgress: () => null }))

const BOREALIS: ProjectTeam = { team_id: 't-b', name: 'Borealis', color: 'teal', available_source: 'manual' }
const CASSINI: ProjectTeam = { team_id: 't-c', name: 'Cassini', color: 'orange', available_source: 'manual', is_default: true }

const story = (overrides: Partial<PBI> = {}): PBI => ({
  system_id: 's-1', id: null, title: 'Login', item_type: 'story', effort: 3, group_id: null,
  parent_feature_system_id: 'f-1', project_id: 'p-1',
  ...overrides,
} as PBI)

const face = () => screen.getByRole('button', { name: 'Login — open' })
const card = () => face().parentElement!
const strip = (color: string) => teamColor(color).strip.split(' ')

beforeEach(() => {
  data.teams = [BOREALIS, CASSINI]
  // The story's feature is Borealis's.
  data.features = [{ system_id: 'f-1', title: 'Auth', team_id: 't-b' } as Feature]
})

describe('StoryCard owner strip', () => {
  it("is the story's own team, which need not be its feature's", () => {
    render(<StoryCard pbi={story({ team_id: 't-c' })} projectId="p-1" onOpen={() => {}} />)
    expect(card()).toHaveClass(...strip('orange'))
    expect(card()).not.toHaveClass(...strip('teal'))
    expect(card()).toHaveAttribute('title', 'Team: Cassini')
    expect(screen.getByText('Login')).toHaveAttribute('title', 'Login\nTeam: Cassini')
    expect(face()).toHaveAccessibleDescription('Team: Cassini')
  })

  it("follows its feature's team without one of its own", () => {
    render(<StoryCard pbi={story()} projectId="p-1" onOpen={() => {}} />)
    expect(card()).toHaveClass(...strip('teal'))
    expect(face()).toHaveAccessibleDescription('Team: Borealis')
  })

  it("follows the project's default team when its feature has none either", () => {
    data.features = [{ system_id: 'f-1', title: 'Auth', team_id: null } as Feature]
    render(<StoryCard pbi={story()} projectId="p-1" onOpen={() => {}} />)
    expect(card()).toHaveClass(...strip('orange'))
  })

  it('carries the dashed strip when no team owns it', () => {
    data.teams = []
    render(<StoryCard pbi={story({ team_id: 't-c' })} projectId="p-1" onOpen={() => {}} />)
    expect(card()).toHaveClass(...NO_TEAM_STRIP.split(' '))
    expect(card().className).not.toMatch(/team-/)
    expect(face()).toHaveAccessibleDescription('No team')
  })
})

describe('StoryCard under the board filter', () => {
  const lit = (ids: string[]): RowMatch => ({ lit: true, featureMatches: true, storyIds: new Set(ids) })

  it('is not dimmed outside a filtered row', () => {
    render(<StoryCard pbi={story()} projectId="p-1" onOpen={() => {}} />)
    expect(card()).not.toHaveClass('opacity-30')
    expect(card()).not.toHaveAttribute('data-filter-dim')
  })

  it('dims when the filter does not light it, and not when it does', () => {
    const { rerender } = render(
      <RowDimScope match={lit(['s-other'])} lit><StoryCard pbi={story()} projectId="p-1" onOpen={() => {}} /></RowDimScope>,
    )
    expect(card()).toHaveClass('opacity-30')
    expect(card()).toHaveAttribute('data-filter-dim', 'true')

    rerender(<RowDimScope match={lit(['s-1'])} lit><StoryCard pbi={story()} projectId="p-1" onOpen={() => {}} /></RowDimScope>)
    expect(card()).not.toHaveClass('opacity-30')
  })

  it('adds nothing inside a row that is dimmed whole: opacities never stack', () => {
    render(
      <RowDimScope match={lit([])} lit={false}><StoryCard pbi={story()} projectId="p-1" onOpen={() => {}} /></RowDimScope>,
    )
    expect(card()).not.toHaveClass('opacity-30')
  })

  it('still opens when dimmed', async () => {
    const onOpen = vi.fn()
    render(<RowDimScope match={lit([])} lit><StoryCard pbi={story()} projectId="p-1" onOpen={onOpen} /></RowDimScope>)
    expect(card()).toHaveClass('opacity-30')
    await userEvent.click(face())
    expect(onOpen).toHaveBeenCalledOnce()
  })

  it('leaves the dragged card its own outline, not two opacities', () => {
    const drag = { setNodeRef: () => {}, attributes: {} as never, listeners: undefined, isDragging: true }
    render(<RowDimScope match={lit([])} lit><StoryCard pbi={story()} projectId="p-1" onOpen={() => {}} drag={drag} /></RowDimScope>)
    expect(card()).toHaveClass('opacity-40')
    expect(card()).not.toHaveClass('opacity-30')
  })
})
