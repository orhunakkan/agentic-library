import { Trans, useLingui } from '@lingui/react/macro'
import { Headphones, Play, X } from 'lucide-react'
import { type ReactNode, useId } from 'react'
import { AppLink } from '~/client/components/AppLink'
import { usePlayer } from '~/client/features/player/PlayerProvider'
import { SavedLaterNote, TAB_MESSAGE, TabNotice } from '~/client/features/reader/TabNotice'
import { pageLabelText } from '~/client/lib/page-label'
import { type TabEntry, tabOrder } from '~/shared/bookmarks/audio'
import type { BookmarkPlace } from '~/shared/bookmarks/bookmarks'
import { fromStored } from '~/shared/content/position'
import type { ReaderView } from '~/shared/content/reader-view'
import type { AudioBookmarkItem, AudioBookmarksApi } from './use-audio-bookmarks'
import type { BookmarkItem, BookmarksApi } from './use-bookmarks'

export function bookmarkCount(api: BookmarksApi, audio: AudioBookmarksApi | null): number {
  return api.items.length + (audio?.items.filter((b) => b.kind === 'voice').length ?? 0)
}

export function BookmarksTab({
  api,
  audio,
  canPlay,
  view,
  onNavigate,
  offline = false,
  savedLater = false,
}: {
  api: BookmarksApi
  audio: AudioBookmarksApi | null
  canPlay: boolean
  view: ReaderView
  onNavigate?: () => void
  /** Offline with nothing kept on this device: the tab says the list comes back with the connection. */
  offline?: boolean
  /** Offline with the list kept on this device: changes wait to be sent, and the tab says so. */
  savedLater?: boolean
}) {
  const { t } = useLingui()
  const id = useId()
  if (offline || api.state !== 'ready')
    return (
      <TabNotice
        name="bookmarks"
        state={api.state}
        offline={offline}
        signInText={t`Sign in to bookmark pages in this book.`}
        next={view.canonicalPath}
        onRetry={api.retry}
      />
    )

  const all = tabOrder(api.items, audio?.items ?? [])
  const found = all.filter((e) => e.bookmark.place)
  const missing = all.filter((e) => !e.bookmark.place)
  const note = savedLater && <SavedLaterNote name="bookmarks" />
  if (all.length === 0) {
    return (
      <>
        {note && <div className="px-2 pt-2">{note}</div>}
        <p data-testid="bookmarks-empty" className={TAB_MESSAGE}>
          <Trans>
            No bookmarks yet. Press the ribbon at the top of a page to bookmark it, or Bookmark in the player to mark a
            moment while listening.
          </Trans>
        </p>
      </>
    )
  }
  return (
    <div className="space-y-6 px-2 pt-2 pb-4">
      {note}
      {found.length > 0 && (
        <ul className="space-y-2">
          {found.map((entry) => (
            <BookmarkRow
              key={entryKey(entry)}
              tabEntry={entry}
              api={api}
              audio={audio}
              canPlay={canPlay}
              book={view.book.slug}
              current={view.canonicalPath}
              onNavigate={onNavigate}
            />
          ))}
        </ul>
      )}
      {missing.length > 0 && (
        <section aria-labelledby={`${id}-missing`}>
          <h3 id={`${id}-missing`} className="mb-2 px-1 text-[13px] font-semibold text-r-ink">
            <Trans>Pages no longer found</Trans>
          </h3>
          <ul className="space-y-2">
            {missing.map((entry) => (
              <BookmarkRow
                key={entryKey(entry)}
                tabEntry={entry}
                api={api}
                audio={audio}
                canPlay={canPlay}
                book={view.book.slug}
                current={view.canonicalPath}
              />
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

const entryKey = (tabEntry: TabEntry) =>
  tabEntry.kind === 'page' ? (tabEntry.bookmark as BookmarkItem).key : (tabEntry.bookmark as AudioBookmarkItem).key

function BookmarkRow({
  tabEntry,
  api,
  audio,
  canPlay,
  book,
  current,
  onNavigate,
}: {
  tabEntry: TabEntry
  api: BookmarksApi
  audio: AudioBookmarksApi | null
  canPlay: boolean
  book: string
  current: string
  onNavigate?: () => void
}) {
  if (tabEntry.kind === 'page') {
    const item = tabEntry.bookmark as BookmarkItem
    return <Entry item={item} api={api} current={current} onNavigate={onNavigate} />
  }
  const item = tabEntry.bookmark as AudioBookmarkItem & { kind: 'voice' }
  return (
    <VoiceEntry item={item} audio={audio} canPlay={canPlay} book={book} current={current} onNavigate={onNavigate} />
  )
}

function PageLink({
  itemKey,
  place,
  opening,
  current,
  tag,
  onNavigate,
}: {
  itemKey: string
  place: BookmarkPlace | null
  opening: string
  current: string
  tag?: ReactNode
  onNavigate?: () => void
}) {
  const words = opening && (
    <span className="mt-1 line-clamp-2 font-serif text-[14px] leading-[1.5] text-r-ink [overflow-wrap:anywhere]">
      {opening}…
    </span>
  )
  if (!place) {
    return (
      <div className="min-w-0 flex-1 px-1.5 py-1">
        {words}
        <p className="mt-1.5 text-[12.5px] text-r-muted">
          <Trans>This page changed or moved, so the bookmark can’t open it.</Trans>
        </p>
      </div>
    )
  }
  const here = place.pageHref === current
  return (
    <AppLink
      href={place.pageHref}
      data-testid="bookmark-link"
      data-key={itemKey}
      preload={false}
      onClick={onNavigate}
      aria-current={here ? 'page' : undefined}
      className="block min-w-0 flex-1 rounded-lg px-1.5 py-1 transition hover:bg-r-line/40 eink:hover:bg-transparent"
    >
      <span className="flex flex-wrap items-center gap-1.5">
        <span className="text-[12.5px] font-semibold text-r-muted">
          {place.chapterIndex + 1}. {place.chapterTitle}
        </span>
        <span className="inline-flex min-h-6 items-center rounded-full bg-r-accent/12 px-2 text-[12px] font-medium text-r-accent eink:bg-r-paper eink:ring-1 eink:ring-r-ink">
          {place.label}
        </span>
        {tag}
        {here && (
          <span className="text-[12px] font-medium text-r-muted">
            <Trans>This page</Trans>
          </span>
        )}
      </span>
      {words}
    </AppLink>
  )
}

const ICON_BUTTON =
  'grid size-11 shrink-0 place-items-center rounded-full text-r-muted transition hover:bg-r-line/60 eink:hover:bg-transparent hover:text-r-ink'
const VOICE_ICON_BUTTON = `${ICON_BUTTON} disabled:opacity-40`

function RemoveBookmarkButton({
  itemKey,
  label,
  onRemove,
  className,
}: {
  itemKey: string
  label: string | null | undefined
  onRemove: () => void
  className: string
}) {
  const { t } = useLingui()
  return (
    <button
      type="button"
      data-testid="bookmark-remove"
      data-key={itemKey}
      onClick={onRemove}
      aria-label={label ? t`Remove bookmark, ${label}` : t`Remove bookmark`}
      title={t`Remove bookmark`}
      className={className}
    >
      <X className="size-4" aria-hidden />
    </button>
  )
}

function Entry({
  item,
  api,
  current,
  onNavigate,
}: {
  item: BookmarkItem
  api: BookmarksApi
  current: string
  onNavigate?: () => void
}) {
  const { i18n } = useLingui()
  const place = item.place
  const label = place && pageLabelText(i18n, place.label)
  return (
    <li
      data-testid="bookmark-item"
      data-key={item.key}
      className="flex items-start gap-1 rounded-xl border border-r-line bg-r-paper py-1.5 pr-1 pl-1.5"
    >
      <PageLink itemKey={item.key} place={place} opening={item.opening} current={current} onNavigate={onNavigate} />
      <RemoveBookmarkButton
        itemKey={item.key}
        label={label}
        onRemove={() => api.remove(item.key)}
        className={ICON_BUTTON}
      />
    </li>
  )
}

function VoiceEntry({
  item,
  audio,
  canPlay,
  book,
  current,
  onNavigate,
}: {
  item: AudioBookmarkItem & { kind: 'voice' }
  audio: AudioBookmarksApi | null
  canPlay: boolean
  book: string
  current: string
  onNavigate?: () => void
}) {
  const { t } = useLingui()
  const { readAloud } = usePlayer()
  const place = item.place
  const label = place?.label
  const play = () => {
    if (!place) return
    readAloud.start(book, {
      kind: 'offset',
      chapter: place.chapterIndex,
      position: fromStored(place.chapter, place.page),
      offset: place.start,
    })
  }
  return (
    <li
      data-testid="bookmark-listening-item"
      data-key={item.key}
      className="rounded-xl border border-r-line bg-r-paper py-1.5 pr-1 pl-1.5"
    >
      <div className="flex items-start gap-1">
        <PageLink
          itemKey={item.key}
          place={place}
          opening={item.opening}
          current={current}
          tag={
            <span className="inline-flex items-center gap-1 text-[12px] font-medium text-r-muted">
              <Headphones className="size-3" aria-hidden />
              <Trans>Listening</Trans>
            </span>
          }
          onNavigate={onNavigate}
        />
        {place && canPlay && (
          <button
            type="button"
            data-testid="bookmark-play"
            data-key={item.key}
            onClick={play}
            disabled={item.pending}
            aria-label={t`Play from here, ${label}`}
            title={t`Play from here`}
            className={VOICE_ICON_BUTTON}
          >
            <Play className="size-4" aria-hidden />
          </button>
        )}
        <RemoveBookmarkButton
          itemKey={item.key}
          label={label}
          onRemove={() => audio?.remove(item.key)}
          className={VOICE_ICON_BUTTON}
        />
      </div>
      {item.note && (
        <p
          data-testid="bookmark-listening-note"
          className="px-1.5 pt-0.5 pb-1 text-[13.5px] leading-relaxed whitespace-pre-line text-r-muted [overflow-wrap:anywhere]"
        >
          <span className="sr-only">{t`Note:`} </span>
          {item.note}
        </p>
      )}
    </li>
  )
}
