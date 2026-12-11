import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { createFileRoute, redirect } from '@tanstack/react-router'
import { FAILED_MESSAGE } from '~/client/features/account/account-messages'
import { Notice } from '~/client/features/account/ui'
import { DailyReviewPage, MISSING_MESSAGE } from '~/client/features/daily-review/DailyReviewPage'
import { getDailyReview } from '~/server/account-functions'
import { handleDailyReviewForm } from '~/server/daily-review/actions'
import { DAILY_REVIEW_PATH } from '~/shared/daily-review/contract'
import { pageI18n } from '~/shared/i18n/catalogs'
import { SITE_NAME } from '~/shared/lib/site'

const ERRORS = ['invalid', 'missing', 'unavailable'] as const

interface ReviewSearch {
  status?: 'size'
  error?: (typeof ERRORS)[number]
}

const ERROR_MESSAGES: Record<NonNullable<ReviewSearch['error']>, MessageDescriptor> = {
  invalid: msg`That wasn’t saved. Try again.`,
  missing: MISSING_MESSAGE,
  unavailable: FAILED_MESSAGE,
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
  head: ({ match }) => ({
    meta: [
      { title: `${pageI18n(match.context)._(msg`Daily review`)} | ${SITE_NAME}` },
      { name: 'robots', content: 'noindex' },
    ],
  }),
  headers: () => ({ 'cache-control': 'private, no-store' }),
  server: { handlers: { POST: ({ request }) => handleDailyReviewForm(request) } },
  component: DailyReviewScreen,
})

function DailyReviewScreen() {
  const { t } = useLingui()
  const state = Route.useLoaderData()
  const { status, error } = Route.useSearch()
  const notices = (
    <>
      {status && (
        <Notice kind="success" data-testid="daily-review-saved">
          <Trans>Highlights a day saved.</Trans>
        </Notice>
      )}
      {error && (
        <Notice kind="error" data-testid="daily-review-error">
          {t(ERROR_MESSAGES[error])}
        </Notice>
      )}
    </>
  )
  return <DailyReviewPage state={state} notices={notices} />
}
