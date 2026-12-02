/** Words an audiobook's or an edition's title ends with that don't name the book itself. */
const TRAILING = /(^|\s)(\(unabridged\)|a novel|audiobook)$/

const plain = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[\p{P}\p{S}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/**
 * A title as pairing compares it: lower case, no subtitle after a colon, no trailing "(Unabridged)", "A Novel" or
 * "Audiobook", and no punctuation, accents or extra spaces.
 */
export function pairingKey(title: string): string {
  let key = title.split(':')[0]?.toLowerCase().trim() ?? ''
  for (let before = ''; before !== key; ) {
    before = key
    key = key.replace(TRAILING, '').replace(/[\s\p{P}]+$/u, '')
  }
  return plain(key)
}

export type RankedChoice<T> = T & { suggested: boolean }

/**
 * The ebooks to offer an audiobook, best first: the same title, then the same author, then the rest by title. The
 * first is suggested only when its title is the audiobook's.
 */
export function rankEbookChoices<T extends { title: string; author: string }>(
  audiobook: { title: string; author: string },
  choices: readonly T[],
): RankedChoice<T>[] {
  const title = pairingKey(audiobook.title)
  const author = plain(audiobook.author)
  const scored = choices.map((choice) => {
    const sameTitle = title !== '' && pairingKey(choice.title) === title
    const sameAuthor = author !== '' && plain(choice.author) === author
    return { choice, sameTitle, score: (sameTitle ? 2 : 0) + (sameAuthor ? 1 : 0) }
  })
  scored.sort((a, b) => b.score - a.score || a.choice.title.localeCompare(b.choice.title))
  return scored.map(({ choice, sameTitle }, i) => ({ ...choice, suggested: i === 0 && sameTitle }))
}
