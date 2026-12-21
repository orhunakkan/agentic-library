import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { CloudOff, Download, Pause, Play } from 'lucide-react'
import { useEffect, useState } from 'react'
import { BackLink } from '~/client/components/BackLink'
import { Notice } from '~/client/features/account/ui'
import { BookJournal } from '~/client/features/book-journal/BookJournal'
import { AudioDownloadButton } from '~/client/features/offline/AudioDownloadButton'
import { SuggestShelves } from '~/client/features/organise/OrganiseLinks'
import { usePlayer } from '~/client/features/player/PlayerProvider'
import { continueEpisode } from '~/client/features/player/position-store'
import { BookRating } from '~/client/features/ratings/BookRating'
import { BookStatus } from '~/client/features/reading-status/BookStatus'
import { AddToShelf } from '~/client/features/shelves/AddToShelf'
import { onSynced } from '~/client/features/sync/engine'
import { cn } from '~/client/lib/cn'
import { browserStorage } from '~/client/lib/storage-keys'
import { useMounted } from '~/client/lib/use-mounted'
import { type ListeningAt, placeClock } from '~/shared/audiobooks/listening-place'
import type { JournalSummaryState } from '~/shared/book-journal/contract'
import type { DetailsOffer } from '~/shared/content/details-offer'
import {
  type AudiobookPlayer,
  MY_BOOKS_HREF,
  type PrivateAudiobookPage as Page,
  privateBookHref,
} from '~/shared/content/private-book'
import { intlLocale } from '~/shared/i18n/intl-locale'
import type { RatingState } from '~/shared/ratings/ratings'
import type { BookStatusState } from '~/shared/reading-status/status'
import { AudiobookTranscript } from './AudiobookTranscript'
import { fileSizeMessage, lengthMessage } from './book-facts'
import { ChapterMatch, ChapterMatchEditLink, ChapterMatchEditor } from './ChapterMatches'
import { chooserButton } from './CoverChooser'
import { OfferCard } from './OfferCard'
import { PairedEbook } from './PairedEbook'
import {
  About,
  BookHeader,
  CoverAndDetails,
  CoverPrompt,
  DeleteBook,
  SectionTitle,
  useCoverActions,
} from './PrivateBookPage'
import type { PageNotice } from './page-notices'

/** The chapter of a private audiobook the listener was last in, from this device or a synced one, or null. */
export function useContinueEpisode(audio: AudiobookPlayer): string | null {
  const player = usePlayer()
  const [episode, setEpisode] = useState<string | null>(null)
  const { slug } = audio.book
  const ids = audio.episodes.map((e) => e.id).join(' ')
  const playing = player.book?.slug === slug ? player.current?.id : undefined
  // biome-ignore lint/correctness/useExhaustiveDependencies: `playing` isn't read inside; a new chapter playing is the cue to read the stored positions again.
  useEffect(() => {
    const read = () => setEpisode(continueEpisode(browserStorage(), slug, ids.split(' ')))
    read()
    return onSynced((kinds) => {
      if (kinds.includes('listening')) read()
    })
  }, [slug, ids, playing])
  return episode
}

/**
 * Plays a private audiobook from the chapter the listener was last in, or its first, unless that chapter is playing
 * already; or from `startAt`, when the page was opened by a link to a place in it. For its own page's Listen, and its
 * paired ebook's.
 */
export function useListen(
  audio: AudiobookPlayer,
  startAt: ListeningAt | null = null,
): { resume: string | null; listen: () => void } {
  const player = usePlayer()
  const resume = useContinueEpisode(audio)
  const { book, episodes } = audio
  const listen = () => {
    if (startAt) return player.playAt(book, episodes, String(startAt.episode), startAt.ms)
    const id = resume ?? episodes[0]?.id
    if (id && !(player.book?.slug === book.slug && player.current?.id === id && player.playing))
      player.play(book, episodes, id)
  }
  return { resume, listen }
}

