import { createFileRoute, redirect } from '@tanstack/react-router'
import { NotesPage } from '~/client/features/notes/NotesPage'
import { getNotesList } from '~/server/account-functions'
import { handleNoteCreate } from '~/server/notes/actions'
import { SITE_NAME } from '~/shared/lib/site'

export const Route = createFileRoute('/account/notes/')({
  beforeLoad: ({ context }) => {
    if (!context.viewer) throw redirect({ to: '/login', search: { next: '/account/notes' } })
  },
  loader: () => getNotesList(),
  head: () => ({ meta: [{ title: `Notes | ${SITE_NAME}` }, { name: 'robots', content: 'noindex' }] }),
  headers: () => ({ 'cache-control': 'private, no-store' }),
  server: { handlers: { POST: ({ request }) => handleNoteCreate(request) } },
  component: NotesScreen,
})

function NotesScreen() {
  const { notes, pageColor } = Route.useLoaderData()
  return <NotesPage notes={notes} pageColor={pageColor} />
}
