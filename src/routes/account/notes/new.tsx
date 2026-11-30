import { createFileRoute, redirect } from '@tanstack/react-router'
import { NoteEditor } from '~/client/features/notes/NoteEditor'
import { SITE_NAME } from '~/shared/lib/site'

export const Route = createFileRoute('/account/notes/new')({
  beforeLoad: ({ context }) => {
    if (!context.viewer) throw redirect({ to: '/login', search: { next: '/account/notes/new' } })
  },
  head: () => ({ meta: [{ title: `New note | ${SITE_NAME}` }, { name: 'robots', content: 'noindex' }] }),
  headers: () => ({ 'cache-control': 'private, no-store' }),
  component: NoteEditor,
})
