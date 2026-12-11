import { msg } from '@lingui/core/macro'
import { createFileRoute, redirect } from '@tanstack/react-router'
import { openNoteAfresh, showNoteAddress } from '~/client/features/notes/address'
import { linkOfSearch, parseNewNoteSearch } from '~/client/features/notes/link-search'
import { NoteEditor } from '~/client/features/notes/NoteEditor'
import { getNewNote } from '~/server/account-functions'
import { pageI18n } from '~/shared/i18n/catalogs'
import { SITE_NAME } from '~/shared/lib/site'

export const Route = createFileRoute('/account/notes/new')({
  beforeLoad: ({ context }) => {
    if (!context.viewer) throw redirect({ to: '/login', search: { next: '/account/notes/new' } })
  },
  validateSearch: parseNewNoteSearch,
  /**
   * The root takes every param as it comes and passes it down beside the ones validated here, so a book this page
   * dropped would still be in `search`: the page reads its params through the parser again, wherever it uses them.
   */
  loaderDeps: ({ search }) => ({ book: parseNewNoteSearch(search).book ?? null }),
  loader: ({ deps }) => getNewNote({ data: { book: deps.book } }),
  head: ({ match }) => ({
    meta: [
      { title: `${pageI18n(match.context)._(msg`New note`)} | ${SITE_NAME}` },
      { name: 'robots', content: 'noindex' },
    ],
  }),
  headers: () => ({ 'cache-control': 'private, no-store' }),
  component: NewNoteScreen,
})

/** A new note, attached to the page or highlight its address names when the reader can open that book. */
function NewNoteScreen() {
  const { pageColor, book, aiProvider } = Route.useLoaderData()
  const link = linkOfSearch(parseNewNoteSearch(Route.useSearch()))
  const attach = book && link ? { link, bookTitle: book.title } : null
  return (
    <NoteEditor
      note={null}
      attach={attach}
      pageColor={pageColor}
      aiProvider={aiProvider}
      onCreated={showNoteAddress}
      onReload={openNoteAfresh}
    />
  )
}
