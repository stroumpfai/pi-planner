import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { Breadcrumb } from '../Breadcrumb'

describe('Breadcrumb', () => {
  it('links every level but the page itself, which is marked current', () => {
    render(
      <MemoryRouter>
        <Breadcrumb crumbs={[{ label: 'Payments', to: '/projects/p-1' }, { label: 'PI 26.1' }]} />
      </MemoryRouter>,
    )
    const nav = screen.getByRole('navigation', { name: 'Breadcrumb' })
    expect(nav).toContainElement(screen.getByRole('link', { name: 'Payments' }))
    expect(screen.getByRole('link', { name: 'Payments' })).toHaveAttribute('href', '/projects/p-1')
    expect(screen.queryByRole('link', { name: 'PI 26.1' })).not.toBeInTheDocument()
    expect(screen.getByText('PI 26.1')).toHaveAttribute('aria-current', 'page')
  })

  it('renders nothing with nothing to say', () => {
    const { container } = render(<MemoryRouter><Breadcrumb crumbs={[]} /></MemoryRouter>)
    expect(container).toBeEmptyDOMElement()
  })
})
