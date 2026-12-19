/**
 * What a project calls its increments (plan-sprint-cadence.md, D6). Display only:
 * URLs, ids, API fields and the app's name keep saying PI. Mirrors
 * backend/app/services/increment_term.py.
 *
 * `One`/`Many` are the forms as the user wrote them, for the start of a sentence,
 * a title or a button ("New Quarter"). `one`/`many` are for the middle of a
 * sentence: each word lower-cased unless it is an acronym, so "PI" stays "PI"
 * while "Release Train" becomes "release train".
 */

export interface IncrementTerm {
  readonly One: string
  readonly Many: string
  readonly one: string
  readonly many: string
  /** "a PI", "an increment": mid-sentence, with its article. */
  readonly aOne: string
  /** "A PI", "An increment": to start a sentence. */
  readonly AOne: string
}

/** Each form is 1 to 20 characters. */
export const MAX_TERM_LENGTH = 20

/** The terms the project dialogs offer by name; anything else is Custom. */
export const TERM_PRESETS = [
  { one: 'PI', many: 'PIs' },
  { one: 'Quarter', many: 'Quarters' },
  { one: 'Semester', many: 'Semesters' },
  { one: 'Cycle', many: 'Cycles' },
  { one: 'Release', many: 'Releases' },
  { one: 'Increment', many: 'Increments' },
] as const

// "PI", "ART" and their plurals "PIs", "ARTs".
function isAcronym(word: string): boolean {
  const stem = word.length > 2 && word.endsWith('s') ? word.slice(0, -1) : word
  return /[A-Z]/.test(stem) && stem === stem.toUpperCase()
}

function midSentence(text: string): string {
  return text.split(' ').map((w) => (isAcronym(w) ? w : w.toLowerCase())).join(' ')
}

export function makeTerm(one: string, many: string): IncrementTerm {
  const aOne = withArticle(midSentence(one))
  return {
    One: one, Many: many, one: midSentence(one), many: midSentence(many),
    aOne, AOne: aOne.charAt(0).toUpperCase() + aOne.slice(1),
  }
}

export const DEFAULT_TERM = makeTerm('PI', 'PIs')

/** A project's term, or "PI"/"PIs" without one (or without a project). */
export function termOf(
  project: { increment_term?: string | null; increment_term_plural?: string | null } | null | undefined,
): IncrementTerm {
  const one = project?.increment_term
  const many = project?.increment_term_plural
  return one && many ? makeTerm(one, many) : DEFAULT_TERM
}

/** "a PI", "an Increment", "a quarter" — the article for a mid-sentence term. */
export function withArticle(word: string): string {
  // By the first letter, and never "an" before an acronym ("a PI"): right for
  // every preset and most custom words, which is all a display label needs.
  return /^[aeiou]/i.test(word) && !isAcronym(word.split(' ')[0]) ? `an ${word}` : `a ${word}`
}

/**
 * Fills a fixed text's placeholders with the term, for strings defined once at
 * module level: `{PI}`/`{PIs}` at the start of a sentence or in a title,
 * `{pi}`/`{pis}` mid-sentence.
 */
export function inTerm(text: string, t: IncrementTerm): string {
  return text
    .replace(/\{PIs\}/g, t.Many).replace(/\{PI\}/g, t.One)
    .replace(/\{pis\}/g, t.many).replace(/\{pi\}/g, t.one)
}
