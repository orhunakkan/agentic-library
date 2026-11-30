import { createFileRoute, redirect } from '@tanstack/react-router'
import { openNoteAfresh, showNoteAddress } from '~/client/features/notes/address'
import { NoteEditor } from '~/client/features/notes/NoteEditor'
import { getNewNote } from '~/server/account-functions'
import { SITE_NAME } from '~/shared/lib/site'

export const Route = createFileRoute('/account/notes/new')({
  beforeLoad: ({ context }) => {
    if (!context.viewer) throw redirect({ to: '/login', search: { next: '/account/notes/new' } })
  },
  loader: () => getNewNote(),
  head: () => ({ meta: [{ title: `New note | ${SITE_NAME}` }, { name: 'robots', content: 'noindex' }] }),
  headers: () => ({ 'cache-control': 'private, no-store' }),
  component: NewNoteScreen,
})

function NewNoteScreen() {
  const { pageColor } = Route.useLoaderData()
  return <NoteEditor note={null} pageColor={pageColor} onCreated={showNoteAddress} onReload={openNoteAfresh} />
}
