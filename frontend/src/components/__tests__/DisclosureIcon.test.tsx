import { render } from '@testing-library/react'
import { DisclosureIcon } from '../DisclosureIcon'

describe('DisclosureIcon', () => {
  it('is one triangle, turned a quarter when open', () => {
    const { container, rerender } = render(<DisclosureIcon open={false} />)
    const svg = container.querySelector('svg')
    expect(svg).toHaveAttribute('aria-hidden', 'true')
    expect(svg).not.toHaveClass('rotate-90')

    rerender(<DisclosureIcon open />)
    expect(container.querySelector('svg')).toHaveClass('rotate-90')
  })

  it("takes its text's colour unless given its own", () => {
    const { container } = render(<DisclosureIcon open={false} className="text-gray-400" />)
    expect(container.querySelector('svg')).toHaveClass('fill-current', 'text-gray-400')
  })
})
