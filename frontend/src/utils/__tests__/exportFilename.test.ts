import { describe, it, expect } from 'vitest'
import { cleanFilenamePart, exportFilename } from '../exportFilename'

describe('exportFilename', () => {
  it('joins project, PI and type, with the extension', () => {
    expect(exportFilename('Demo', 'PI 2027.1', 'Heatmap', 'png')).toBe('Demo - PI 2027.1 - Heatmap.png')
  })

  it('leaves out a project that has not loaded yet', () => {
    expect(exportFilename(undefined, 'PI 2027.1', 'PBIs', 'csv')).toBe('PI 2027.1 - PBIs.csv')
  })

  it('cleans each part', () => {
    expect(exportFilename('R&D: Team/A', 'PI "1"', 'Readiness', 'md')).toBe('R&D_ Team_A - PI _1_ - Readiness.md')
  })

  it('falls back to "export" when nothing usable is left', () => {
    expect(exportFilename(undefined, ' .. ', '', 'csv')).toBe('export.csv')
  })
})

describe('cleanFilenamePart', () => {
  // Same cases as backend/tests/unit/test_export_naming.py, so the two stay in step.
  it.each([
    ['Q1/Q2: plan?', 'Q1_Q2_ plan_'],
    ['a "quoted" <name> | pipe\\back*', 'a _quoted_ _name_ _ pipe_back_'],
    ['  spaced \t out  ', 'spaced out'],
    ['trailing dot.', 'trailing dot'],
    ['tab\u0007bell', 'tab_bell'],
    ['Équipe Zürich', 'Équipe Zürich'],
  ])('%j → %j', (raw, clean) => {
    expect(cleanFilenamePart(raw)).toBe(clean)
  })
})
