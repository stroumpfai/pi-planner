import { DEFAULT_TERM, makeTerm, termOf, withArticle } from '../incrementTerm'

describe('increment terms (D6)', () => {
  it('says PI without a term or a project', () => {
    expect(termOf(null)).toEqual({ One: 'PI', Many: 'PIs', one: 'PI', many: 'PIs' })
    expect(termOf({ increment_term: null, increment_term_plural: null })).toBe(DEFAULT_TERM)
  })

  it('needs both forms', () => {
    expect(termOf({ increment_term: 'Quarter', increment_term_plural: null })).toBe(DEFAULT_TERM)
  })

  it('lower-cases words mid-sentence but keeps acronyms', () => {
    expect(termOf({ increment_term: 'Quarter', increment_term_plural: 'Quarters' }))
      .toEqual({ One: 'Quarter', Many: 'Quarters', one: 'quarter', many: 'quarters' })
    expect(makeTerm('Release Train', 'Release Trains').many).toBe('release trains')
    expect(makeTerm('ART Cycle', 'ART Cycles').one).toBe('ART cycle')
  })

  it('picks the article', () => {
    expect(withArticle('PI')).toBe('a PI')
    expect(withArticle('quarter')).toBe('a quarter')
    expect(withArticle('increment')).toBe('an increment')
  })
})
