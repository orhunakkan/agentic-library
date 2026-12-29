import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { BookOpen, Headphones, Pause, Play } from 'lucide-react'
import { useReducedMotionConfig } from 'motion/react'
import { useMemo, useState } from 'react'
import { AppLink } from '~/client/components/AppLink'
import { BackLink } from '~/client/components/BackLink'
import { BookCover } from '~/client/components/BookCover'
import { BookJournal } from '~/client/features/book-journal/BookJournal'
import { bookTab, durationMessage } from '~/client/features/library/book-page-text'
import { InBookSearchBox, TextHits } from '~/client/features/library/InBookSearch'
import { ReadAloudButton } from '~/client/features/library/ReadAloudButton'
import { StartOrContinue } from '~/client/features/library/StartOrContinue'
import { useInBookSearch } from '~/client/features/library/use-in-book-search'
import { AddToQueue } from '~/client/features/listen-queue/AddToQueue'
import { DownloadButton } from '~/client/features/offline/DownloadButton'
import { usePlayer } from '~/client/features/player/PlayerProvider'
import { BookRating } from '~/client/features/ratings/BookRating'
import { BookStatus } from '~/client/features/reading-status/BookStatus'
import { RemoveFromLibrary } from '~/client/features/removed-books/RemoveFromLibrary'
import { AddToShelf } from '~/client/features/shelves/AddToShelf'
import { cn } from '~/client/lib/cn'
import { pad2 } from '~/client/lib/format'
import { HUE_CLASSES } from '~/client/lib/hue-classes'
import { getBookPage } from '~/server/functions'
import { catalogCoverImage } from '~/shared/content/library'
import { formatCount, inPage } from '~/shared/i18n/intl-format'
import { intlLocale } from '~/shared/i18n/intl-locale'
import { SOURCE_LOCALE } from '~/shared/i18n/locales'
import { matchesQuery } from '~/shared/lib/search'
import { canonicalLinks, SITE_NAME } from '~/shared/lib/site'
import { englishName } from '~/shared/lookup/languages'

export const Route = createFileRoute('/library/$series/$book')({
  validateSearch: bookTab,
  loader: ({ params }) => getBookPage({ data: { series: params.series, book: params.book } }),
  head: ({ loaderData, match }) => {
    if (!loaderData) return {}
    const { meta } = loaderData
    return {
      meta: [
        { title: `${meta.title} | ${SITE_NAME}` },
        { name: 'description', content: meta.shortDescription },
        { property: 'og:title', content: meta.title },
        { property: 'og:description', content: meta.shortDescription },
        { property: 'og:type', content: 'book' },
        { property: 'og:image', content: `/og/book/${meta.slug}.png` },
      ],
      links: canonicalLinks(match.context.appOrigin, `/library/${meta.seriesSlug}/${meta.slug}`),
    }
  },
  component: BookPage,
})

function BookPage() {
  const page = Route.useLoaderData()
  const { tab } = Route.useSearch()
  const navigate = useNavigate({ from: '/library/$series/$book' })
  const player = usePlayer()
  /** At once when the device asks for reduced motion, or on an e-ink display, as the site's MotionConfig says. */
  const reduce = useReducedMotionConfig()
  const { meta, audio } = page
  const showAudio = tab === 'audio' && audio !== null

  const setTab = (next: 'text' | 'audio') =>
    navigate({ search: next === 'audio' ? { tab: 'audio' } : {}, replace: true, resetScroll: false })

  const listen = () => {
    setTab('audio')
    const first = audio?.episodes[0]
    if (audio && first && player.book?.slug !== meta.slug) player.play(audio.book, audio.episodes, first.id)
    requestAnimationFrame(() =>
      document.getElementById('contents')?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' }),
    )
  }

  return (
    <main id="main" className="page-wrap pt-7" style={{ paddingBottom: 'var(--player-h)' }}>
      <BookHero onListen={listen} />
      <BookJournal slug={meta.slug} journal={page.journal} className="mt-12" />

      <div className="grid gap-12 py-12 xl:grid-cols-[minmax(0,1fr)_280px]">
        <div id="contents" className="min-w-0 scroll-mt-[calc(var(--site-nav-h)+24px)]">
          {audio && <FormatTabs showAudio={showAudio} onSelect={setTab} />}
          {showAudio ? <AudioList /> : <Contents />}
        </div>

        {page.siblings.length > 0 && <MoreFromSeries />}
      </div>

      <Colophon />
    </main>
  )
}

