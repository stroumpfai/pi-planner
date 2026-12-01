import { render, screen } from '@testing-library/react'
import { PlaceholderBadge } from '../PlaceholderBadge'

describe('PlaceholderBadge', () => {
  it('marks an "Unassigned" placeholder and says how it empties', () => {
    render(<PlaceholderBadge feature={{ is_placeholder: true }} />)
    expect(screen.getByText('Placeholder')).toHaveAttribute('title', expect.stringMatching(/Fix them there and import again/))
  })

  it('shows nothing on an ordinary feature', () => {
    const { container } = render(<PlaceholderBadge feature={{ is_placeholder: false }} />)
    expect(container).toBeEmptyDOMElement()
  })
})
