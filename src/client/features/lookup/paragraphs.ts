export interface ParagraphPair {
  original: string
  translation: string
}

const linesOf = (text: string) =>
  text
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean)

/**
 * Each paragraph of a passage beside its translation, when both have the same number of paragraphs and there are at
 * least two; null otherwise, and the translation is shown whole.
 */
export function pairParagraphs(original: string, translation: string): ParagraphPair[] | null {
  const originals = linesOf(original)
  const translations = linesOf(translation)
  if (originals.length < 2 || originals.length !== translations.length) return null
  return originals.map((paragraph, i) => ({ original: paragraph, translation: translations[i] ?? '' }))
}
