import '@tanstack/react-start/server-only'
import { readFile } from 'node:fs/promises'
import { privateCover } from '~/shared/content/private-book'
import { type YearBook, yearParam } from '~/shared/reading-stats/year-review'
import { sessionForRequest } from '../auth.ts'
import { COVER_HEADERS, imageText } from '../book-details/actions.ts'
import { readCover } from '../book-details/store.ts'
import { refFor } from '../books/ref.ts'
import { renderCardPng } from '../card-image.ts'
import { type Db, getDb, isDatabaseConfigured } from '../db.ts'
import { i18nFor } from '../i18n/locale.ts'
import { logError } from '../redact.ts'
import { catalogueBook, coverFile } from '../repository.ts'
import { yearReviewFor } from './year.ts'
import { type CardCover, MAX_CARD_COVERS, renderYearCardSvg } from './year-card.ts'

const notFound = () => imageText(404, 'Not found')

/** A book's cover: its own image, the reader's upload for their own book, or a generated one; null for a removed book. */
async function coverOf(db: Db, userId: number, book: YearBook): Promise<CardCover | null> {
  const ref = refFor(book.book)
  if (ref.userBookId !== null) {
    const uploaded = await readCover(db, userId, ref.userBookId)
    if (uploaded) return { image: { type: uploaded.mediaType, base64: Buffer.from(uploaded.bytes).toString('base64') } }
    return { generated: { title: book.title, author: book.author, cover: privateCover(book.title) } }
  }
  const file = await coverFile(book.book)
  if (file) return { image: { type: file.meta.type, base64: (await readFile(file.path)).toString('base64') } }
  const meta = await catalogueBook(book.book)
  return meta ? { generated: { title: meta.title, author: meta.author, cover: meta.cover } } : null
}

/** The covers of up to six different books the reader finished in the year, the most recently finished first. */
export async function yearCovers(db: Db, userId: number, finished: readonly YearBook[]): Promise<CardCover[]> {
  const seen = new Set<string>()
  const covers: CardCover[] = []
  for (const book of [...finished].reverse()) {
    if (covers.length === MAX_CARD_COVERS) break
    if (seen.has(book.book)) continue
    seen.add(book.book)
    const cover = await coverOf(db, userId, book)
    if (cover) covers.push(cover)
  }
  return covers
}

/**
 * The year in review as a PNG, for the signed-in reader alone: a 404 signed out, or for a year that isn't one of theirs.
 * `?titles=0` leaves out covers and titles. Nothing is kept: the card is drawn on each request.
 */
export async function handleYearImage(request: Request, yearText: string): Promise<Response> {
  const year = yearParam(yearText)
  if (year === null || !isDatabaseConfigured()) return notFound()
  const session = await sessionForRequest(request)
  if (!session) return notFound()
  try {
    const db = getDb()
    const found = await yearReviewFor(db, session.userId, year)
    if (found.state !== 'ready' || !found.years.includes(year)) return notFound()
    const titles = new URL(request.url).searchParams.get('titles') !== '0'
    const covers = titles ? await yearCovers(db, session.userId, found.review.finished) : []
    const i18n = await i18nFor(request, session)
    const png = renderCardPng(renderYearCardSvg(i18n, found.review, covers, { titles }), 1080)
    return new Response(png, {
      headers: {
        'content-type': 'image/png',
        'content-length': String(png.length),
        'content-disposition': `inline; filename="folio-${year}.png"`,
        ...COVER_HEADERS,
      },
    })
  } catch (error) {
    logError('year image', error)
    return imageText(503, 'Unavailable')
  }
}
