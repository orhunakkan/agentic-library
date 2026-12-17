/** An accepted answer with at least this many letters, and no digit, forgives one slip. */
const SLIP_LETTERS = 6

/** Punctuation, but for the signs that name things, as in C#. */
const PUNCTUATION = '(?![#%&*@])\\p{P}'
const BETWEEN_DIGITS = new RegExp(`(?<=\\p{N})${PUNCTUATION}(?=\\p{N})`, 'gu')
const ANY_PUNCTUATION = new RegExp(PUNCTUATION, 'gu')
const THOUSANDS_COMMA = /(?<=\p{N}),(?=\p{N}{3}(?!\p{N}))/gu
/** A hyphen or dash before a number that nothing precedes, which U+2212 stands for, as that isn't punctuation. */
const MINUS = /(?<![\p{L}\p{N}\p{P}])\p{Pd}(?=\p{N})/gu

/**
 * Both ways an answer is compared: with its punctuation as spaces, and left out, so "self-taught" is "self taught" and
 * "e-mail" is "email". In one case, by way of capitals, as Turkish ı and German ß have none of their own; without
 * accents, and without one leading article. Only the accents of Latin, Greek and Cyrillic letters go: the vowel signs of
 * Hindi or Arabic change the word. Punctuation between digits is never left out, as 3.5 isn't 35, but for a comma
 * between thousands, and a minus stays.
 */
function folded(text: string): { spaced: string; joined: string } {
  const plain = text
    .normalize('NFKC')
    .toUpperCase()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .normalize('NFC')
    .replace(THOUSANDS_COMMA, '')
    .replace(MINUS, '−')
    .replace(BETWEEN_DIGITS, ' ')
  const tidy = (words: string) =>
    words
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^(?:the|an|a) (?=\S)/, '')
  return { spaced: tidy(plain.replace(ANY_PUNCTUATION, ' ')), joined: tidy(plain.replace(ANY_PUNCTUATION, '')) }
}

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
  const wanted = folded(accepted)
  if (!/[\p{L}\p{N}]/u.test(wanted.spaced)) return given.trim() === accepted.trim() ? 'right' : 'wrong'
  const answer = folded(given)
  if (answer.spaced === wanted.spaced || answer.joined === wanted.joined) return 'right'
  return forgivesSlip(wanted.spaced) && isOneSlip(answer.spaced, wanted.spaced) ? 'close' : 'wrong'
}

/**
 * Marks a blank against its accepted answers, forgiving case, accents, punctuation and an article, and calling one
 * slip in a long word `close`, which counts as right. An accepted answer with no letter or digit, such as an operator,
 * is compared as typed.
 */
export function markBlank(given: string, accepted: readonly string[]): 'right' | 'close' | 'wrong' {
  const marks = accepted.map((answer) => markAgainst(given, answer))
  return marks.find((mark) => mark === 'right') ?? marks.find((mark) => mark === 'close') ?? 'wrong'
}
