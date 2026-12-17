import { Trans } from '@lingui/react/macro'
import { FolderTree } from 'lucide-react'
import { AppLink } from '~/client/components/AppLink'

/** Beside a book's shelves: the Organise page for this one book, which says what it sends before it asks. */
export function SuggestShelves({ id }: { id: string }) {
  return (
    <AppLink
      href={`/account/organise?book=${id}`}
      preload={false}
      data-testid="book-suggest-shelves"
      className="inline-flex h-12 items-center gap-2 rounded-xl border border-line bg-surface px-5 text-[15px] font-semibold text-ink transition hover:-translate-y-0.5 hover:bg-panel active:scale-[.98]"
    >
      <FolderTree className="size-[18px]" aria-hidden />
      <Trans>Suggest shelves</Trans>
    </AppLink>
  )
}

/** From the lists of what there is to sort to the page that sorts it. */
export function OrganiseLink() {
  return (
    <AppLink
      href="/account/organise"
      preload={false}
      data-testid="organise-link"
      className="inline-flex items-center gap-1.5 text-[14.5px] font-medium text-accent underline-offset-2 hover:underline"
    >
      <FolderTree className="size-4" aria-hidden />
      <Trans>Organise with your AI model</Trans>
    </AppLink>
  )
}
