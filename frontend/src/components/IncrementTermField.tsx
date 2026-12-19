import type { FieldErrors, UseFormRegister } from 'react-hook-form'
import { z } from 'zod'
import { DEFAULT_TERM, MAX_TERM_LENGTH, TERM_PRESETS } from '@/utils/incrementTerm'

/** The term's part of a project form: a preset by its singular, or 'custom'. */
export const termFormSchema = {
  term_preset: z.string(),
  term_one: z.string().trim().max(MAX_TERM_LENGTH, `At most ${MAX_TERM_LENGTH} characters`),
  term_many: z.string().trim().max(MAX_TERM_LENGTH, `At most ${MAX_TERM_LENGTH} characters`),
}

export interface TermFormValues {
  term_preset: string
  term_one: string
  term_many: string
}

/** For a form schema's superRefine: Custom needs both forms. */
export function refineTerm(values: TermFormValues, ctx: z.RefinementCtx): void {
  if (values.term_preset !== 'custom') return
  if (!values.term_one) ctx.addIssue({ code: 'custom', path: ['term_one'], message: 'Give the singular' })
  if (!values.term_many) ctx.addIssue({ code: 'custom', path: ['term_many'], message: 'Give the plural' })
}

/** The form's values for a project's stored term. */
export function termFormValues(
  project?: { increment_term?: string | null; increment_term_plural?: string | null },
): TermFormValues {
  const one = project?.increment_term
  const many = project?.increment_term_plural
  if (!one || !many) return { term_preset: DEFAULT_TERM.One, term_one: '', term_many: '' }
  const preset = TERM_PRESETS.find((p) => p.one === one && p.many === many)
  return preset
    ? { term_preset: preset.one, term_one: '', term_many: '' }
    : { term_preset: 'custom', term_one: one, term_many: many }
}

/** The API's two fields for the form's values; "PI" is stored as none. */
export function termBody(values: TermFormValues): { increment_term: string | null; increment_term_plural: string | null } {
  if (values.term_preset === 'custom') return { increment_term: values.term_one, increment_term_plural: values.term_many }
  const preset = TERM_PRESETS.find((p) => p.one === values.term_preset)
  if (!preset || preset.one === DEFAULT_TERM.One) return { increment_term: null, increment_term_plural: null }
  return { increment_term: preset.one, increment_term_plural: preset.many }
}

interface Props<T extends TermFormValues> {
  readonly idPrefix: string
  readonly register: UseFormRegister<T>
  readonly preset: string
  readonly errors: FieldErrors<T>
}

const inputClass = 'mt-1 block w-full rounded-md border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 shadow-xs focus:border-blue-500 focus:ring-blue-500 sm:text-sm'

/** What the project calls its increments (plan-sprint-cadence.md, D6), for both project dialogs. */
export function IncrementTermField<T extends TermFormValues>({ idPrefix, register, preset, errors }: Props<T>) {
  // The generic form's own register, narrowed to the three fields this owns.
  const reg = register as unknown as UseFormRegister<TermFormValues>
  const errs = errors as FieldErrors<TermFormValues>
  return (
    <div>
      <label htmlFor={`${idPrefix}-term`} className="block text-sm font-medium text-gray-700 dark:text-gray-300">Increments are called</label>
      <select id={`${idPrefix}-term`} {...reg('term_preset')} aria-describedby={`${idPrefix}-term-hint`} className={inputClass.replace('w-full', 'w-48')}>
        {TERM_PRESETS.map((p) => <option key={p.one} value={p.one}>{p.one} / {p.many}</option>)}
        <option value="custom">Custom…</option>
      </select>
      {preset === 'custom' && (
        <div className="mt-2 grid grid-cols-2 gap-3">
          <div>
            <label htmlFor={`${idPrefix}-term-one`} className="block text-xs text-gray-600 dark:text-gray-400">Singular</label>
            <input id={`${idPrefix}-term-one`} {...reg('term_one')} placeholder="e.g. Release Train" className={inputClass} />
            {errs.term_one && <p className="mt-1 text-xs text-red-600">{errs.term_one.message}</p>}
          </div>
          <div>
            <label htmlFor={`${idPrefix}-term-many`} className="block text-xs text-gray-600 dark:text-gray-400">Plural</label>
            <input id={`${idPrefix}-term-many`} {...reg('term_many')} placeholder="e.g. Release Trains" className={inputClass} />
            {errs.term_many && <p className="mt-1 text-xs text-red-600">{errs.term_many.message}</p>}
          </div>
        </div>
      )}
      <p id={`${idPrefix}-term-hint`} className="mt-1 text-xs text-gray-400 dark:text-gray-500">
        The word the planner, its exports and reports use for this project&rsquo;s increments.
      </p>
    </div>
  )
}
