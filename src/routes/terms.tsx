/**
 * These terms are agenticlibrary.app's own, written for the service Orhun Akkan runs there. If you run Folio for other
 * people, rewrite them for your own service before you open it: who runs it, its limits and its rules.
 */
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { createFileRoute, Link, useLoaderData } from '@tanstack/react-router'
import { Contact } from '~/client/components/Contact'
import { LegalPage, legalHead, legalLink, Part } from '~/client/components/LegalPage'
import { SourceLink } from '~/client/features/legal/SourceLink'
import { getSiteContact } from '~/server/functions'
import { pageI18n } from '~/shared/i18n/catalogs'
import { TERMS_UPDATED } from '~/shared/lib/site'

/**
 * Translations of this page aren't published as they come: the site's owner reviews a translated version of these terms before it goes
 * live, and the English text is the version that counts wherever a translation differs from it.
 */
const TERMS_LEAD = msg`The terms for using Folio at this site.`

export const Route = createFileRoute('/terms')({
  loader: () => getSiteContact(),
  head: ({ match }) => {
    const i18n = pageI18n(match.context)
    return legalHead(i18n._(msg`Terms`), '/terms', i18n._(TERMS_LEAD), match.context.appOrigin)
  },
  component: TermsPage,
})

function TermsPage() {
  const contact = Route.useLoaderData()
  const { sourceUrl } = useLoaderData({ from: '__root__' })
  const { t } = useLingui()
  return (
    <LegalPage title={t`Terms`} titleTestId="terms-title" lead={t(TERMS_LEAD)} updated={TERMS_UPDATED}>
      <Part id="who" title={t`Who runs Folio`}>
        <p>
          <Trans>
            Folio at agenticlibrary.app is run by Orhun Akkan as a free service. Folio’s code is open source under the
            MIT licence. These terms cover using this site, not the code, whose licence is in its{' '}
            <SourceLink sourceUrl={sourceUrl}>repository</SourceLink>.
          </Trans>
        </p>
      </Part>

      <Part id="free" title={t`Free, with limits`}>
        <p>
          <Trans>
            Folio costs nothing, and there’s no paid plan. Each account has storage limits, which the Storage section of
            your account page shows. They may change, and a lower limit never deletes what you already have.
          </Trans>
        </p>
      </Part>

      <Part id="account" title={t({ message: 'Your account', context: 'legal page' })}>
        <p>
          <Trans>
            You must be 16 or older. An account is for one person, so don’t share it or its password. Keep your email
            address one you can receive mail at.
          </Trans>
        </p>
      </Part>

      <Part id="content" title={t`What you upload`}>
        <p>
          <Trans>
            You keep every right you have in what you upload. You let Folio store it, show it to you, and send passages
            to the AI and voice providers you choose, only to run the features you use. Your uploads stay private to
            your account, and Folio doesn’t look at them, except as the{' '}
            <Link to="/copyright" className={legalLink} data-testid="terms-copyright-link">
              Copyright page
            </Link>{' '}
            describes.
          </Trans>
        </p>
      </Part>

      <Part id="use" title={t`Using Folio`}>
        <ul className="list-disc space-y-2 pl-6">
          <li>
            <Trans>
              Only upload books and audiobooks that are yours to upload, and articles you save for your own reading:
              ones you own or have the right to use.
            </Trans>
          </li>
          <li>
            <Trans>
              Don’t upload anything illegal, and don’t use Folio to harm anyone or to get around its limits.
            </Trans>
          </li>
          <li>
            <Trans>Don’t use Folio as general file storage.</Trans>
          </li>
          <li>
            <Trans>Don’t make accounts in bulk or by script.</Trans>
          </li>
          <li>
            <Trans>Don’t try to break or overload the service.</Trans>
          </li>
          <li>
            <Trans>Folio may close an account that abuses the service.</Trans>
          </li>
        </ul>
      </Part>

      <Part id="copyright" title={t({ message: 'Copyright', context: 'legal page' })}>
        <p>
          <Trans>
            Only upload what you have the right to. Folio removes books and articles named in a valid notice, and closes
            accounts that get repeated notices. The{' '}
            <Link to="/copyright" className={legalLink} data-testid="terms-copyright-link">
              Copyright page
            </Link>{' '}
            says how to send a notice and what happens next.
          </Trans>
        </p>
      </Part>

      <Part id="providers" title={t`Your own API keys`}>
        <p>
          <Trans>
            Ask the book, Translate and the online voices of ElevenLabs and OpenAI run on your own API keys, under your
            own agreements with those providers. Anything you send to an endpoint of your own goes under that service’s
            terms.
          </Trans>
        </p>
      </Part>

      <Part id="ending" title={t`Ending`}>
        <p>
          <Trans>
            You can delete your account at any time, from your account page. Folio may close an account that breaks
            these terms. Where it can, Folio says why first and gives you time to download your data, but not for
            illegal content.
          </Trans>
        </p>
        <p>
          <Trans>
            If Folio ever closes, the site says so, and readers with an address are emailed, at least 30 days before, so
            you can download everything.
          </Trans>
        </p>
      </Part>

      <Part id="warranty" title={t`No warranty`}>
        <p>
          <Trans>
            Folio is provided as it is. It’s run with care, but it may sometimes be unavailable, and features may
            change. Keep your own copies of anything you can’t lose: you can download everything your account holds from
            your account page at any time.
          </Trans>
        </p>
      </Part>

      <Part id="liability" title={t`Liability`}>
        <p>
          <Trans>
            As far as the law allows, Folio isn’t liable for lost data or for indirect loss from using it. Nothing here
            limits liability that the law doesn’t let anyone limit.
          </Trans>
        </p>
      </Part>

      <Part id="changes" title={t`Changes to these terms`}>
        <p>
          <Trans>
            When these terms change, this page says so, with a new date at the top. A change that takes away something
            you rely on is announced on the site at least 14 days before it applies.
          </Trans>
        </p>
      </Part>

      <Part id="contact" title={t({ message: 'Questions', context: 'legal page' })}>
        <p>
          <Trans>
            Questions about these terms: <Contact contact={contact} />.
          </Trans>
        </p>
      </Part>
    </LegalPage>
  )
}
