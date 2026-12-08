import { createFileRoute, redirect } from '@tanstack/react-router'
import { Notice } from '~/client/features/account/ui'
import { DailyReviewPage } from '~/client/features/daily-review/DailyReviewPage'
import { getDailyReview } from '~/server/account-functions'
import { handleDailyReviewForm } from '~/server/daily-review/actions'
import { DAILY_REVIEW_PATH } from '~/shared/daily-review/contract'
import { SITE_NAME } from '~/shared/lib/site'

const ERRORS = ['invalid', 'missing', 'unavailable'] as const

interface ReviewSearch {
  status?: 'size'
  error?: (typeof ERRORS)[number]
}

const ERROR_TEXT: Record<NonNullable<ReviewSearch['error']>, string> = {
  invalid: 'That wasn’t saved. Try again.',
  missing: 'That highlight isn’t in today’s review any more. It may have been deleted.',
  unavailable: 'Something went wrong. Try again in a few minutes.',
}

export const Route = createFileRoute('/account/review/')({
  validateSearch: (search: Record<string, unknown>): ReviewSearch => ({
    status: search.status === 'size' ? 'size' : undefined,
    error: ERRORS.find((e) => e === search.error),
  }),
  beforeLoad: ({ context }) => {
    if (!context.viewer) throw redirect({ to: '/login', search: { next: DAILY_REVIEW_PATH } })
  },
  loader: async () => {
    const data = await getDailyReview()
    if (data.state === 'signed_out') throw redirect({ to: '/login', search: { next: DAILY_REVIEW_PATH } })
    return data
  },
  head: () => ({ meta: [{ title: `Daily review | ${SITE_NAME}` }, { name: 'robots', content: 'noindex' }] }),
  headers: () => ({ 'cache-control': 'private, no-store' }),
  server: { handlers: { POST: ({ request }) => handleDailyReviewForm(request) } },
  component: DailyReviewScreen,
})

function DailyReviewScreen() {
  const state = Route.useLoaderData()
  const { status, error } = Route.useSearch()
  const notices = (
    <>
      {status && (
        <Notice kind="success" data-testid="daily-review-saved">
          Highlights a day saved.
        </Notice>
      )}
      {error && (
        <Notice kind="error" data-testid="daily-review-error">
          {ERROR_TEXT[error]}
        </Notice>
      )}
    </>
  )
  return <DailyReviewPage state={state} notices={notices} />
}
