import { msg } from '@lingui/core/macro'
import { createFileRoute, redirect } from '@tanstack/react-router'
import { NotesPage } from '~/client/features/notes/NotesPage'
import { getNotesList } from '~/server/account-functions'
import { handleNoteCreate } from '~/server/notes/actions'
import { pageI18n } from '~/shared/i18n/catalogs'
import { SITE_NAME } from '~/shared/lib/site'
import { parseNotesSearch } from '~/shared/notes/search'

export const Route = createFileRoute('/account/notes/')({
  beforeLoad: ({ context }) => {
    if (!context.viewer) throw redirect({ to: '/login', search: { next: '/account/notes' } })
  },
  validateSearch: parseNotesSearch,
  /**
   * The root takes every param as it comes and passes it down beside the ones validated here, so the words are read
   * through the parser again before they reach the loader.
   */
  loaderDeps: ({ search }) => ({ q: parseNotesSearch(search).q ?? null }),
  loader: ({ deps }) => getNotesList({ data: { q: deps.q } }),
  head: ({ match }) => ({
    meta: [
      { title: `${pageI18n(match.context)._(msg`Notes`)} | ${SITE_NAME}` },
      { name: 'robots', content: 'noindex' },
    ],
  }),
  headers: () => ({ 'cache-control': 'private, no-store' }),
  server: { handlers: { POST: ({ request }) => handleNoteCreate(request) } },
  component: NotesScreen,
})

function NotesScreen() {
  const { notes, pageColor, q, total } = Route.useLoaderData()
  return <NotesPage notes={notes} pageColor={pageColor} q={q} total={total} />
}
