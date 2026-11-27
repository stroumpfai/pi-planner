import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { AppLogo } from '../AppLogo'

describe('AppLogo', () => {
  it('is decorative by default, next to the app name', () => {
    const { container } = render(<AppLogo />)
    const svg = container.querySelector('svg')
    expect(svg).toHaveAttribute('aria-hidden', 'true')
    expect(svg?.querySelectorAll('rect')).toHaveLength(4) // square + three lanes
  })

  it('takes an accessible name when it stands alone', () => {
    render(<AppLogo title="PI Planner" />)
    expect(screen.getByRole('img', { name: 'PI Planner' })).toBeInTheDocument()
  })

  it('takes its size and colour from classes', () => {
    const { container } = render(<AppLogo className="w-12 h-12 text-blue-600" />)
    expect(container.querySelector('svg')).toHaveClass('w-12', 'h-12', 'text-blue-600')
  })
})