function BookHero({ onListen }: { onListen: () => void }) {
  const { t, i18n } = useLingui()
  const page = Route.useLoaderData()
  const { meta, audio } = page
  const colors = HUE_CLASSES[page.hue]
  return (
    <>
      {/** The server names the way back "Library" in English, or the series' title, which is data. */}
      <BackLink href={page.back.href} label={page.back.href === '/library' ? t`Library` : page.back.label} />
      <section
        aria-labelledby="book-title"
        className={cn(
          'mt-5 grid gap-8 rounded-[24px] border p-6 md:grid-cols-[220px_1fr] md:p-10 xl:grid-cols-[220px_1fr_260px] xl:items-end xl:gap-10',
          colors.tint,
        )}
      >
        <BookCover
          title={meta.title}
          author={meta.author}
          cover={meta.cover}
          image={catalogCoverImage(meta)}
          priority
          transitionName={`cover-${meta.slug}`}
          className="w-[150px] shadow-[0_12px_28px_-14px_rgb(0_0_0/0.6)] md:w-[220px]"
        />
        <div className="min-w-0 self-end">
          <p className={cn('eyebrow', colors.ink)}>{page.seriesTitle}</p>
          <h1
            id="book-title"
            data-testid="book-title"
            className="mt-3 font-display text-[clamp(34px,4vw,52px)] leading-[1.05] font-bold tracking-[-0.03em] text-balance text-ink"
          >
            {meta.title}
          </h1>
          <p className="mt-2 text-[15px] text-muted">{meta.author}</p>
          <p className="mt-4 line-clamp-5 max-w-[56ch] text-[16.5px] leading-relaxed text-body">
            {meta.shortDescription}
          </p>
          <StartOrContinue slug={meta.slug} startHref={page.startHref}>
            {audio && (
              <button
                type="button"
                onClick={onListen}
                data-testid="book-listen"
                className="inline-flex h-12 items-center gap-2 rounded-xl bg-hue-cyan px-6 text-[15px] font-semibold text-on-hue transition hover:-translate-y-0.5 active:scale-[.98]"
              >
                <Play className="size-4" fill="currentColor" aria-hidden />
                <Trans>Listen</Trans>
              </button>
            )}
            <ReadAloudButton slug={meta.slug} />
            <AddToShelf slug={meta.slug} />
            <AddToQueue book={meta.slug} />
            <DownloadButton slug={meta.slug} title={meta.title} />
            <RemoveFromLibrary slug={meta.slug} removed={page.removed} />
          </StartOrContinue>
          <BookRating slug={meta.slug} rating={page.rating} />
          <BookStatus slug={meta.slug} status={page.status} />
        </div>
        <dl className="grid grid-cols-[repeat(auto-fit,minmax(120px,1fr))] gap-3 md:col-span-2 xl:col-span-1 xl:grid-cols-1">
          <Fact factKey="chapters" label={t`Chapters`} value={String(meta.chapterCount)} />
          {audio && <Fact factKey="audiobook" label={t`Audiobook`} value={t(durationMessage(audio.totalMs))} />}
          <Fact factKey="language" label={t`Language`} value={bookLanguage(meta.language, i18n.locale)} />
        </dl>
      </section>
    </>
  )
}

/**
 * A language's name: from Folio's own list in English, as before, and from `Intl` in any other language, accented in
 * the pseudo-locale as its messages are.
 */
function bookLanguage(tag: string, locale: string): string {
  if (locale === SOURCE_LOCALE) return englishName(tag)
  try {
    return inPage(locale, new Intl.DisplayNames([intlLocale(locale)], { type: 'language' }).of(tag) ?? tag)
  } catch {
    return tag
  }
}

