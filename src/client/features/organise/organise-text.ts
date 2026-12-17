import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { FAILED_MESSAGE, INVALID_MESSAGE } from '~/client/features/account/account-messages'
import { formatCount } from '~/shared/i18n/intl-format'
import {
  MAX_PROPOSED,
  ORGANISE_DONE,
  type OrganiseDone,
  type OrganiseError,
  type OrganiseProblem,
  type OrganiseScope,
} from '~/shared/organise/contract'
import { MAX_SHELF_BOOKS_PER_USER, MAX_SHELVES_PER_USER } from '~/shared/shelves/shelves'

export type OrganiseNotice = OrganiseDone | OrganiseError

export const isDone = (notice: OrganiseNotice): notice is OrganiseDone =>
  (ORGANISE_DONE as readonly string[]).includes(notice)

const mostShelves = MAX_SHELVES_PER_USER
const mostBooks = MAX_SHELF_BOOKS_PER_USER
const mostWaiting = MAX_PROPOSED

const NO_KEY = msg`No model can answer. Add an API key for the model you chose for Ask, or your own endpoint, on API keys.`
export const FULL_MESSAGE = msg`${mostWaiting} suggestions are waiting for you, the most there can be. Look through some of them first.`

const ERROR_MESSAGES: Record<OrganiseError, MessageDescriptor> = {
  no_key: NO_KEY,
  model_changed: msg`Your Ask model or endpoint changed since you opened this page, so nothing was sent. The page names the new one now: press again to use it.`,
  busy: msg`There is already a run to finish. Let it go on, or stop it, before you start another.`,
  nothing: msg`There was nothing to go through. The page is up to date now.`,
  review: FULL_MESSAGE,
  missing: msg`That book wasn’t found. It may have been deleted.`,
  none: msg`Nothing was ticked, so nothing changed.`,
  gone: msg`Those suggestions were gone already. The page is up to date now.`,
  'smart-shelf': msg`That shelf is smart now, so it fills itself by its rules. The suggestions for it are gone.`,
  'limit-shelves': msg`You have ${mostShelves} shelves, the most there can be. Delete one, then add these.`,
  'limit-books': msg`Those don’t fit: your shelves can hold ${mostBooks} books in all. Take some off, or tick fewer.`,
  'full-tags': msg`Nothing was tagged: a highlight can have ten tags, and those have ten already.`,
  invalid: INVALID_MESSAGE,
  unavailable: FAILED_MESSAGE,
}

/** What a form came to; `count` is how many items it was about, written for `locale`. */
export function noticeText(notice: OrganiseNotice, count: number, locale: string): MessageDescriptor {
  const shown = formatCount(locale, count)
  switch (notice) {
    case 'started':
      return msg`Started. What your model suggests shows here as it comes. You can leave this page meanwhile.`
    case 'continued':
      return msg`Going on. What your model suggests shows here as it comes. You can leave this page meanwhile.`
    case 'stopped':
      return msg`Stopped. Nothing more is sent, and what was suggested already is kept.`
    case 'shelved':
      return count === 0
        ? msg`Nothing to add: they’re on that shelf already, or were deleted.`
        : msg`${plural(count, { one: `${shown} added to the shelf.`, other: `${shown} added to the shelf.` })}`
    case 'tagged':
      return count === 0
        ? msg`Nothing to tag: they have that tag already.`
        : msg`${plural(count, { one: `${shown} highlight tagged.`, other: `${shown} highlights tagged.` })}`
    case 'tagged-full':
      return msg`${plural(count, { one: `Tagged, but for ${shown} highlight that has ten tags already.`, other: `Tagged, but for ${shown} highlights that have ten tags already.` })}`
    case 'dismissed':
      return msg`${plural(count, { one: `${shown} suggestion dismissed.`, other: `${shown} suggestions dismissed.` })}`
    case 'cleared':
      return msg`Cleared. Start may ask about those again.`
    default:
      return ERROR_MESSAGES[notice]
  }
}

/** Why a run waits. The hour's limit is said with its time, so it isn't here. */
export const PROBLEM_MESSAGES: Record<Exclude<OrganiseProblem, 'limited'>, MessageDescriptor> = {
  no_key: NO_KEY,
  model_changed: msg`Your Ask model or endpoint changed. Continue goes on with the one you chose now.`,
  key_rejected: msg`Your API key was refused. Check it on API keys, then continue.`,
  billing: msg`Your provider says there is no credit left on your key. Continue once there is.`,
  busy: msg`The model is busy. Continue in a few minutes.`,
  unreachable: msg`Folio couldn’t reach the model. Check that it’s running, then continue.`,
  bad_format: msg`Your model’s answers couldn’t be read, twice in a row. Continue tries again; another model may do better.`,
  too_long: msg`That was too long for your model. Continue tries again.`,
  failed: msg`Something went wrong. Continue goes on from where it stopped.`,
}

export const SCOPE_TITLES: Record<OrganiseScope, MessageDescriptor> = {
  books: msg`Books`,
  articles: msg`Articles`,
  highlights: msg`Highlights`,
}

/** How many of a scope aren't sorted and weren't asked about, as those asked about are left out until they're cleared. */
export function unsortedText(scope: OrganiseScope, count: number, locale: string): MessageDescriptor {
  const shown = formatCount(locale, count)
  if (count === 0) return msg`Nothing new to look at.`
  if (scope === 'books')
    return msg`${plural(count, { one: `${shown} book or audiobook on no shelf that your model hasn’t looked at.`, other: `${shown} books and audiobooks on no shelf that your model hasn’t looked at.` })}`
  if (scope === 'articles')
    return msg`${plural(count, { one: `${shown} article on no shelf that your model hasn’t looked at.`, other: `${shown} articles on no shelf that your model hasn’t looked at.` })}`
  return msg`${plural(count, { one: `${shown} highlight with no tag that your model hasn’t looked at.`, other: `${shown} highlights with no tag that your model hasn’t looked at.` })}`
}

/** What goes to the model for each item of a scope. */
export const SENT_MESSAGES: Record<OrganiseScope, MessageDescriptor> = {
  books: msg`Sent for each: its title, author, language, description, chapter titles and the first lines of its text, with the names of your shelves. An audiobook has no text to send.`,
  articles: msg`Sent for each, archived ones too: its title, site and language, and its summary if it has one, or else its description and the first lines of its text, with the names of your shelves.`,
  highlights: msg`Sent for each: the passage, your note on it, and the book’s title and author, with the tags you use most.`,
}
