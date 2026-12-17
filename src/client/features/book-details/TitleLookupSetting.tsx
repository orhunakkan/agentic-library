import { Trans, useLingui } from '@lingui/react/macro'
import { Button, mutedText, Section } from '~/client/features/account/ui'

/**
 * Whether new books are looked up by title and author, on My books: a plain form post, so it works without JavaScript.
 * It names every site a title would go to; `googleBooks` is whether the server has a key for Google Books.
 */
export function TitleLookupSetting({ on, googleBooks }: { on: boolean; googleBooks: boolean }) {
  const { t } = useLingui()
  return (
    <Section id="title-lookup" title={t`Look up new books by title and author`}>
      <div
        className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between"
        data-testid="title-lookup-setting"
      >
        <p className={mutedText}>
          {googleBooks ? (
            <Trans>
              With this on, Folio’s server sends the title and author of each new book or audiobook with no ISBN, or
              whose ISBN isn’t found, to Open Library and Google Books, and the start of an audiobook’s title to
              LibriVox.
            </Trans>
          ) : (
            <Trans>
              With this on, Folio’s server sends the title and author of each new book or audiobook with no ISBN, or
              whose ISBN isn’t found, to Open Library, and the start of an audiobook’s title to LibriVox.
            </Trans>
          )}{' '}
          <Trans>
            A match with a cover or a description waits for you to check, and nothing about the book changes until you
            say yes. Books with an ISBN are looked up by it either way.
          </Trans>
        </p>
        <form method="post" action="/account/books" className="shrink-0">
          <input type="hidden" name="intent" value={on ? 'title-lookup-off' : 'title-lookup-on'} />
          <Button variant="secondary" data-testid={on ? 'title-lookup-off' : 'title-lookup-on'}>
            {on ? t`Turn off title lookup` : t`Turn on title lookup`}
          </Button>
        </form>
      </div>
    </Section>
  )
}
