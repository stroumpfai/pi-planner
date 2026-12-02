import { vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { createElement, type ReactNode } from 'react'
import { usePageLabels, useDocumentTitle } from '../usePageLabels'

// Each name comes from a query the shell already makes; here they are fixed.
const loaded = { project: true, pis: true, team: true, calendars: true }
vi.mock('@/hooks/useProjects', () => ({
  useProject: (id: string) => ({ data: loaded.project && id ? { system_id: id, name: 'Payments' } : undefined }),
}))
vi.mock('@/hooks/usePIs', () => ({
  usePIs: (id: string) => ({ data: loaded.pis && id ? [{ system_id: 'pi-1', name: 'PI 26.1' }] : undefined }),
}))
vi.mock('@/hooks/useTeams', () => ({
  useTeamRead: (id: string) => ({ data: loaded.team && id ? { team: { name: 'Team Blue' } } : undefined }),
}))
const calendarsEnabled = vi.fn()
vi.mock('@/hooks/useHolidays', () => ({
  useHolidayCalendars: (enabled: boolean) => {
    calendarsEnabled(enabled)
    return { data: loaded.calendars ? [{ system_id: 'cal-1', name: 'Switzerland' }] : undefined }
  },
}))

const at = (url: string) => {
  const wrapper = ({ children }: { children: ReactNode }) => createElement(MemoryRouter, { initialEntries: [url] }, children)
  return renderHook(() => usePageLabels(), { wrapper }).result.current
}

beforeEach(() => {
  Object.assign(loaded, { project: true, pis: true, team: true, calendars: true })
  calendarsEnabled.mockClear()
})

describe('usePageLabels', () => {
  it('names the PI board from the outside in, and the tab title the other way round', () => {
    const { crumbs, title } = at('/projects/p-1/pis/pi-1')
    expect(crumbs).toEqual([{ label: 'Payments', to: '/projects/p-1' }, { label: 'PI 26.1' }])
    expect(title).toBe('PI 26.1 · Payments · PI Planner')
  })

  it('names the backlog, with the project linking to it', () => {
    const { crumbs, title } = at('/projects/p-1')
    expect(crumbs).toEqual([{ label: 'Payments', to: '/projects/p-1' }, { label: 'Backlog' }])
    expect(title).toBe('Backlog · Payments · PI Planner')
  })

  it('names a team view, with Teams leading back to the teams home view', () => {
    const { crumbs, title } = at('/teams/t-1/absences')
    expect(crumbs).toEqual([
      { label: 'Teams', to: '/?view=teams' },
      { label: 'Team Blue', to: '/teams/t-1/members' },
      { label: 'Absences' },
    ])
    expect(title).toBe('Absences · Team Blue · Teams · PI Planner')
  })

  it('reads a bare team URL as Members, the view it opens', () => {
    expect(at('/teams/t-1').title).toBe('Members · Team Blue · Teams · PI Planner')
  })

  it('names the calendars, and an open calendar', () => {
    expect(at('/calendars').title).toBe('Holiday calendars · PI Planner')
    expect(at('/calendars/cal-1').crumbs).toEqual([
      { label: 'Holiday calendars', to: '/calendars' },
      { label: 'Switzerland' },
    ])
  })

  it('asks for the calendar list only when a calendar is open', () => {
    at('/projects/p-1')
    expect(calendarsEnabled).toHaveBeenLastCalledWith(false)
  })

  it('titles the home page by its view, with no breadcrumb', () => {
    expect(at('/')).toEqual({ crumbs: [], title: 'Projects · PI Planner' })
    expect(at('/?view=teams').title).toBe('Teams · PI Planner')
  })

  it('leaves out a name that has not loaded, rather than show an id', () => {
    Object.assign(loaded, { project: false, pis: false })
    const { crumbs, title } = at('/projects/p-1/pis/pi-1')
    expect(crumbs).toEqual([])
    expect(title).toBe('PI Planner')
    expect(title).not.toContain('pi-1')
  })

  it('falls back to the app name on a page it does not know', () => {
    expect(at('/nowhere').title).toBe('PI Planner')
  })
})

describe('useDocumentTitle', () => {
  it('puts the title on the tab, and follows it', () => {
    const { rerender } = renderHook(({ t }) => useDocumentTitle(t), { initialProps: { t: 'A · PI Planner' } })
    expect(document.title).toBe('A · PI Planner')
    rerender({ t: 'B · PI Planner' })
    expect(document.title).toBe('B · PI Planner')
  })
})
