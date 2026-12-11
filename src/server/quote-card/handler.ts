import '@tanstack/react-start/server-only'
import { slugify } from '~/shared/import/slug'
import { isUuid } from '~/shared/uuid'
import { NO_STORE, noStoreText, retryAfterHeader, sessionForRequest, toSignIn } from '../auth.ts'
import { COVER_HEADERS } from '../book-details/actions.ts'
import { renderCardPng } from '../card-image.ts'
import { getDb, isDatabaseConfigured } from '../db.ts'
import { highlightQuote } from '../highlights/resolve.ts'
import { takePace } from '../pace.ts'
import { logError } from '../redact.ts'
import { renderQuoteSvg } from './svg.ts'

/** The longest a card's file name may be before "-quote.png". */
const NAME_MAX = 60

/** The card's file name: the book's title as a slug, cut to 60 characters, or "quote" when that leaves nothing. */
function quoteFileName(title: string): string {
  const slug = slugify(title).slice(0, NAME_MAX).replace(/-+$/, '')
  return slug ? `${slug}-quote.png` : 'quote.png'
}

function limited(retryAt: Date): Response {
  return new Response('You’ve made a lot of images. Try again in a few minutes.', {
    status: 429,
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': NO_STORE,
      'retry-after': retryAfterHeader(retryAt, Date.now()),
    },
  })
}

/**
 * A highlight as a quote card, `/account/highlights/image/<id>`: a PNG of the passage with its book's title and
 * author, for the highlight's owner alone. Someone else's highlight, or one that is gone, is not found; a visitor who
 * is signed out signs in first. `?download=1` makes it a download. Nothing is kept: the card is drawn on each request.
 */
export async function handleQuoteCard(request: Request, id: string): Promise<Response> {
  if (!isUuid(id)) return noStoreText(404, 'Not found')
  const session = isDatabaseConfigured() ? await sessionForRequest(request) : null
  if (!session) return toSignIn(`/account/highlights/image/${id}`)
  try {
    const quote = await highlightQuote(getDb(), session.userId, id)
    if (!quote) return noStoreText(404, 'Not found')
    const retryAt = await takePace(getDb(), 'quote-card', String(session.userId))
    if (retryAt) return limited(retryAt)
    const png = renderCardPng(renderQuoteSvg(quote), 1080)
    const disposition = new URL(request.url).searchParams.get('download') === '1' ? 'attachment' : 'inline'
    return new Response(png, {
      headers: {
        ...COVER_HEADERS,
        'content-type': 'image/png',
        'content-length': String(png.length),
        'content-disposition': `${disposition}; filename="${quoteFileName(quote.title)}"`,
      },
    })
  } catch (error) {
    logError('quote card', error)
    return noStoreText(500, 'Something went wrong. Try again in a few minutes.')
  }
}
