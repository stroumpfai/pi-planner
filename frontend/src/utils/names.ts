/** "Project 2" before "Project 10", and case never decides the order. */
const byName = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })

/** Sort comparator for anything with a `name`, in the home page's A–Z order. */
export const compareByName = (a: { readonly name: string }, b: { readonly name: string }): number =>
  byName.compare(a.name, b.name)

/** "ASTRANA" → "AS", "Data Platform" → "DP". */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  const letters = words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? '?').slice(0, 2)
  return letters.toUpperCase()
}
