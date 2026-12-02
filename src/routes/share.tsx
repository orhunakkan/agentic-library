import { createFileRoute, redirect } from '@tanstack/react-router'
import { AppLink } from '~/client/components/AppLink'
import { AccountPage } from '~/client/features/account/ui'
import { SITE_NAME } from '~/shared/lib/site'
import { MAX_SHARED_FIELD, type SharedFields, sharedLink } from '~/shared/share/shared-link'

const field = (value: unknown) => (typeof value === 'string' ? value.slice(0, MAX_SHARED_FIELD) : undefined)

/**
 * Where the phone's share sheet sends a page shared to the installed Folio, as the manifest's `share_target` says. A
 * link goes on to Articles, which saves it through its usual flow, sign-in included. Anything else gets a short page.
 */
export const Route = createFileRoute('/share')({
  validateSearch: (search: Record<string, unknown>): SharedFields => ({
    title: field(search.title),
    text: field(search.text),
    url: field(search.url),
  }),
  beforeLoad: ({ search }) => {
    const link = sharedLink(search)
    if (link) throw redirect({ to: '/account/articles', search: { url: link, shared: true }, replace: true })
  },
  head: () => ({ meta: [{ title: `Share | ${SITE_NAME}` }, { name: 'robots', content: 'noindex' }] }),
  headers: () => ({ 'cache-control': 'private, no-store' }),
  component: SharePage,
})

function SharePage() {
  return (
    <AccountPage
      eyebrow="Share"
      title="Nothing to save"
      titleTestId="share-title"
      lead="Folio can save a link to a web page, or a book file. What was shared had neither."
    >
      <p className="mt-8 text-[15px] text-body">
        <AppLink
          href="/account/articles"
          className="font-semibold underline underline-offset-2"
          data-testid="share-no-link"
        >
          Go to Articles
        </AppLink>
      </p>
    </AccountPage>
  )
}
