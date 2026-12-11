import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { createFileRoute, redirect } from '@tanstack/react-router'
import { AppLink } from '~/client/components/AppLink'
import { AccountPage } from '~/client/features/account/ui'
import { handleSharePost } from '~/server/share'
import { pageI18n } from '~/shared/i18n/catalogs'
import { SITE_NAME } from '~/shared/lib/site'
import { MAX_SHARED_FIELD, type SharedFields, sharedLink } from '~/shared/share/shared-link'
import { isUuid } from '~/shared/uuid'

interface ShareSearch extends SharedFields {
  /** The service worker's mark that the share came from the share sheet, so Articles may save it without a click. */
  share?: string
  /** Set when a share reached the server because no service worker answered it. */
  problem?: 'no-worker'
}

/** A share field as text. The router reads a value that looks like JSON as JSON, so it is written back as it was. */
function field(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  return (typeof value === 'string' ? value : JSON.stringify(value)).slice(0, MAX_SHARED_FIELD)
}

const link = 'font-semibold underline underline-offset-2'

/**
 * Where the phone's share sheet sends what is shared to the installed Folio, as the manifest's `share_target` says.
 * The service worker answers the POST in the browser: it keeps a book file for the importer, and sends a share with no
 * file here as a GET. A link goes on to Articles, which saves it through its usual flow, sign-in included. Anything
 * else gets a short page. A POST that reaches the server is answered without its body being read.
 */
export const Route = createFileRoute('/share')({
  validateSearch: (search: Record<string, unknown>): ShareSearch => ({
    title: field(search.title),
    text: field(search.text),
    url: field(search.url),
    share: typeof search.share === 'string' && isUuid(search.share) ? search.share : undefined,
    problem: search.problem === 'no-worker' ? 'no-worker' : undefined,
  }),
  beforeLoad: ({ search }) => {
    const shared = search.problem ? null : sharedLink(search)
    if (shared)
      throw redirect({ to: '/account/articles', search: { url: shared, shared: search.share }, replace: true })
  },
  head: ({ match }) => ({
    meta: [
      { title: `${pageI18n(match.context)._(msg`Share`)} | ${SITE_NAME}` },
      { name: 'robots', content: 'noindex' },
    ],
  }),
  headers: () => ({ 'cache-control': 'private, no-store' }),
  server: { handlers: { POST: ({ request }) => handleSharePost(request) } },
  component: SharePage,
})

function SharePage() {
  const { problem } = Route.useSearch()
  const { t } = useLingui()
  if (problem === 'no-worker')
    return (
      <AccountPage
        eyebrow={t`Share`}
        title={t`Share again`}
        titleTestId="share-title"
        lead={t`Open Folio once, then share again.`}
      >
        <p className="mt-8 text-[15px] text-body">
          <AppLink href="/library" className={link} data-testid="share-open-folio">
            {t`Open Folio`}
          </AppLink>
        </p>
      </AccountPage>
    )
  return (
    <AccountPage
      eyebrow={t`Share`}
      title={t`Nothing to save`}
      titleTestId="share-title"
      lead={t`Folio can save a link to a web page, or a book file. What was shared had neither.`}
    >
      <p className="mt-8 text-[15px] text-body">
        <AppLink href="/account/articles" className={link} data-testid="share-no-link">
          {t`Go to Articles`}
        </AppLink>
      </p>
    </AccountPage>
  )
}
