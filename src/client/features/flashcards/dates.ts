import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { formatDate, formatNumber } from '~/shared/i18n/intl-format'

/** A day such as 14 Nov, with its year only outside `now`'s, as a page in `locale` writes it. */
export function dayLabel(iso: string, now: Date, locale: string): string {
  const date = new Date(iso)
  return formatDate(locale, date, {
    day: 'numeric',
    month: 'short',
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  })
}

const isDue = (iso: string, now: Date) => new Date(iso).getTime() <= now.getTime()

export function dueLabel(iso: string, now: Date, locale: string): MessageDescriptor {
  if (isDue(iso, now)) return msg`Due now`
  const day = dayLabel(iso, now, locale)
  return msg`Next review ${day}`
}

export function bookLine(
  book: { cards: number; due: number; nextDueAt: string },
  now: Date,
  locale: string,
): MessageDescriptor {
  if (book.due > 0) {
    const due = formatNumber(locale, book.due)
    return msg`${plural(book.cards, { one: `# card · ${due} due`, other: `# cards · ${due} due` })}`
  }
  const day = dayLabel(book.nextDueAt, now, locale)
  return msg`${plural(book.cards, { one: `# card · next due ${day}`, other: `# cards · next due ${day}` })}`
}

export function nextDueLine(nextDueAt: string | null, now: Date, ended: boolean, locale: string): MessageDescriptor {
  if (nextDueAt === null)
    return ended ? msg`Done for now. You’ve reviewed every card.` : msg`No cards in this book yet.`
  const day = dayLabel(nextDueAt, now, locale)
  return ended ? msg`Done for now. Next card due on ${day}.` : msg`Nothing due. Next card due on ${day}.`
}
