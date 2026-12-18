/**
 * The words in `texts` that the pseudo-locale would have accented: two or more letters, all plain A to Z. The
 * pseudo-locale accents every letter but v and x, so a word made only of plain letters was never translated. `allowed`
 * names words that stay as they are in every language, such as the site's name.
 */
export function untranslatedWords(texts: readonly string[], allowed: readonly string[] = []): string[] {
  return texts
    .flatMap((text) => (text.match(/\p{L}+/gu) ?? []).filter((word) => /^[A-Za-z]{2,}$/.test(word)))
    .filter((word) => !allowed.includes(word))
}
