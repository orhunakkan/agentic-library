/** An accepted answer with at least this many letters, and no digit, forgives one slip. */
const SLIP_LETTERS = 6

/**
 * An answer as it is compared: one case, without accents, its punctuation as spaces (but not the signs that name
 * things, as in C#), and without one leading article. Only the accents of Latin, Greek and Cyrillic letters go: the
 * vowel signs of Hindi or Arabic change the word.
 */
const fold = (text: string) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .normalize('NFC')
    .replace(/(?![#%&*@])\p{P}/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:the|an|a) (?=\S)/, '')

/** A character a slip can be in: a letter, its vowel sign, or the space punctuation leaves. */
const isLetter = (char: string | undefined) => char !== undefined && /^[\p{L}\p{M} ]$/u.test(char)

/** Whether two different words are one letter apart: one added, missing, changed or swapped with its neighbour. */
function isOneSlip(given: string, accepted: string): boolean {
  const a = [...given]
  const b = [...accepted]
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let end = 0
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  const left = a.slice(start, a.length - end)
  const right = b.slice(start, b.length - end)
  if (![...left, ...right].every(isLetter)) return false
  if (left.length <= 1 && right.length <= 1) return true
  return left.length === 2 && right.length === 2 && left[0] === right[1] && left[1] === right[0]
}

const forgivesSlip = (accepted: string) =>
  !/\p{N}/u.test(accepted) && (accepted.match(/\p{L}/gu)?.length ?? 0) >= SLIP_LETTERS

function markAgainst(given: string, accepted: string): 'right' | 'close' | 'wrong' {
  const wanted = fold(accepted)
  if (!wanted) return given.trim() === accepted.trim() ? 'right' : 'wrong'
  const answer = fold(given)
  if (answer === wanted) return 'right'
  return forgivesSlip(wanted) && isOneSlip(answer, wanted) ? 'close' : 'wrong'
}

/**
 * Marks a blank against its accepted answers, forgiving case, accents, punctuation and an article, and calling one
 * slip in a long word `close`, which counts as right. An accepted answer of punctuation alone is compared as typed.
 */
export function markBlank(given: string, accepted: readonly string[]): 'right' | 'close' | 'wrong' {
  const marks = accepted.map((answer) => markAgainst(given, answer))
  return marks.find((mark) => mark === 'right') ?? marks.find((mark) => mark === 'close') ?? 'wrong'
}
