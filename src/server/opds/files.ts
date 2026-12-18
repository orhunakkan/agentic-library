import '@tanstack/react-start/server-only'
import { isUuid } from '../../shared/uuid.ts'
import { bookCoverImage } from '../book-files/cover.ts'
import { epubResponse } from '../book-files/download.ts'
import { readyTextBookName } from '../user-books.ts'
import { opdsNotFound, opdsRequest } from './gate.ts'

/** The book id in a file name such as `<id>.epub`, when the name is that id and one of `extensions`. */
function idOf(file: string, extensions: readonly string[]): string | null {
  const dot = file.lastIndexOf('.')
  const id = file.slice(0, dot)
  return dot > 0 && extensions.includes(file.slice(dot + 1)) && isUuid(id) ? id : null
}

/**
 * `GET /opds/books/<id>.epub`: the reader's own book or article as an EPUB, taking one `book-download`. An e-reader
 * has no session here, so a refusal from `epubResponse` follows its own Accept-Language; the gate's own answers stay
 * English, as OPDS text for other software isn't translated.
 */
export const handleOpdsDownload = (request: Request, file: string) =>
  opdsRequest(request, 'opds download', async ({ db, owner }) => {
    const id = idOf(file, ['epub'])
    if (id === null) return opdsNotFound()
    return epubResponse(db, owner.userId, id, { request, account: null, detail: { via: 'opds' } })
  })

/**
 * `GET /opds/covers/<id>.<png|jpg>`: the book's cover, stored or drawn, with its own type. The feed names the
 * extension of that type, but a cover changed since the feed was read is still served, as its new type.
 */
export const handleOpdsCover = (request: Request, file: string) =>
  opdsRequest(request, 'opds cover', async ({ db, owner }) => {
    const id = idOf(file, ['png', 'jpg'])
    if (id === null) return opdsNotFound()
    const book = await readyTextBookName(db, owner.userId, id)
    if (!book) return opdsNotFound()
    const cover = await bookCoverImage(db, owner.userId, { id, ...book })
    return new Response(cover.bytes as Uint8Array<ArrayBuffer>, {
      headers: { 'content-type': cover.mediaType, 'x-content-type-options': 'nosniff' },
    })
  })
