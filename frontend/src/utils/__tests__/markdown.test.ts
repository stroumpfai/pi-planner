import { describe, it, expect } from 'vitest'
import { readBlobText, renderMarkdown } from '../markdown'

describe('renderMarkdown', () => {
  it('renders the report building blocks: headings, emphasis, lists and tables', () => {
    const html = renderMarkdown([
      '# Readout — PI 1',
      '_Generated today_',
      '- **Dates:** 04.01 → 12.03',
      '',
      '| Team | Effort |',
      '|------|------|',
      '| Payments | 28 |',
    ].join('\n'))
    const doc = new DOMParser().parseFromString(html, 'text/html')
    expect(doc.querySelector('h1')?.textContent).toBe('Readout — PI 1')
    expect(doc.querySelector('em')?.textContent).toBe('Generated today')
    expect(doc.querySelector('li strong')?.textContent).toBe('Dates:')
    expect([...doc.querySelectorAll('td')].map((td) => td.textContent)).toEqual(['Payments', '28'])
  })

  it('keeps names people typed from becoming markup that runs', () => {
    const html = renderMarkdown('### [101] <img src=x onerror="alert(1)"><script>alert(2)</script>Checkout')
    expect(html).not.toMatch(/onerror|<script/i)
    expect(html).toContain('Checkout')
  })
})

describe('readBlobText', () => {
  it('reads the text of a file', async () => {
    expect(await readBlobText(new Blob(['# Hello ✓'], { type: 'text/markdown' }))).toBe('# Hello ✓')
  })
})
