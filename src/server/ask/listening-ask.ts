import '@tanstack/react-start/server-only'
import { requestIp } from '../auth.ts'
import { signedInEndpoints } from '../signed-in.ts'
import { type AskOptions, type AskRefusal, MAX_BODY_BYTES, prepareAsk, preparedResponse } from './ask.ts'
import { justHeard } from './heard.ts'
import { parseListeningAsk } from './input.ts'
import { listeningPlace } from './listening.ts'

const asks = signedInEndpoints<AskRefusal | 'too_early' | 'no_text'>({ maxBytes: MAX_BODY_BYTES })
const { fail: refuse } = asks

/**
 * Answers a question asked in the audiobook player, from the book up to the moment being heard and nothing later. The
 * place comes from the request and the text from it here, so the browser never says what may be read. A transcript
 * still on its way to the place is `no_text`: the panel has said how far it has got.
 */
export const handleListeningAsk = (request: Request, audiobookId: string, options: AskOptions = {}) =>
  asks.post(
    request,
    { log: 'listening ask', parse: parseListeningAsk },
    async ({ session, db, input: { episode, positionMs, ...asked } }) => {
      const place = await listeningPlace(db, session.userId, audiobookId, { episode, positionMs })
      if ('problem' in place) {
        if (place.problem === 'not_found') return refuse(404, 'not_found')
        return refuse(422, place.problem === 'too_early' ? 'too_early' : 'no_text')
      }
      const { basis, book, pageIndex, where, language } = place
      const prepared = await prepareAsk(db, session.userId, {
        book,
        input: {
          ...asked,
          quote: asked.action === 'explain' ? justHeard(book.text, language) : null,
          wholeBook: false,
          highlights: false,
          prompt: null,
          followUp: null,
          mixed: false,
        },
        pageIndex,
        heard: { where, basis },
        ip: requestIp(request),
        detail: asked.spoken ? { spoken: true } : {},
      })
      return preparedResponse(request, prepared, options)
    },
  )