function Fact({ factKey, label, value }: { factKey: string; label: string; value: string }) {
  return (
    <div className="rounded-2xl bg-surface/70 p-5" data-testid="book-fact" data-key={factKey}>
      <dt className="text-[13px] text-subtle">{label}</dt>
      <dd className="mt-1 font-display text-[18px] font-semibold text-ink">{value}</dd>
    </div>
  )
}

const FORMATS = [
  { format: 'text', label: msg`Text`, Icon: BookOpen },
  { format: 'audio', label: msg`Audiobook`, Icon: Headphones },
] as const

function FormatTabs({ showAudio, onSelect }: { showAudio: boolean; onSelect: (tab: 'text' | 'audio') => void }) {
  const { t } = useLingui()
  return (
    <div
      role="tablist"
      aria-label={t`Format`}
      data-testid="book-format-tabs"
      className="mb-8 inline-flex rounded-full border border-line bg-surface p-1"
    >
      {FORMATS.map(({ format, label, Icon }) => {
        const selected = (format === 'audio') === showAudio
        return (
          <button
            key={format}
            type="button"
            role="tab"
            data-testid="book-format-tab"
            data-key={format}
            aria-selected={selected}
            onClick={() => onSelect(format)}
            className={cn(
              'inline-flex h-11 items-center gap-2 rounded-full px-5 text-[14px] font-semibold transition',
              selected ? 'bg-accent-fill text-on-accent' : 'text-muted hover:text-ink',
            )}
          >
            <Icon className="size-4" aria-hidden />
            {t(label)}
          </button>
        )
      })}
    </div>
  )
}

function MoreFromSeries() {
  const { siblings } = Route.useLoaderData()
  return (
    <aside aria-labelledby="siblings-title" className="xl:sticky xl:top-[calc(var(--site-nav-h)+24px)] xl:self-start">
      <div className="rounded-[22px] border border-line bg-surface p-5">
        <h2 id="siblings-title" className="eyebrow text-subtle">
          <Trans>More from this series</Trans>
        </h2>
        <ul className="mt-4 grid grid-cols-4 gap-3 xl:grid-cols-2">
          {siblings.map((sibling) => (
            <li key={sibling.slug}>
              <AppLink
                href={sibling.href}
                viewTransition
                title={sibling.title}
                className="group block"
                data-testid="book-sibling"
                data-key={sibling.slug}
              >
                <BookCover
                  title={sibling.title}
                  author={sibling.author}
                  cover={sibling.cover}
                  image={sibling.image}
                  transitionName={`cover-${sibling.slug}`}
                  className="shadow-[0_12px_28px_-14px_rgb(0_0_0/0.6)] transition group-hover:-translate-y-0.5"
                />
                <span className="mt-2 line-clamp-2 block text-[12.5px] leading-snug text-muted group-hover:text-accent">
                  {sibling.title}
                </span>
              </AppLink>
            </li>
          ))}
        </ul>
      </div>
    </aside>
  )
}

function Colophon() {
  const { meta, audio } = Route.useLoaderData()
  return (
    <p className="pb-4 text-[13px] text-subtle">
      <Trans>Text:</Trans>{' '}
      <a
        className="text-accent underline underline-offset-2 hover:text-accent-strong"
        href={meta.source.url}
        data-testid="book-text-source"
        rel="noreferrer"
        target="_blank"
      >
        {meta.source.name}
      </a>{' '}
      · {meta.source.license}
      {audio && (
        <>
          {' '}
          · <Trans>Audio:</Trans>{' '}
          <a
            className="text-accent underline underline-offset-2 hover:text-accent-strong"
            href={audio.sourceUrl}
            data-testid="book-audio-source"
            rel="noreferrer"
            target="_blank"
          >
            {audio.credit}
          </a>
        </>
      )}
    </p>
  )
}

