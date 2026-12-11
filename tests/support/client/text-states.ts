import { expect } from 'vitest'

/**
 * `text` with an acute accent on every letter, as data in a pseudo-locale test: a title or a name made this way is
 * never a word of plain A to Z letters, so `untranslatedWords` finds only the interface text left unmarked. A letter
 * with no accented form of its own keeps the accent as a separate mark, which splits it off as a word of one letter.
 */
const ACUTE = String.fromCodePoint(0x301)

export const accented = (text: string): string =>
  text.replace(/[A-Za-z]/g, (letter) => `${letter}${ACUTE}`).normalize('NFC')

/**
 * The words that `Intl` writes for `locale`, such as a month or a language's name, which the pseudo-locale has no
 * catalogue of its own to accent: a test allows them as it allows data.
 */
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
 * Writes each `<time>` on the page as its ISO value, as a pseudo-locale check reads the page: `Intl` writes month names
 * in plain letters that no catalogue accents. Where a `<time>` holds a message around its date, as the reading status's
 * "Finished 3 Dec 2026" does, a check keeps its text and allows the date's words with `intlWords` instead.
 */
export function timesAsIso(): void {
  for (const time of document.querySelectorAll<HTMLTimeElement>('time'))
    if (time.dateTime) time.textContent = time.dateTime
}

/**
 * Every month's and weekday's name, long and short, as `Intl` writes them in `locale`: a check allows them where a
 * date sits inside a message, as `timesAsIso` can't take the date out without the message around it.
 */
export function intlDateWords(locale: string): string[] {
  const days = Array.from({ length: 12 }, (_, month) => new Date(Date.UTC(2026, month, month + 1)))
  const formats = [{ month: 'long' }, { month: 'short' }, { weekday: 'long' }, { weekday: 'short' }] as const
  return intlWords(
    ...formats.flatMap((format) => days.map((day) => day.toLocaleDateString(locale, { ...format, timeZone: 'UTC' }))),
  )
}
