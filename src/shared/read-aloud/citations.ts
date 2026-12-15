/** Numbers of one to three digits, joined by , ; - or –, with spaces around them if any. */
const NUMBERS = String.raw`\s*\d{1,3}(?:\s*[,;–-]\s*\d{1,3})*\s*`

const BRACKETED = new RegExp(String.raw`\[${NUMBERS}\]`, 'g')

const SUPERSCRIPT = new RegExp(String.raw`^(?:${NUMBERS}|\s*[*†‡]+\s*|\s*\[(?:${NUMBERS}|\s*[*†‡]+\s*)\]\s*)$`)

/** A word of three or more letters, or the punctuation that ends a clause or a quotation. */
const BEFORE_CITATION = /(?:[\p{L}\p{M}]{3}|[.,;:!?…)”’»"])$/u

export interface TextSpan {
  start: number
  end: number
}

/** The citations in square brackets: `[12]`, `[3, 7]`, `[4–6]`, `[2; 9]`. A year or a letter in brackets is none. */
export function bracketCitations(text: string): TextSpan[] {
  return [...text.matchAll(BRACKETED)].map((match) => ({ start: match.index, end: match.index + match[0].length }))
}

/**
 * Whether a superscript is a citation: its text is such numbers, or * † ‡, bare or in square brackets, and `before`,
 * the text it follows, ends in a word of three or more letters or in punctuation. After a digit, a space or a shorter
 * word it is an exponent, as in 10⁶, x² and km².
 */
export function isSuperscriptCitation(inner: string, before: string): boolean {
  return SUPERSCRIPT.test(inner) && BEFORE_CITATION.test(before)
}
