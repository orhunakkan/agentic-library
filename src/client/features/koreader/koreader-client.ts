import { postBody } from '~/client/lib/post'
import type { KoreaderLinkBody } from '~/shared/koreader/source'

/** What a link came to: when the book was linked, or not linked, for any reason. */
export type LinkAnswer = { ok: true; at: string } | { ok: false }

const bookPath = (bookId: string) => `/account/books/${encodeURIComponent(bookId)}/koreader`

/** Links one of the reader's books to the file it was imported from, so KOReader's progress sync finds it. */
export async function sendLink(bookId: string, body: KoreaderLinkBody): Promise<LinkAnswer> {
  const answer = await postBody(bookPath(bookId), JSON.stringify(body), 'application/json')
  if (!answer?.ok || answer.data.linked !== true || typeof answer.data.at !== 'string') return { ok: false }
  return { ok: true, at: answer.data.at }
}
