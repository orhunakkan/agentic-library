/**
 * This page is agenticlibrary.app's own, as the privacy page is: how long logs and backups last are facts about that
 * site, not about the code. If you run Folio for other people, rewrite it for your own service. Google Play asks for its
 * address, so that someone without the app can still delete their account.
 */
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { createFileRoute, Link } from '@tanstack/react-router'
import { Contact } from '~/client/components/Contact'
import { LegalPage, legalLink, Part } from '~/client/components/LegalPage'
import { getSiteContact } from '~/server/functions'
import { pageI18n } from '~/shared/i18n/catalogs'
import { legalHead } from '~/shared/lib/site'

const DESCRIPTION = msg`How to delete your Folio account, what goes with it, and what stays for a while.`

export const Route = createFileRoute('/delete-account')({
  loader: () => getSiteContact(),
  head: ({ match }) => {
    const i18n = pageI18n(match.context)
    return legalHead(
      i18n._(msg`Delete your Folio account`),
      '/delete-account',
      i18n._(DESCRIPTION),
      match.context.appOrigin,
    )
  },
  component: DeleteAccountPage,
})

function DeleteAccountPage() {
  const contact = Route.useLoaderData()
  const { t } = useLingui()
  return (
    <LegalPage title={t`Delete your Folio account`} titleTestId="delete-account-title" lead={t(DESCRIPTION)}>
      <Part id="how" title={t`How to delete it`}>
        <ol className="list-decimal space-y-2 pl-6">
          <li>
            <Trans>Sign in to Folio, on this site or in the Android app.</Trans>
          </li>
          <li>
            <Trans>
              Open{' '}
              <Link to="/account" hash="delete" className={legalLink} data-testid="delete-account-link">
                Delete account on your account page
              </Link>
              .
            </Trans>
          </li>
          <li>
            <Trans>Confirm that it’s you, and press Delete my account.</Trans>
          </li>
        </ol>
        <p>
          <Trans>
            It happens at once and can’t be undone. If you want to keep anything, download your data on the same page
            first.
          </Trans>
        </p>
      </Part>

      <Part id="locked-out" title={t`If you can’t sign in`}>
        <p>
          <Trans>
            <Link to="/forgot-password" className={legalLink} data-testid="delete-account-reset-link">
              Reset your password
            </Link>
            , then sign in. If that doesn’t work, write from your account’s email address to{' '}
            <Contact contact={contact} />.
          </Trans>
        </p>
      </Part>

      <Part id="deleted" title={t`What is deleted`}>
        <p>
          <Trans>
            Your account and everything in it: your username and email address, your books, articles and audiobooks,
            your highlights, notes, bookmarks, flashcards, journal and kept conversations, your reading history, your
            settings, and any API keys you saved.
          </Trans>
        </p>
      </Part>

      <Part id="kept" title={t`What stays, and for how long`}>
        <ul className="list-disc space-y-2 pl-6">
          <li>
            <Trans>
              Your entries in the activity log, no longer linked to you, until they’re a year old, and a record of the
              deletion with your username, for a year.
            </Trans>
          </li>
          <li>
            <Trans>
              If a book of yours was removed after a legal notice, the record of that, with the book’s title and your
              username, until it’s a year old.
            </Trans>
          </li>
          <li>
            <Trans>The server’s logs, for up to 14 days.</Trans>
          </li>
          <li>
            <Trans>
              Encrypted backups, for up to eight months. They’re there to recover the site after a failure, not to bring
              an account back.
            </Trans>
          </li>
        </ul>
        <p>
          <Trans>
            The{' '}
            <Link to="/privacy" className={legalLink} data-testid="delete-account-privacy-link">
              privacy page
            </Link>{' '}
            says what each of these holds.
          </Trans>
        </p>
      </Part>

      <Part id="part" title={t`Deleting only some of your data`}>
        <p>
          <Trans>
            You don’t have to close your account to delete something. You can delete a book, an article, a note, a
            highlight or a conversation where you find it in Folio, and it goes at once.
          </Trans>
        </p>
      </Part>
    </LegalPage>
  )
}
