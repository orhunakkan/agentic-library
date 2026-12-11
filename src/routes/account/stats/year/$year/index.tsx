import { msg } from '@lingui/core/macro'
import { createFileRoute, notFound, redirect } from '@tanstack/react-router'
import { YearReviewPage } from '~/client/features/reading-stats/YearReviewPage'
import { yearTitleText } from '~/client/features/reading-stats/year-text'
import { getYearReview } from '~/server/account-functions'
import { pageI18n } from '~/shared/i18n/catalogs'
import { SITE_NAME } from '~/shared/lib/site'
import { yearReviewHref } from '~/shared/reading-stats/year-copy'
import { yearParam } from '~/shared/reading-stats/year-review'

/** Where sign-in comes back to: this year's page, or the Stats page for a path that names no year. */
const nextFor = (param: string) => {
  const year = yearParam(param)
  return year === null ? '/account/stats' : yearReviewHref(year)
}

export const Route = createFileRoute('/account/stats/year/$year/')({
  beforeLoad: ({ context, params }) => {
    if (!context.viewer) throw redirect({ to: '/login', search: { next: nextFor(params.year) } })
  },
  loader: async ({ params }) => {
    const year = yearParam(params.year)
    if (year === null) throw notFound()
    const data = await getYearReview({ data: { year } })
    if (data.state === 'signed_out') throw redirect({ to: '/login', search: { next: yearReviewHref(year) } })
    if (data.state === 'not_found') throw notFound()
    return data
  },
  head: ({ loaderData, match }) => {
    const i18n = pageI18n(match.context)
    const title =
      loaderData?.state === 'ready'
        ? yearTitleText(i18n, loaderData.review.year, loaderData.review.complete)
        : i18n._(msg`Year in review`)
    return { meta: [{ title: `${title} | ${SITE_NAME}` }, { name: 'robots', content: 'noindex' }] }
  },
  headers: () => ({ 'cache-control': 'private, no-store' }),
  component: YearReviewScreen,
})

function YearReviewScreen() {
  return <YearReviewPage data={Route.useLoaderData()} />
}
