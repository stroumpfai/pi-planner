import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router'
import { describe, expect, it } from 'vitest'
import { useHomeView } from '@/hooks/useRoute'
import { homeViewOf, paths } from '@/routes/paths'

function Probe() {
  const [view, setView] = useHomeView()
  const { search } = useLocation()
  const navigate = useNavigate()
  return (
    <>
      <output>{`${view}|${search}`}</output>
      <button onClick={() => setView('teams')}>Teams</button>
      <button onClick={() => setView('projects')}>Projects</button>
      <button onClick={() => void navigate(-1)}>Back</button>
    </>
  )
}

const renderAt = (entries: string[]) =>
  render(
    <MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
      <Routes>
        <Route path="/" element={<Probe />} />
        <Route path="/elsewhere" element={<p>elsewhere</p>} />
      </Routes>
    </MemoryRouter>,
  )

describe('home perspective in the URL', () => {
  it('builds / for Projects and /?view=teams for Teams', () => {
    expect(paths.home()).toBe('/')
    expect(paths.home('projects')).toBe('/')
    expect(paths.home('teams')).toBe('/?view=teams')
  })

  it('reads anything but teams as Projects', () => {
    expect(homeViewOf('teams')).toBe('teams')
    for (const value of [null, undefined, '', 'projects', 'Teams', 'lanes']) {
      expect(homeViewOf(value)).toBe('projects')
    }
  })

  it('opens on Projects, and on Teams when the URL says so', () => {
    renderAt(['/'])
    expect(screen.getByRole('status')).toHaveTextContent('projects|')
  })

  it('reads ?view=teams', () => {
    renderAt(['/?view=teams'])
    expect(screen.getByRole('status')).toHaveTextContent('teams|?view=teams')
  })

  it('switches by replacing the history entry, so Back leaves the page', async () => {
    renderAt(['/elsewhere', '/'])
    await userEvent.click(screen.getByRole('button', { name: 'Teams' }))
    expect(screen.getByRole('status')).toHaveTextContent('teams|?view=teams')
    await userEvent.click(screen.getByRole('button', { name: 'Projects' }))
    expect(screen.getByRole('status')).toHaveTextContent(/^projects\|$/)

    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByText('elsewhere')).toBeInTheDocument()
  })
})