function Header({
  page,
  rating,
  status,
  offline,
  startAt,
}: {
  page: Page
  rating: RatingState
  status: BookStatusState
  offline: boolean
  startAt: ListeningAt | null
}) {
  const { t } = useLingui()
  const { resume, listen } = useListen(page.player, startAt)
  const chapter = startAt?.episode
  const time = placeClock(startAt?.ms ?? 0)
  const usual = resume ? t`Continue listening` : t`Listen`
  return (
    <BookHeader
      page={page}
      eyebrow={t`My shelf · Audiobook`}
      titleTestId="private-audiobook-title"
      narrator={page.narrator}
      editable={!offline}
    >
      {offline && (
        <span
          className="mt-4 inline-flex h-8 items-center gap-1.5 rounded-full border border-line bg-inset px-3 text-[13px] font-medium text-muted"
          data-testid="private-audiobook-offline"
        >
          <CloudOff className="size-4" aria-hidden />
          <Trans>Offline</Trans>
        </span>
      )}
      <div className="mt-7 flex flex-wrap gap-3">
        <button
          type="button"
          onClick={listen}
          data-testid="private-audiobook-listen"
          className="inline-flex h-12 items-center gap-2 rounded-xl bg-accent-fill px-6 text-[15px] font-bold text-on-accent transition hover:-translate-y-0.5 active:scale-[.98]"
        >
          <Play className="size-4" fill="currentColor" aria-hidden />
          {startAt ? t`Listen from ${time} in chapter ${chapter}` : usual}
        </button>
        {!offline && <AddToShelf slug={page.slug} />}
        {!offline && <SuggestShelves id={page.id} />}
        <AudioDownloadButton page={page} offline={offline} />
      </div>
      {!offline && <BookRating slug={page.slug} rating={rating} />}
      {!offline && <BookStatus slug={page.slug} status={status} />}
    </BookHeader>
  )
}

function Chapters({ page, offline, editing }: { page: Page; offline: boolean; editing: boolean }) {
  const { t } = useLingui()
  const player = usePlayer()
  const { book, episodes } = page.player
  /** An offline copy saved before chapter maps has none. */
  const chapterMap = page.chapterMap ?? null
  return (
    <section aria-labelledby="chapters-title">
      <SectionTitle id="chapters-title">{t`Chapters`}</SectionTitle>
      <ol className="mt-4 space-y-2">
        {episodes.map((episode, i) => {
          const current = player.book?.slug === page.slug && player.current?.id === episode.id
          const playing = current && player.playing
          const Icon = playing ? Pause : Play
          return (
            <li key={episode.id}>
              <button
                type="button"
                onClick={() => player.play(book, episodes, episode.id)}
                aria-pressed={current}
                data-testid="private-audiobook-chapter"
                data-key={episode.id}
                className={cn(
                  'flex w-full items-center gap-4 rounded-2xl border px-4 py-3 text-left transition',
                  current ? 'border-accent-line bg-panel' : 'border-line bg-surface hover:border-accent-line',
                )}
              >
                <span
                  className={cn(
                    'grid size-10 shrink-0 place-items-center rounded-full transition',
                    current ? 'bg-accent-fill text-on-accent' : 'bg-panel text-accent',
                  )}
                >
                  <Icon className={cn('size-4', !playing && 'translate-x-[1px]')} fill="currentColor" aria-hidden />
                </span>
                <span
                  className={cn(
                    'min-w-0 flex-1 text-[16px] font-semibold break-words',
                    current ? 'text-accent' : 'text-ink',
                  )}
                >
                  <span className="sr-only">{playing ? t`Pause` : t`Play`} </span>
                  {episode.number}. {episode.title}
                  <span className="font-normal text-subtle"> · {t(lengthMessage(episode.durationMs))}</span>
                  {chapterMap && <ChapterMatch chapterMap={chapterMap} index={i} />}
                </span>
                {current && (
                  <span
                    className="shrink-0 text-[13px] font-semibold text-accent"
                    data-testid="private-audiobook-playing"
                  >
                    <Trans>Playing</Trans>
                  </span>
                )}
              </button>
            </li>
          )
        })}
      </ol>
      {chapterMap &&
        !offline &&
        (editing ? <ChapterMatchEditor page={page} chapterMap={chapterMap} /> : <ChapterMatchEditLink page={page} />)}
    </section>
  )
}

