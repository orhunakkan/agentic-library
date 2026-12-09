import { type ArticleResult, readArticleAnswer } from '~/client/features/articles/articles-client'
import { post } from '~/client/lib/post'
import { isObject } from '~/shared/lib/json-shape'
import type { MailOpen } from '~/shared/mail-in/contract'
import { SHARE_NAME_HEADER } from '~/shared/share/stash'

const failed: ArticleResult<never> = { ok: false, problem: 'failed', failure: { problem: 'failed' } }

/** An item the server no longer has was saved or discarded on another device: the same as a newsletter saved. */
const gone: ArticleResult<never> = { ok: false, problem: 'exists', failure: { problem: 'exists' } }

function mailOpenOf(body: Record<string, unknown>): MailOpen | undefined {
  const { fetch, finalUrl, html, subject, sender } = body
  if (typeof fetch !== 'string' || typeof finalUrl !== 'string' || typeof html !== 'string') return undefined
  if (typeof subject !== 'string' || !isObject(sender)) return undefined
  const { name, address } = sender
  if (typeof name !== 'string' || typeof address !== 'string') return undefined
  return { fetch, finalUrl, html, subject, sender: { name, address } }
}

/** Opens a waiting newsletter for the article saver: the page it reads, at the message's mid: address. */
export async function openMailItem(id: string): Promise<ArticleResult<MailOpen>> {
  let response: Response
  try {
    response = await post('/account/mail/open', { id })
  } catch {
    return failed
  }
  if (response.status === 404) return gone
  return readArticleAnswer(response, mailOpenOf)
}

/** Deletes a waiting item; true once it is gone from the server, whether this deleted it or something else did. */
export async function discardMailItem(id: string): Promise<boolean> {
  try {
    const response = await post('/account/mail/discard', { id })
    return response.ok || response.status === 404
  } catch {
    return false
  }
}

/** The name an emailed file gets when the one sent with it can't be read. */
const FALLBACK_NAME = 'emailed-book'

function fileName(header: string | null): string {
  try {
    return decodeURIComponent(header ?? '') || FALLBACK_NAME
  } catch {
    return FALLBACK_NAME
  }
}

/** A waiting book file, for the importer as a picked file would be; null when it is gone or can't be fetched. */
export async function fetchMailFile(id: string): Promise<File | null> {
  try {
    const response = await post('/account/mail/file', { id })
    if (!response.ok) return null
    return new File([await response.arrayBuffer()], fileName(response.headers.get(SHARE_NAME_HEADER)))
  } catch {
    return null
  }
}
