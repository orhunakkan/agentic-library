import { Trans, useLingui } from '@lingui/react/macro'
import { BookOpen, Unlink } from 'lucide-react'
import { AppLink } from '~/client/components/AppLink'
import { Button } from '~/client/features/account/ui'
import { MY_BOOKS_HREF, type PrivateAudiobookPage } from '~/shared/content/private-book'
import { SectionTitle } from './PrivateBookPage'

const link = 'font-semibold text-ink underline decoration-line underline-offset-4 transition hover:decoration-accent'

const selectClass =
  'h-12 min-w-0 flex-[1_1_240px] rounded-xl border border-line bg-page px-4 text-[16px] text-ink outline-none transition focus:border-accent focus:ring-4 focus:ring-accent/15'

function Paired({ ebook }: { ebook: NonNullable<PrivateAudiobookPage['ebook']> }) {
  const { t } = useLingui()
  const { title, author } = ebook
  return (
    <>
      <p className="mt-4 text-[16px] break-words text-body">
        <Trans>
          Paired with <span className="font-semibold text-ink">{title}</span> by {author}
        </Trans>
      </p>
      <div className="mt-4 flex flex-wrap gap-3">
        <AppLink
          href={ebook.href}
          aria-label={t`Read ${title}`}
          data-testid="audiobook-pair-read"
          className="inline-flex h-12 items-center gap-2 rounded-xl border border-line bg-surface px-5 text-[15px] font-semibold text-ink transition hover:border-accent-line hover:bg-panel"
        >
          <BookOpen className="size-[18px]" aria-hidden />
          <Trans>Read</Trans>
        </AppLink>
        <form method="post">
          <input type="hidden" name="intent" value="unpair" />
          <Button variant="secondary" data-testid="audiobook-unpair">
            <Unlink className="size-4" aria-hidden />
            <Trans>Unpair</Trans>
          </Button>
        </form>
      </div>
    </>
  )
}

function Choose({ choices }: { choices: PrivateAudiobookPage['ebookChoices'] }) {
  const { t } = useLingui()
  const suggested = choices.find((c) => c.suggested)
  return (
    <form method="post" className="mt-4">
      <p className="text-[15px] text-muted">
        <Trans>Pair it with the ebook to switch between reading and listening.</Trans>
      </p>
      <input type="hidden" name="intent" value="pair" />
      <label htmlFor="audiobook-pair-ebook" className="mt-4 block text-[14px] font-medium text-ink">
        <Trans>Ebook</Trans>
      </label>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <select
          id="audiobook-pair-ebook"
          name="ebook"
          required
          defaultValue={suggested?.id ?? ''}
          data-testid="audiobook-pair-ebook"
          className={selectClass}
        >
          {!suggested && (
            <option value="" disabled>
              {t`Choose an ebook`}
            </option>
          )}
          {choices.map((choice) => (
            <option key={choice.id} value={choice.id}>
              {choice.title} · {choice.author}
            </option>
          ))}
        </select>
        <Button data-testid="audiobook-pair-submit">
          <Trans>Pair</Trans>
        </Button>
      </div>
    </form>
  )
}

function Pairing({ page }: { page: PrivateAudiobookPage }) {
  if (page.ebook) return <Paired ebook={page.ebook} />
  if (page.ebookChoices.length) return <Choose choices={page.ebookChoices} />
  return (
    <p className="mt-4 text-[15px] text-muted">
      <Trans>
        <AppLink href={MY_BOOKS_HREF} preload={false} data-testid="audiobook-pair-import" className={link}>
          Import this book’s EPUB, PDF or Markdown
        </AppLink>{' '}
        to pair it with this audiobook.
      </Trans>
    </p>
  )
}

/** The audiobook page's pair: the ebook it is paired with, the reader's ebooks to pair it with, or how to add one. */
export function PairedEbook({ page }: { page: PrivateAudiobookPage }) {
  const { t } = useLingui()
  return (
    <section aria-labelledby="pair-title" data-testid="audiobook-pair">
      <SectionTitle id="pair-title">{t`Paired ebook`}</SectionTitle>
      <Pairing page={page} />
    </section>
  )
}
