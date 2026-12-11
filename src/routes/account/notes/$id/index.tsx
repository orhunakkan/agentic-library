import { msg } from '@lingui/core/macro'
import { createFileRoute, redirect } from '@tanstack/react-router'
import { openNoteAfresh, showNoteAddress } from '~/client/features/notes/address'
import { NoteEditor } from '~/client/features/notes/NoteEditor'
import { getNoteEditor } from '~/server/account-functions'
import { handleNoteChange } from '~/server/notes/actions'
import { pageI18n } from '~/shared/i18n/catalogs'
import { SITE_NAME } from '~/shared/lib/site'

export const Route = createFileRoute('/account/notes/$id/')({
  beforeLoad: ({ context, params }) => {
    if (!context.viewer) throw redirect({ to: '/login', search: { next: `/account/notes/${params.id}` } })
  },
  loader: ({ params }) => getNoteEditor({ data: { id: params.id } }),
  /**
   * The editor saves on the revision it opened, so it must never open on a copy loaded before: nothing is kept once the
   * note is left, and a preload is never reused, so every visit waits for the stored note.
   */
  gcTime: 0,
  preloadStaleTime: 0,
  preloadGcTime: 0,
  head: ({ loaderData, match }) => ({
    meta: [
      { title: `${loaderData?.note.title ?? pageI18n(match.context)._(msg`Note`)} | ${SITE_NAME}` },
      { name: 'robots', content: 'noindex' },
    ],
  }),
  headers: () => ({ 'cache-control': 'private, no-store' }),
  server: { handlers: { POST: ({ request, params }) => handleNoteChange(request, params.id) } },
  component: NoteScreen,
})

function NoteScreen() {
  const { note, pageColor, aiProvider } = Route.useLoaderData()
  return (
    <NoteEditor
      key={`${note.id}:${note.revision}`}
      note={note}
      pageColor={pageColor}
      aiProvider={aiProvider}
      onCreated={showNoteAddress}
      onReload={openNoteAfresh}
    />
  )
}
