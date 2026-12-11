import { Trans, useLingui } from '@lingui/react/macro'
import { Pencil, RotateCcw } from 'lucide-react'
import { AppLink } from '~/client/components/AppLink'
import { Button } from '~/client/features/account/ui'
import { privateBookHref } from '~/shared/content/book-slug'
import type { PrivateAudiobookPage } from '~/shared/content/private-book'

type Map = NonNullable<PrivateAudiobookPage['chapterMap']>

const selectClass =
  'h-11 w-full min-w-0 rounded-xl border border-line bg-page px-3 text-[15px] text-ink outline-none transition focus:border-accent focus:ring-4 focus:ring-accent/15'

/** Under an audio chapter: the ebook chapter it is read in, or that it isn't in the ebook. */
export function ChapterMatch({ chapterMap, index }: { chapterMap: Map; index: number }) {
  const textIndex = chapterMap.map[index] ?? null
  const text = textIndex === null ? undefined : chapterMap.textChapters[textIndex]
  const chapterTitle = text?.title
  return (
    <span className="mt-0.5 block text-[14px] font-normal text-muted" data-testid="chapter-map-match">
      {text ? (
        <Trans>
          In the ebook: <i>{chapterTitle}</i>
        </Trans>
      ) : (
        <Trans>Not in the ebook</Trans>
      )}
    </span>
  )
}

const linkClass =
  'inline-flex h-11 items-center gap-2 rounded-xl border border-line bg-surface px-4 text-[15px] font-semibold text-ink transition hover:border-accent-line hover:bg-panel'

/** Opens the editor: a plain link, so it works without JavaScript, to the page with `?edit=chapters`. */
export function ChapterMatchEditLink({ page }: { page: PrivateAudiobookPage }) {
  return (
    <AppLink
      href={`${privateBookHref(page.id)}?edit=chapters#chapter-map-edit`}
      data-testid="chapter-map-edit-link"
      className={`mt-5 ${linkClass}`}
    >
      <Pencil className="size-4" aria-hidden />
      <Trans>Edit chapter matches</Trans>
    </AppLink>
  )
}

/**
 * The reader's own chapter matches: a select per audio chapter, saved by a plain form, and a separate form to match
 * them automatically again. Both post without JavaScript. Each select lists every ebook chapter, so the page renders
 * the editor only when asked for it (`?edit=chapters`).
 */
export function ChapterMatchEditor({ page, chapterMap }: { page: PrivateAudiobookPage; chapterMap: Map }) {
  const { t } = useLingui()
  const { episodes } = page.player
  return (
    <section
      id="chapter-map-edit"
      aria-labelledby="chapter-map-edit-title"
      className="mt-5 scroll-mt-24 rounded-2xl border border-line bg-surface px-4 pt-4 pb-5"
      data-testid="chapter-map-edit"
    >
      <h3 id="chapter-map-edit-title" className="text-[15px] font-semibold text-ink">
        <Trans>Edit chapter matches</Trans>
      </h3>
      <p className="mt-2 text-[15px] text-muted">
        <Trans>
          Choose the ebook chapter each audio chapter is read in. Listen and Read switch between the two at these
          chapters.
        </Trans>
      </p>
      <form method="post" className="mt-4">
        <input type="hidden" name="intent" value="chapter-map" />
        <ol className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:gap-x-6">
          {episodes.map((episode, i) => {
            const id = `chapter-map-${episode.id}`
            return (
              <li key={episode.id} className="min-w-0">
                <label htmlFor={id} className="block text-[14px] font-medium break-words text-ink">
                  {episode.number}. {episode.title}
                </label>
                <select
                  id={id}
                  name={`c${episode.number}`}
                  defaultValue={String(chapterMap.map[i] ?? '')}
                  className={`mt-1.5 ${selectClass}`}
                >
                  <option value="">{t`Not in the ebook`}</option>
                  {chapterMap.textChapters.map((chapter, textIndex) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: a chapter's index is what the option posts, and chapters don't move.
                    <option key={textIndex} value={textIndex}>
                      {textIndex + 1}. {chapter.title}
                    </option>
                  ))}
                </select>
              </li>
            )
          })}
        </ol>
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <Button data-testid="chapter-map-save">
            <Trans>Save</Trans>
          </Button>
          <AppLink
            href={`${privateBookHref(page.id)}#chapters-title`}
            data-testid="chapter-map-cancel"
            className={linkClass}
          >
            <Trans>Cancel</Trans>
          </AppLink>
        </div>
      </form>
      <form method="post" className="mt-4 border-t border-line pt-4">
        <input type="hidden" name="intent" value="rematch" />
        <p className="text-[14px] text-muted">
          <Trans>Matching again replaces your changes with the automatic matches.</Trans>
        </p>
        <Button variant="secondary" className="mt-3" data-testid="chapter-map-rematch">
          <RotateCcw className="size-4" aria-hidden />
          <Trans>Match again</Trans>
        </Button>
      </form>
    </section>
  )
}
