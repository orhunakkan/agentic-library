import { msg } from '@lingui/core/macro'
import { createFileRoute, redirect } from '@tanstack/react-router'
import {
  PRONUNCIATION_NOTICES,
  type PronunciationNotice,
  PronunciationPage,
} from '~/client/features/read-aloud/PronunciationPage'
import { getSpeechReplacements } from '~/server/account-functions'
import { handleReplacementForm } from '~/server/speech/replacement-actions'
import { pageI18n } from '~/shared/i18n/catalogs'
import { SITE_NAME } from '~/shared/lib/site'

export const Route = createFileRoute('/account/pronunciation')({
  validateSearch: (search: Record<string, unknown>): { status?: PronunciationNotice } => ({
    status: PRONUNCIATION_NOTICES.find((notice) => notice === search.status || notice === search.error),
  }),
  beforeLoad: ({ context }) => {
    if (!context.viewer) throw redirect({ to: '/login', search: { next: '/account/pronunciation' } })
  },
  loader: () => getSpeechReplacements(),
  gcTime: 0,
  head: ({ match }) => ({
    meta: [
      { title: `${pageI18n(match.context)._(msg`Pronunciation`)} | ${SITE_NAME}` },
      { name: 'robots', content: 'noindex' },
    ],
  }),
  headers: () => ({ 'cache-control': 'private, no-store' }),
  server: { handlers: { POST: ({ request }) => handleReplacementForm(request) } },
  component: PronunciationScreen,
})

function PronunciationScreen() {
  return <PronunciationPage replacements={Route.useLoaderData()} notice={Route.useSearch().status} />
}
