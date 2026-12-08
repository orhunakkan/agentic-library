import '@tanstack/react-start/server-only'
import { DAILY_REVIEW_PATH, isReviewAction, parseReviewBody } from '~/shared/daily-review/contract'
import { noStoreJson, seeOther } from '../auth.ts'
import { signedInEndpoints, signedInForm } from '../signed-in.ts'
import { markReviewed, setDailySize } from './store.ts'

/** `{ "action": "retire" }` and the JSON around it, with room to spare. */
const MAX_BODY_BYTES = 1024

const review = signedInEndpoints<'signed_out' | 'invalid' | 'not_found' | 'failed'>({ maxBytes: MAX_BODY_BYTES })

/** Keep, Less often or Don't show again on one of today's picks, as JSON; anything else is not found. */
export const handleReviewAction = (request: Request, id: string, now = new Date()) =>
  review.post(request, { log: 'daily review action', parse: parseReviewBody }, async ({ session, db, input }) =>
    (await markReviewed(db, session.userId, id, input.action, now)) === 'done'
      ? noStoreJson(200, { done: true })
      : review.fail(404, 'not_found'),
  )

type FormAnswer = { status: 'size' } | { error: 'invalid' | 'missing' | 'unavailable' } | null

/** Back to the Daily review page, with what came of the form when there is something to say. */
function backTo(answer: FormAnswer): Response {
  return seeOther(answer ? `${DAILY_REVIEW_PATH}?${new URLSearchParams(answer)}` : DAILY_REVIEW_PATH)
}

const field = (form: FormData, name: string) => {
  const value = form.get(name)
  return typeof value === 'string' ? value : null
}

/** A size from a form's field: a whole number written plainly, or null. */
const sizeField = (value: string | null) => (value && /^\d{1,2}$/.test(value) ? Number(value) : null)

/** The Daily review page's plain forms, so it works without JavaScript: a review of one highlight, or the size. */
export const handleDailyReviewForm = (request: Request, now = new Date()) =>
  signedInForm(
    request,
    { log: 'daily review form', next: DAILY_REVIEW_PATH, failed: () => backTo({ error: 'unavailable' }) },
    async ({ session, db, form }) => {
      const intent = field(form, 'intent')
      if (intent === 'review') {
        const action = field(form, 'action')
        if (!isReviewAction(action)) return backTo({ error: 'invalid' })
        const done = await markReviewed(db, session.userId, field(form, 'id') ?? '', action, now)
        return backTo(done === 'done' ? null : { error: 'missing' })
      }
      if (intent === 'size') {
        const size = sizeField(field(form, 'size'))
        const saved = size !== null && (await setDailySize(db, session.userId, size))
        return backTo(saved ? { status: 'size' } : { error: 'invalid' })
      }
      return backTo({ error: 'invalid' })
    },
  )
