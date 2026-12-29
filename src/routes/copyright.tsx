/**
 * This page is agenticlibrary.app's own, written for the service Orhun Akkan runs there. If you run Folio for other
 * people, rewrite it for your own service: how you take notices, and what you do with them.
 */
import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { createFileRoute, Link, useLoaderData } from '@tanstack/react-router'
import { Contact } from '~/client/components/Contact'
import { LegalPage, legalHead, legalLink, Part } from '~/client/components/LegalPage'
import { SourceLink } from '~/client/features/legal/SourceLink'
import { getSiteContact } from '~/server/functions'
import { pageI18n } from '~/shared/i18n/catalogs'
import { COPYRIGHT_UPDATED } from '~/shared/lib/site'

/**
 * Translations of this page aren't published as they come: the site's owner reviews a translated copyright page before it goes
 * live, and the English text is the version that counts wherever a translation differs from it.
 */
const COPYRIGHT_LEAD = msg`How to report a book or article on Folio that you think infringes your copyright, and what happens next.`

export const Route = createFileRoute('/copyright')({
  loader: () => getSiteContact(),
  head: ({ match }) => {
    const i18n = pageI18n(match.context)
    return legalHead(i18n._(msg`Copyright`), '/copyright', i18n._(COPYRIGHT_LEAD), match.context.appOrigin)
  },
  component: CopyrightPage,
})

/** What a complete notice holds: enough for a US DMCA notice and an EU Digital Services Act notice alike. */
const NOTICE_ELEMENTS: { key: string; text: MessageDescriptor }[] = [
  { key: 'who', text: msg`your name, and how to reach you;` },
  { key: 'work', text: msg`the work you own;` },
  {
    key: 'copy',
    text: msg`what on Folio you believe copies it, such as the title and author as uploaded, the username or the article’s address: whatever you know;`,
  },
  {
    key: 'good-faith',
    text: msg`a statement that you believe in good faith that the use isn’t allowed by you, your agent or the law;`,
  },
  {
    key: 'accurate',
    text: msg`a statement that the notice is accurate, and that you own the right or may act for its owner;`,
  },
  { key: 'signature', text: msg`your signature, which can be your typed name.` },
]

function CopyrightPage() {
  const contact = Route.useLoaderData()
  const { sourceUrl } = useLoaderData({ from: '__root__' })
  const { t } = useLingui()
  return (
    <LegalPage title={t`Copyright`} titleTestId="copyright-title" lead={t(COPYRIGHT_LEAD)} updated={COPYRIGHT_UPDATED}>
      <Part id="what" title={t`What’s on Folio`}>
        <p>
          <Trans>
            Readers upload books, audiobooks and articles to their own private library. Nobody else can see them, and
            Folio doesn’t review uploads.
          </Trans>
        </p>
      </Part>

      <Part id="notice" title={t`Sending a notice`}>
        <p>
          <Trans>
            Write to <Contact contact={contact} /> with:
          </Trans>
        </p>
        <ul className="list-disc space-y-2 pl-6">
          {NOTICE_ELEMENTS.map((element) => (
            <li key={element.key} data-testid="copyright-notice-element" data-key={element.key}>
              {t(element.text)}
            </li>
          ))}
        </ul>
      </Part>

      <Part id="next" title={t`What Folio does`}>
        <p>
          <Trans>
            Folio replies to say it got the notice. If the notice is complete, Folio removes what it names, and tells
            the reader who uploaded it what was removed, why, and who sent the notice. Removal deletes the copy on
            Folio, and the reader still has their own file.
          </Trans>
        </p>
        <p>
          <Trans>An incomplete notice gets a reply saying what’s missing.</Trans>
        </p>
      </Part>

      <Part id="mistake" title={t`If yours was removed by mistake`}>
        <p>
          <Trans>
            Reply to Folio’s message saying why. Folio passes it to the sender. If the sender withdraws, or the matter
            ends in your favour, you may upload the book again.
          </Trans>
        </p>
      </Part>

      <Part id="repeat" title={t`Repeated notices`}>
        <p>
          <Trans>Folio closes an account after its third valid notice.</Trans>
        </p>
      </Part>

      <Part id="false" title={t`False notices`}>
        <p>
          <Trans>Knowingly sending a false notice or reply may make you liable for the harm it causes.</Trans>
        </p>
      </Part>

      <Part id="other" title={t`Other illegal content`}>
        <p>
          <Trans>
            Report anything else you believe is illegal to the same contact, saying what it is and why. Folio handles it
            the same way.
          </Trans>
        </p>
      </Part>

      <Part id="code" title={t`Folio’s own code and voices`}>
        <p>
          <Trans>
            This page is about uploads. Folio’s code and the parts it uses are credited on{' '}
            <Link to="/credits" className={legalLink} data-testid="copyright-credits-link">
              Credits
            </Link>
            , and in the <SourceLink sourceUrl={sourceUrl}>source repository</SourceLink>.
          </Trans>
        </p>
      </Part>
    </LegalPage>
  )
}
