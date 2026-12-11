import { expect } from 'vitest'

/**
 * `text` with an acute accent on every letter, as data in a pseudo-locale test: a title or a name made this way is
 * never a word of plain A to Z letters, so `untranslatedWords` finds only the interface text left unmarked. A letter
 * with no accented form of its own keeps the accent as a separate mark, which splits it off as a word of one letter.
 */
const ACUTE = String.fromCodePoint(0x301)

export const accented = (text: string): string =>
  text.replace(/[A-Za-z]/g, (letter) => `${letter}${ACUTE}`).normalize('NFC')

/** The words in `texts`, such as a shelf's name, for a pseudo-locale check to allow as it allows data. */
export const intlWords = (...texts: readonly string[]): string[] =>
  texts.flatMap((text) => text.match(/\p{L}+/gu) ?? [])

/**
 * Settles every cover image on the page as one that couldn't load, so each cover shows the one drawn from its title,
 * as it does with no network. A cover's image loads lazily, so whether it fails before a test reads the page's text
 * would otherwise depend on timing.
 */
export async function settleCovers(): Promise<void> {
  for (const image of document.querySelectorAll('.cover img')) image.dispatchEvent(new Event('error'))
  await expect.poll(() => document.querySelectorAll('.cover img').length).toBe(0)
}

/**
 * Writes each `<time>` on the page as its ISO value, as a pseudo-locale check reads the page: a time the account pages'
 * `DateTime` writes is in the zone of whoever renders it, which differs between machines.
 */
export function timesAsIso(): void {
  for (const time of document.querySelectorAll<HTMLTimeElement>('time'))
    if (time.dateTime) time.textContent = time.dateTime
}