/** A file to download: its number, its format and its size, "File 1 · M4B · 30 MB". */
function fileLine(n: number, m4b: boolean, size: string) {
  return m4b ? (
    <Trans>
      File {n} · M4B · {size}
    </Trans>
  ) : (
    <Trans>
      File {n} · MP3 · {size}
    </Trans>
  )
}

/**
 * Each of the audiobook's files as it was uploaded, for the listener to keep: plain links the server answers as
 * attachments, with byte ranges. No `download` attribute, which would save an error page as the file.
 */
function YourFiles({ page }: { page: Page }) {
  const { t, i18n } = useLingui()
  const locale = intlLocale(i18n.locale)
  return (
    <section aria-labelledby="files-title" data-testid="private-audiobook-files">
      <SectionTitle id="files-title">{t`Your files`}</SectionTitle>
      <ul className="mt-4 flex flex-wrap gap-3">
        {page.files.map((file) => (
          <li key={file.n}>
            <a
              href={`${privateBookHref(page.id)}/audio/${file.n}?download=1`}
              data-testid="private-audiobook-file"
              className={chooserButton}
            >
              <Download className="size-4" aria-hidden />
              {fileLine(file.n, file.mediaType === 'audio/mp4', t(fileSizeMessage(file.bytes, locale)))}
            </a>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** The notice that a transcript was started, as `noticesFor` names it. */
const TRANSCRIBING = 'private-audiobook-transcribing'

/**
 * A private audiobook's page. Offline, opened from this device's copy, it keeps what plays from the device, Listen and
 * the chapters, and leaves out what needs the server: rating, reading status, shelves, pairing, the transcript, the
 * cover and details, and deleting.
 */
export function PrivateAudiobookPage({
  page,
  notices,
  rating,
  status,
  journal,
  offer,
  offline = false,
  editChapters = false,
  listenFrom = null,
}: {
  page: Page
  notices: PageNotice[]
  rating: RatingState
  status: BookStatusState
  /** Hidden offline, as the downloaded copy's page leaves it out. */
  journal: JournalSummaryState
  /** A match found by the book's title and author, for the reader to confirm; null offline. */
  offer: DetailsOffer | null
  offline?: boolean
  /** Open the chapter match editor, which the page renders only when asked: it lists every ebook chapter per chapter. */
  editChapters?: boolean
  /** The place Listen starts at, from a link to it; ignored when the book has no such chapter. */
  listenFrom?: ListeningAt | null
}) {
  const { t } = useLingui()
  const hydrated = useMounted()
  const actions = useCoverActions(page)
  const startAt = page.player.episodes.some(({ id }) => id === String(listenFrom?.episode)) ? listenFrom : null
  /** The address still says the transcript was started when the page loads again once it is over. */
  const current = notices.filter((n) => n.testId !== TRANSCRIBING || page.transcript?.state === 'waiting')
  return (
    <main id="main" className="page-wrap pt-7" style={{ paddingBottom: 'var(--player-h)' }}>
      <BackLink href={MY_BOOKS_HREF} label={t`My books`} />
      {current.map((n) => (
        <Notice key={n.testId} kind={n.kind} data-testid={n.testId}>
          {t(n.message)}
        </Notice>
      ))}
      <Header page={page} rating={rating} status={status} offline={offline} startAt={startAt} />
      {offer && <OfferCard offer={offer} />}
      {!offer && hydrated && !offline && !page.image && <CoverPrompt actions={actions} />}
      <div className="grid grid-cols-1 gap-12 py-12">
        <About page={page} />
        <BookJournal slug={page.slug} journal={journal} />
        {!offline && <PairedEbook page={page} />}
        {!offline && <AudiobookTranscript page={page} />}
        <Chapters page={page} offline={offline} editing={editChapters} />
        {!offline && <CoverAndDetails page={page} actions={hydrated ? actions : null} />}
        {!offline && <YourFiles page={page} />}
      </div>
      {!offline && (
        <DeleteBook
          page={page}
          text={msg`Deleted audiobooks are removed at once, file and all, so download them first if you have no copy. Nightly backups keep a copy for up to eight months.`}
        />
      )}
    </main>
  )
}
