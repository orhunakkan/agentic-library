import { Trans, useLingui } from '@lingui/react/macro'
import { Link } from '@tanstack/react-router'
import { useEffect, useId, useRef, useState } from 'react'
import { AppLink } from '~/client/components/AppLink'
import { CardEditor } from '~/client/features/flashcards/CardEditor'
import { SavedLaterNote, TAB_MESSAGE, TabNotice } from '~/client/features/reader/TabNotice'
import { cn } from '~/client/lib/cn'
import { pageLabelText } from '~/client/lib/page-label'
import { fromStored } from '~/shared/content/position'
import { positionOf, type ReaderView } from '~/shared/content/reader-view'
import { cardBackFromHighlight } from '~/shared/flashcards/card-from-highlight'
import { groupByChapter, inReadingOrder } from '~/shared/highlights/group'
import { countTags } from '~/shared/highlights/tags'
import { HIGHLIGHT_OF } from './color-names'
import { SWATCH } from './HighlightPopover'
import { NoteEditor } from './NoteEditor'
import { NewReaderCard, saveReaderCard } from './ReaderCard'
import { TagEditor } from './TagEditor'
import type { HighlightItem, HighlightsApi } from './use-highlights'

/**
 * The highlight whose editor is open: its note's, or, with `card`, the editor for a card made from it, or, with
 * `tags`, its tags'.
 */
export interface Editing {
  key: string
  focus: boolean
  card?: boolean
  tags?: boolean
}

export function HighlightsTab({
  api,
  view,
  editing,
  setEditing,
  onNavigate,
  offline = false,
  savedLater = false,
}: {
  api: HighlightsApi
  view: ReaderView
  editing: Editing | null
  setEditing: (editing: Editing | null) => void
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
        name="highlights"
        state={api.state}
        offline={offline}
        signInText={t`Sign in to highlight passages and keep notes on this book.`}
        next={view.canonicalPath}
        onRetry={api.retry}
      />
    )

  const highlights = inReadingOrder(api.items)
  const here = highlights.filter((h) => h.place?.pageHref === view.canonicalPath)
  const { chapters, missing } = groupByChapter(highlights.filter((h) => !here.includes(h)))
  const tagsUsed = countTags(highlights).map((counted) => counted.tag)
  const renderEntry = (item: HighlightItem) => (
    <Entry
      key={item.key}
      item={item}
      api={api}
      book={view.book.slug}
      tagsUsed={tagsUsed}
      cards={!savedLater}
      editing={editing?.key === item.key ? editing : null}
      setEditing={setEditing}
      onNavigate={onNavigate}
    />
  )

  return (
    <div className="space-y-6 px-2 pt-2 pb-4">
      {savedLater ? (
        <SavedLaterNote name="highlights" />
      ) : (
        <NewReaderCard book={view.book.slug} position={positionOf(view)} />
      )}
      {highlights.length === 0 && (
        <p data-testid="highlights-empty" className={TAB_MESSAGE}>
          <Trans>Select text on the page to highlight it or add a note.</Trans>
        </p>
      )}
      {here.length > 0 && (
        <section aria-labelledby={`${id}-here`}>
          <h3 id={`${id}-here`} className="eyebrow mb-2 px-1 text-r-muted">
            <Trans>On this page</Trans>
          </h3>
          <ul className="space-y-2">{here.map(renderEntry)}</ul>
        </section>
      )}
      {chapters.map((chapter) => (
        <section key={chapter.chapterIndex} aria-labelledby={`${id}-ch-${chapter.chapterIndex}`}>
          <h3 id={`${id}-ch-${chapter.chapterIndex}`} className="mb-2 px-1 text-[13px] font-semibold text-r-ink">
            <span className="mr-1.5 text-r-muted tabular">{chapter.chapterIndex + 1}.</span>
            {chapter.chapterTitle}
          </h3>
          <ul className="space-y-2">{chapter.highlights.map(renderEntry)}</ul>
        </section>
      ))}
      {missing.length > 0 && (
        <section aria-labelledby={`${id}-missing`}>
          <h3 id={`${id}-missing`} className="mb-2 px-1 text-[13px] font-semibold text-r-ink">
            <Trans>Passages no longer found</Trans>
          </h3>
          <ul className="space-y-2">{missing.map(renderEntry)}</ul>
        </section>
      )}
      <div className="flex flex-wrap gap-x-4 gap-y-2 border-t border-r-line px-1 pt-4 text-[13.5px]">
        <a
          href={`/account/highlights/export/${view.book.slug}`}
          download
          data-testid="highlights-export"
          className="font-medium text-r-accent underline-offset-2 hover:underline"
        >
          <Trans>Export as Markdown</Trans>
        </a>
        <Link
          to="/account/highlights"
          data-testid="highlights-all"
          search={{ book: view.book.slug }}
          className="font-medium text-r-accent underline-offset-2 hover:underline"
        >
          <Trans>All highlights</Trans>
        </Link>
      </div>
    </div>
  )
}

