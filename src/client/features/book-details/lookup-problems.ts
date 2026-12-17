import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import type { LookupSource } from '~/shared/content/private-book'
import type { Applied, LookupProblem } from './details-client'

/** The sites a match may be from, by name. */
export const SITE_NAMES: Record<LookupSource, MessageDescriptor> = {
  'open-library': msg`Open Library`,
  'google-books': msg`Google Books`,
  librivox: msg`LibriVox`,
}

export type LookupPanelProblem = LookupProblem | 'cover-too-large' | 'cover-failed'

export const LOOKUP_PROBLEMS: Record<LookupPanelProblem, MessageDescriptor> = {
  rate: msg`You’ve looked up 30 times in the last hour. Try again later.`,
  busy: msg`The book lookup is busy. Try again in a moment.`,
  unavailable: msg`The book lookup couldn’t be reached. Try again later.`,
  'cover-too-large': msg`That cover is too large to use. (The description is still applied.)`,
  'cover-failed': msg`That cover couldn’t be fetched. (The description is still applied.)`,
  not_found: msg`This book isn’t on your shelf any more.`,
  signed_out: msg`You’ve been signed out. Sign in and try again.`,
  invalid: msg`Enter a title or an ISBN.`,
}

export const NO_MATCHES = msg`No matches. Try fewer words, or the ISBN.`

export function matchesMessage(count: number): MessageDescriptor {
  if (count === 0) return NO_MATCHES
  return msg`${plural(count, { one: '# match', other: '# matches' })}`
}

/** What the toast says once a match is applied, from what it changed. */
export function appliedMessage({ changed }: Pick<Applied, 'changed'>): MessageDescriptor {
  if (changed.cover && changed.description) return msg`Cover and description added.`
  if (changed.cover) return msg`Cover added.`
  if (changed.description) return msg`Description added.`
  if (Object.values(changed).some(Boolean)) return msg`Details added.`
  return msg`That match had nothing new to add.`
}
