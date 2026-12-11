import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import type { PrivateBookFact, PrivateBookFactKey } from '~/shared/content/private-book'
import { formatCount, formatNumber } from '~/shared/i18n/intl-format'

const FACT_LABELS: Record<Exclude<PrivateBookFactKey, 'files'>, MessageDescriptor> = {
  chapters: msg`Chapters`,
  pictures: msg`Pictures`,
  language: msg`Language`,
  imported: msg`Imported`,
  saved: msg`Saved`,
  isbn: msg`ISBN`,
  publisher: msg`Publisher`,
  published: msg`Published`,
  series: msg`Series`,
  audiobook: msg`Audiobook`,
}

/** A fact's name in the page's language; a fact saved on a device before facts had keys keeps its English. */
export function factLabel(fact: PrivateBookFact): MessageDescriptor | string {
  if (!fact.key) return fact.label
  if (fact.key === 'files') {
    const count = fact.files?.count ?? 1
    return msg`${plural(count, { one: 'File', other: 'Files' })}`
  }
  return FACT_LABELS[fact.key]
}

/** An audiobook's or a chapter's length, such as "11 h 32 min", "45 min" or "30 s". */
export function lengthMessage(ms: number): MessageDescriptor {
  if (ms < 60_000) {
    const seconds = Math.min(59, Math.max(1, Math.round(ms / 1000)))
    return msg`${seconds} s`
  }
  const minutes = Math.round(ms / 60_000)
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (!hours) return msg`${minutes} min`
  return rest ? msg`${hours} h ${rest} min` : msg`${hours} h`
}

/**
 * A file's size in KB below a megabyte and MB above it, with one decimal below 10 MB, written for `locale` and never
 * grouped, so 1536 MB stays as it was. This is the rule the server's English used for an audiobook's facts and files
 * (`fileSize` in `private-book.ts`), so the audiobook pages keep their sizes as they were; other pages write sizes as
 * `byteSize` does.
 */
export function fileSizeMessage(bytes: number, locale: string): MessageDescriptor {
  if (bytes < 1024 * 1024) {
    const kilobytes = formatCount(locale, Math.max(1, Math.round(bytes / 1024)))
    return msg`${kilobytes} KB`
  }
  const mb = bytes / (1024 * 1024)
  const megabytes = formatNumber(locale, mb, { maximumFractionDigits: mb < 10 ? 1 : 0, useGrouping: false })
  return msg`${megabytes} MB`
}

/** A book's number in its series, for `locale`: two decimals at most and never grouped, as the server's English was. */
export const seriesNumberIn = (locale: string, number: number): string =>
  formatNumber(locale, number, { maximumFractionDigits: 2, useGrouping: false })

/**
 * A fact's value in the page's language, for a fact that isn't a language or a date: a string to show as it is, or a
 * message. `translate` writes a message nested in another, such as a file's size.
 */
export function factValue(
  fact: PrivateBookFact,
  locale: string,
  translate: (message: MessageDescriptor) => string,
): MessageDescriptor | string {
  if (fact.key === 'audiobook' && fact.ms !== undefined) return lengthMessage(fact.ms)
  if (fact.key === 'files' && fact.files) {
    const { type, count, bytes } = fact.files
    const size = translate(fileSizeMessage(bytes, locale))
    const files = formatCount(locale, count)
    return type === 'mp4'
      ? msg`M4B · ${size}`
      : msg`${plural(count, { one: `${files} MP3 file`, other: `${files} MP3 files` })} · ${size}`
  }
  if (fact.key === 'series' && fact.series) {
    const { name } = fact.series
    if (fact.series.number === null) return name
    const number = seriesNumberIn(locale, fact.series.number)
    return msg`${name}, book ${number}`
  }
  return fact.value
}
