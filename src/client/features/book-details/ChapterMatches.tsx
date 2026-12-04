import { ChevronDown, RotateCcw } from 'lucide-react'
import { Button } from '~/client/features/account/ui'
import type { PrivateAudiobookPage } from '~/shared/content/private-book'

type Map = NonNullable<PrivateAudiobookPage['chapterMap']>

const selectClass =
  'h-11 w-full min-w-0 rounded-xl border border-line bg-page px-3 text-[15px] text-ink outline-none transition focus:border-accent focus:ring-4 focus:ring-accent/15'

/** Under an audio chapter: the ebook chapter it is read in, or that it isn't in the ebook. */
export function ChapterMatch({ chapterMap, index }: { chapterMap: Map; index: number }) {
  const textIndex = chapterMap.map[index] ?? null
  const text = textIndex === null ? undefined : chapterMap.textChapters[textIndex]
  return (
    <span className="mt-0.5 block text-[14px] font-normal text-muted" data-testid="chapter-map-match">
      {text ? (
        <>
          In the ebook: <i>{text.title}</i>
        </>
      ) : (
        'Not in the ebook'
      )}
    </span>
  )
}

/**
 * The reader's own chapter matches: a select per audio chapter, saved by a plain form, and a separate form to match
 * them automatically again. Both post without JavaScript, inside a native disclosure.
 */
export function ChapterMatchEditor({ page, chapterMap }: { page: PrivateAudiobookPage; chapterMap: Map }) {
  const { episodes } = page.player
  return (
    <details className="group mt-5 rounded-2xl border border-line bg-surface" data-testid="chapter-map-edit">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-2xl px-4 py-3 text-[15px] font-semibold text-ink [&::-webkit-details-marker]:hidden">
        Edit chapter matches
        <ChevronDown
          className="size-4 shrink-0 text-muted group-open:rotate-180 motion-safe:transition-transform"
          aria-hidden
        />
      </summary>
      <div className="border-t border-line px-4 pt-4 pb-5">
        <p className="text-[15px] text-muted">
          Choose the ebook chapter each audio chapter is read in. Listen and Read switch between the two at these
          chapters.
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
                    <option value="">Not in the ebook</option>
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
          <Button className="mt-5" data-testid="chapter-map-save">
            Save
          </Button>
        </form>
        <form method="post" className="mt-4 border-t border-line pt-4">
          <input type="hidden" name="intent" value="rematch" />
          <p className="text-[14px] text-muted">Matching again replaces your changes with the automatic matches.</p>
          <Button variant="secondary" className="mt-3" data-testid="chapter-map-rematch">
            <RotateCcw className="size-4" aria-hidden />
            Match again
          </Button>
        </form>
      </div>
    </details>
  )
}
