import DOMPurify from 'dompurify'
import { marked } from 'marked'

/**
 * Markdown → HTML safe to put in the page. Report Markdown comes from our own
 * server, but it quotes names people typed (PIs, features, PBIs), so the HTML is
 * sanitised: a feature called `<img onerror=…>` stays text, never markup. Both
 * libraries are bundled, so this works offline.
 */
export function renderMarkdown(text: string): string {
  const html = marked.parse(text, { async: false, gfm: true })
  return DOMPurify.sanitize(html)
}

/** The text in a Blob. FileReader, because jsdom (the unit tests) lacks Blob.text(). */
export function readBlobText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the file'))
    reader.readAsText(blob)
  })
}