function Contents() {
  const { t } = useLingui()
  const page = Route.useLoaderData()
  const [query, setQuery] = useState('')
  const chapters = useMemo(() => page.toc.filter((c) => matchesQuery(query, [c.title])), [page.toc, query])
  const trimmed = query.trim()
  const hits = useInBookSearch(page.meta.slug, trimmed)

  return (
    <section aria-labelledby="toc-title">
      <div className="flex flex-wrap items-center gap-4">
        <h2 id="toc-title" className="eyebrow text-ink">
          <Trans>Contents</Trans>
        </h2>
        <span className="h-px flex-1 bg-line" aria-hidden />
        <InBookSearchBox query={query} onQuery={setQuery} />
      </div>

      {chapters.length > 0 ? (
        <ol className="mt-4">
          {chapters.map((chapter) => (
            <li key={chapter.href}>
              <AppLink
                href={chapter.href}
                preload={false}
                data-testid="book-chapter"
                data-key={chapter.href}
                className="group -mx-3 flex items-baseline gap-5 rounded-xl border-b border-line-soft px-3 py-3.5 transition hover:bg-panel"
              >
                <span className="w-7 shrink-0 text-[14px] text-subtle tabular">{pad2(chapter.number)}</span>
                <span className="font-sans text-[16px] text-ink transition group-hover:text-accent md:text-[17px]">
                  {chapter.title}
                </span>
              </AppLink>
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-8 text-muted" data-testid="book-no-chapters">
          {t`No chapters match “${trimmed}”.`}
        </p>
      )}

      {hits && <TextHits hits={hits} paged={page.kind === 'paged'} />}
    </section>
  )
}

/** "2 chapters · 1 hr 15 min": the audiobook's chapters, their count written for `locale`, and its whole length. */
function audioSummary(count: number, length: string, locale: string): MessageDescriptor {
  const chapters = formatCount(locale, count)
  return msg`${plural(count, { one: `${chapters} chapter`, other: `${chapters} chapters` })} · ${length}`
}

function AudioList() {
  const { t, i18n } = useLingui()
  const page = Route.useLoaderData()
  const player = usePlayer()
  const audio = page.audio
  if (!audio) return null
  return (
    <section aria-labelledby="audio-title">
      <div className="flex items-center gap-4">
        <h2 id="audio-title" className="eyebrow text-ink">
          <Trans>Audiobook</Trans>
        </h2>
        <span className="h-px flex-1 bg-line" aria-hidden />
        <span className="text-[13px] text-subtle" data-testid="book-audio-summary">
          {t(audioSummary(audio.episodes.length, t(durationMessage(audio.totalMs)), i18n.locale))}
        </span>
      </div>
      <ol className="mt-4 space-y-2">
        {audio.episodes.map((episode) => {
          const { title, number } = episode
          const length = t(durationMessage(episode.durationMs))
          const isCurrent = player.book?.slug === page.meta.slug && player.current?.id === episode.id
          const playing = isCurrent && player.playing
          const Icon = playing ? Pause : Play
          return (
            <li key={episode.id}>
              <button
                type="button"
                onClick={() => player.play(audio.book, audio.episodes, episode.id)}
                data-testid="book-episode"
                data-key={episode.id}
                aria-pressed={isCurrent}
                aria-label={
                  playing
                    ? t`Pause ${title}, Chapter ${number}, ${length}`
                    : t`Play ${title}, Chapter ${number}, ${length}`
                }
                className={cn(
                  'flex w-full items-center gap-4 rounded-2xl border px-4 py-3 text-left transition',
                  isCurrent ? 'border-accent-line bg-panel' : 'border-line bg-surface hover:border-accent-line',
                )}
              >
                <span
                  className={cn(
                    'grid size-10 shrink-0 place-items-center rounded-full transition',
                    isCurrent ? 'bg-accent-fill text-on-accent' : 'bg-panel text-accent',
                  )}
                >
                  <Icon className={cn('size-4', !playing && 'translate-x-[1px]')} fill="currentColor" aria-hidden />
                </span>
                {/** Named by its label: a screen reader would hear a space before each comma between these blocks. */}
                <span className="min-w-0 flex-1">
                  <span
                    className={cn('block truncate text-[16px] font-semibold', isCurrent ? 'text-accent' : 'text-ink')}
                  >
                    {episode.title}
                  </span>
                  <span className="block text-[13px] text-subtle">
                    <Trans>Chapter {number}</Trans>
                  </span>
                </span>
                <span className="text-[13px] text-subtle tabular">{length}</span>
              </button>
            </li>
          )
        })}
      </ol>
    </section>
  )
}
