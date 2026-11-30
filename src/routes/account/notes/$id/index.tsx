import { createFileRoute, redirect } from '@tanstack/react-router'
import { openNoteAfresh, showNoteAddress } from '~/client/features/notes/address'
import { NoteEditor } from '~/client/features/notes/NoteEditor'
import { getNoteEditor } from '~/server/account-functions'
import { handleNoteChange } from '~/server/notes/actions'
import { SITE_NAME } from '~/shared/lib/site'

export const Route = createFileRoute('/account/notes/$id/')({
  beforeLoad: ({ context, params }) => {
    if (!context.viewer) throw redirect({ to: '/login', search: { next: `/account/notes/${params.id}` } })
  },
  loader: ({ params }) => getNoteEditor({ data: { id: params.id } }),
  head: ({ loaderData }) => ({
    meta: [{ title: `${loaderData?.note.title ?? 'Note'} | ${SITE_NAME}` }, { name: 'robots', content: 'noindex' }],
  }),
  headers: () => ({ 'cache-control': 'private, no-store' }),
  server: { handlers: { POST: ({ request, params }) => handleNoteChange(request, params.id) } },
  component: NoteScreen,
})

function NoteScreen() {
  const { note, pageColor } = Route.useLoaderData()
  return (
    <NoteEditor
      key={`${note.id}:${note.revision}`}
      note={note}
      pageColor={pageColor}
      onCreated={showNoteAddress}
      onReload={openNoteAfresh}
    />
  )
}