function Entry({
  item,
  api,
  book,
  tagsUsed,
  cards,
  editing,
  setEditing,
  onNavigate,
}: {
  item: HighlightItem
  api: HighlightsApi
  book: string
  /** The tags already used in this book, most used first, to offer while tagging. */
  tagsUsed: readonly string[]
  /** Whether cards can be made here: not offline, where they couldn't be saved. */
  cards: boolean
  editing: Editing | null
  setEditing: (editing: Editing | null) => void
  onNavigate?: () => void
}) {
  const { t, i18n } = useLingui()
  const [expanded, setExpanded] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [cardSaved, setCardSaved] = useState(false)
  const makingCard = editing?.card === true
  const editingTags = editing?.tags === true
  const editingNote = editing !== null && !makingCard && !editingTags
  const place = item.status === 'missing' ? null : item.place
  const makeCard = useRef<HTMLButtonElement>(null)
  const editTags = useRef<HTMLButtonElement>(null)
  /** Set when the card editor closes, so focus goes back to Make card. */
  const refocus = useRef(false)
  /** Set when the tag editor closes, so focus goes back to Tags. */
  const refocusTags = useRef(false)

  useEffect(() => {
    if (makingCard || !refocus.current) return
    refocus.current = false
    makeCard.current?.focus()
  }, [makingCard])

  useEffect(() => {
    if (editingTags || !refocusTags.current) return
    refocusTags.current = false
    editTags.current?.focus()
  }, [editingTags])

  const closeCard = () => {
    refocus.current = true
    setEditing(null)
  }
  const closeTags = () => {
    refocusTags.current = true
    setEditing(null)
  }
  const long = item.text.length > 260 || item.text.split('\n').length > 4
  const small =
    'inline-flex min-h-9 items-center rounded-full px-2.5 text-[12.5px] text-r-muted transition hover:bg-r-line/60 eink:hover:bg-transparent hover:text-r-ink'
  return (
    <li
      data-testid="highlight-item"
      data-key={item.key}
      className="flex gap-3 rounded-xl border border-r-line bg-r-paper py-2.5 pr-2 pl-3"
    >
      <span aria-hidden className={cn('w-1 shrink-0 rounded-full eink:bg-r-ink', SWATCH[item.color])} />
      <div className="min-w-0 flex-1">
        <span className="sr-only">{t(HIGHLIGHT_OF[item.style][item.color])} </span>
        <p
          dir="auto"
          className={cn(
            'font-serif text-[14px] leading-[1.55] whitespace-pre-line text-r-ink [overflow-wrap:anywhere]',
            !expanded && 'line-clamp-4',
          )}
        >
          {item.text}
        </p>
        {long && (
          <button
            type="button"
            data-testid="highlight-show-more"
            data-key={item.key}
            onClick={() => setExpanded((e) => !e)}
            className={cn(small, '-ml-2.5')}
          >
            {expanded ? t`Show less` : t`Show more`}
          </button>
        )}
        {item.status === 'missing' && (
          <p className="mt-1.5 text-[12.5px] text-r-muted">
            <Trans>This passage changed or moved, so it can’t be shown on the page.</Trans>
          </p>
        )}
        {makingCard && place && (
          <div className="mt-2">
            <CardEditor
              initial={{ front: '', back: cardBackFromHighlight(item.text, item.note) }}
              look="reader"
              saveLabel={t`Save card`}
              onCancel={closeCard}
              onSave={async (text) => {
                const problem = await saveReaderCard(book, fromStored(place.chapter, place.page), 'highlight', text)
                if (problem) return problem
                setCardSaved(true)
                closeCard()
                return null
              }}
            />
          </div>
        )}
        {editingNote ? (
          <NoteEditor
            initial={item.note ?? ''}
            autoFocus={editing.focus}
            onSave={async (note) => {
              const ok = await api.saveNote(item.key, note)
              if (ok) setEditing(null)
              return ok
            }}
            onCancel={() => setEditing(null)}
          />
        ) : (
          item.note &&
          !makingCard && (
            <p className="mt-1.5 text-[13.5px] leading-relaxed whitespace-pre-line text-r-muted [overflow-wrap:anywhere]">
              <span className="sr-only">{t`Note:`} </span>
              {item.note}
            </p>
          )
        )}
        {editingTags ? (
          <TagEditor
            initial={item.tags}
            suggestions={tagsUsed}
            autoFocus={editing.focus}
            onSave={async (tags) => {
              const ok = await api.saveTags(item.key, tags)
              if (ok) closeTags()
              return ok
            }}
            onCancel={closeTags}
          />
        ) : (
          item.tags.length > 0 &&
          !makingCard && (
            <ul aria-label={t`Tags`} className="mt-1.5 flex flex-wrap gap-1">
              {item.tags.map((tag) => (
                <li
                  key={tag}
                  data-testid="highlight-tag"
                  data-key={tag}
                  className="max-w-full rounded-full bg-r-line/60 px-2 py-0.5 text-[12px] text-r-muted [overflow-wrap:anywhere] eink:bg-r-paper eink:ring-1 eink:ring-r-ink"
                >
                  #{tag}
                </li>
              ))}
            </ul>
          )
        )}
        <div className="mt-1.5 flex flex-wrap items-center gap-1">
          {item.place && (
            <AppLink
              href={item.place.href}
              data-testid="highlight-page-link"
              data-key={item.key}
              preload={false}
              onClick={onNavigate}
              className="mr-1 inline-flex min-h-9 items-center rounded-full bg-r-accent/12 px-2.5 text-[12px] font-medium text-r-accent transition hover:bg-r-accent/20 eink:bg-r-paper eink:ring-1 eink:ring-r-ink"
            >
              {pageLabelText(i18n, item.place.label)}
            </AppLink>
          )}
          {item.status !== 'missing' && !editing && (
            <button
              type="button"
              data-testid="highlight-edit-note"
              data-key={item.key}
              onClick={() => setEditing({ key: item.key, focus: true })}
              className={small}
            >
              {item.note ? t`Edit note` : t`Add note`}
            </button>
          )}
          {item.status !== 'missing' && !editing && (
            <button
              ref={editTags}
              type="button"
              data-testid="highlight-edit-tags"
              data-key={item.key}
              onClick={() => setEditing({ key: item.key, focus: true, tags: true })}
              className={small}
            >
              {t`Tags`}
            </button>
          )}
          {cards && place && !editing && (
            <button
              ref={makeCard}
              type="button"
              data-testid="highlight-make-card"
              data-key={item.key}
              onClick={() => setEditing({ key: item.key, focus: true, card: true })}
              className={small}
            >
              {cardSaved ? t`Card saved` : t`Make card`}
            </button>
          )}
          <button
            type="button"
            data-testid="highlight-delete"
            data-key={item.key}
            onClick={() => (item.note && !confirming ? setConfirming(true) : void api.remove(item.key))}
            onBlur={() => setConfirming(false)}
            className={cn(small, confirming && 'font-medium text-r-emph')}
          >
            {confirming ? t`Delete highlight and note?` : t`Delete`}
          </button>
        </div>
      </div>
    </li>
  )
}
