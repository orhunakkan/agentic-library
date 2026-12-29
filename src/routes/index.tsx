import { msg } from '@lingui/core/macro'
import { createFileRoute, useLoaderData } from '@tanstack/react-router'
import { HERO_LINE } from '~/client/features/home/Hero'
import { HomePage } from '~/client/features/home/HomePage'
import { pageI18n } from '~/shared/i18n/catalogs'
import { canonicalLinks } from '~/shared/lib/site'

export const Route = createFileRoute('/')({
  head: ({ match }) => {
    const i18n = pageI18n(match.context)
    const title = i18n._(msg`Folio: read it, hear it, ask it`)
    const description = i18n._(HERO_LINE)
    return {
      meta: [
        { title },
        { name: 'description', content: description },
        { property: 'og:title', content: title },
        { property: 'og:description', content: description },
        { property: 'og:type', content: 'website' },
        { property: 'og:image', content: '/og/library.png' },
      ],
      links: canonicalLinks(match.context.appOrigin, '/'),
    }
  },
  component: Home,
})

function Home() {
  const { viewer } = Route.useRouteContext()
  const { sourceUrl } = useLoaderData({ from: '__root__' })
  return <HomePage viewer={viewer} sourceUrl={sourceUrl} />
}
