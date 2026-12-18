import '@tanstack/react-start/server-only'
import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { noStoreText } from '../auth.ts'
import { i18nFor, type LocaleAccount } from './locale.ts'

/** What a link a reader opened from a page answers when the thing it names isn't theirs, or is gone. */
export const NOT_FOUND = msg`Not found`

/** What such a link answers when the server failed. */
export const FAILED = msg`Something went wrong. Try again in a few minutes.`

/**
 * A plain-text answer to a link a reader opens from a page, such as a download, in the language that page was in:
 * `session`'s choice, then the request's languages, then English, with `Content-Language` saying which. It's never
 * stored; a caller adds any other header, such as `Retry-After`.
 */
export async function pageText(
  request: Request,
  session: LocaleAccount,
  status: number,
  message: MessageDescriptor,
): Promise<Response> {
  const i18n = await i18nFor(request, session)
  const answer = noStoreText(status, i18n._(message))
  answer.headers.set('content-language', i18n.locale)
  return answer
}
