import { ChevronDown } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { AppLink } from '~/client/components/AppLink'
import { TAB_MESSAGE } from '~/client/features/reader/TabNotice'
import { cn } from '~/client/lib/cn'
import type { PagePosition } from '~/shared/content/position'
import type { XrayEntry, XrayMention } from '~/shared/xray/contract'
import { xrayMentions } from './xray-client'
import { groupEntries, latestNote } from './xray-view'

const chapterLabel = (chapter: number, title: string) => `Chapter ${chapter + 1}${title ? `: ${title}` : ''}`

type Mentions = { state: 'loading' } | { state: 'ready'; mentions: XrayMention[] } | { state: 'failed' }

/** An entry's mentions, with the page they were found up to. */
type Found = Mentions & { at: string }

/** The pages up to the reader's that name an entry, fetched when it is first opened. */
function MentionList({ mentions, onNavigate }: { mentions: Mentions; onNavigate?: () => void }) {
  if (mentions.state === 'loading') return <p className="text-[13px] text-r-muted">Finding mentions…</p>
  if (mentions.state === 'failed')
    return (
      <p data-testid="xray-mentions-failed" className="text-[13px] text-r-muted">
        Couldn’t find the mentions. Close this and open it again to retry.
      </p>
    )
  if (mentions.mentions.length === 0)
    return <p className="text-[13px] text-r-muted">Not named on the pages you’ve read.</p>
  return (
    <ul className="space-y-1.5">
      {mentions.mentions.map((mention) => (
        <li key={mention.href}>
          <AppLink
            href={mention.href}
            data-testid="xray-mention"
            preload={false}
            onClick={onNavigate}
            className="block rounded-lg px-2 py-1.5 text-[13px] leading-snug text-r-ink transition hover:bg-r-line/50"
          >
            <span className="mr-1.5 font-medium text-r-accent">{mention.label}</span>
            {mention.snippet.map((part, i) =>
              part.hit ? (
                // biome-ignore lint/suspicious/noArrayIndexKey: a snippet's parts never move.
                <mark key={i} className="rounded-sm bg-r-accent/15 px-0.5 text-r-ink">
                  {part.text}
                </mark>
              ) : (
                // biome-ignore lint/suspicious/noArrayIndexKey: a snippet's parts never move.
                <span key={i} className="text-r-muted">
                  {part.text}
                </span>
              ),
            )}
          </AppLink>
        </li>
      ))}
    </ul>
  )
}

function Entry({
  entry,
  book,
  position,
  positionKey,
  onNavigate,
}: {
  entry: XrayEntry
  book: string
  position: () => PagePosition
  positionKey: string
  onNavigate?: () => void
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [found, setFound] = useState<Found | null>(null)
  const latest = latestNote(entry)
  const fresh = found !== null && found.at === positionKey && found.state !== 'failed'

  /** Finds the mentions when the entry opens, and again when the reader's page changes while it is open. */
  // biome-ignore lint/correctness/useExhaustiveDependencies: `fresh` decides; `found` itself would refetch forever.
  useEffect(() => {
    if (!open || fresh) return
    let current = true
    setFound({ state: 'loading', at: positionKey })
    void xrayMentions(book, position(), entry.name).then((result) => {
      if (!current) return
      setFound(
        result.ok ? { state: 'ready', mentions: result.value, at: positionKey } : { state: 'failed', at: positionKey },
      )
    })
    return () => {
      current = false
    }
  }, [open, positionKey, book, entry.name])
  const toggle = () => setOpen(!open)
  return (
    <li data-testid="xray-entry" className="rounded-xl bg-r-paper/60">
      <button
        type="button"
        data-testid="xray-entry-toggle"
        aria-expanded={open}
        aria-controls={id}
        onClick={toggle}
        className="flex w-full items-start gap-2 rounded-xl px-3 py-2.5 text-left transition hover:bg-r-line/40"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-[14px] font-semibold leading-snug text-r-ink">{entry.name}</span>
          {entry.aliases.length > 0 && (
            <span className="block text-[12.5px] leading-snug text-r-muted">{entry.aliases.join(' · ')}</span>
          )}
          {!open && <span className="mt-1 block text-[13px] leading-relaxed text-r-ink/85">{latest.note}</span>}
        </span>
        <ChevronDown
          aria-hidden
          className={cn('mt-0.5 size-4 shrink-0 text-r-muted transition', open && 'rotate-180')}
        />
      </button>
      {open && (
        <div id={id} className="space-y-3 px-3 pb-3">
          <ol className="space-y-2">
            {entry.notes.map((note) => (
              <li key={note.chapter} data-testid="xray-note" className="text-[13px] leading-relaxed">
                <span className="block text-[11.5px] font-semibold tracking-wide text-r-muted uppercase">
                  {chapterLabel(note.chapter, note.chapterTitle)}
                </span>
                <span className="block text-r-ink">{note.note}</span>
              </li>
            ))}
          </ol>
          <section aria-label={`Mentions of ${entry.name}`} className="space-y-1.5">
            <h4 className="text-[11.5px] font-semibold tracking-wide text-r-muted uppercase">Mentions</h4>
            {found && <MentionList mentions={found} onNavigate={onNavigate} />}
          </section>
        </div>
      )}
    </li>
  )
}

/** The index: a filter, then People, Places and Terms, each entry opening to its notes and mentions. */
export function XrayIndex({
  entries,
  book,
  position,
  positionKey,
  onNavigate,
}: {
  entries: readonly XrayEntry[]
  book: string
  /** The reader's page when an entry is opened, as its mentions stop there. */
  position: () => PagePosition
  /** Changes with the reader's page, so open entries find their mentions again. */
  positionKey: string
  onNavigate?: () => void
}) {
  const id = useId()
  const [filter, setFilter] = useState('')
  const groups = groupEntries(entries, filter)
  return (
    <div className="space-y-4">
      <label className="block">
        <span className="sr-only">Filter people, places and terms</span>
        <input
          type="search"
          data-testid="xray-filter"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter by name"
          className="h-10 w-full rounded-xl border border-r-line bg-r-paper px-3 text-[14px] text-r-ink placeholder:text-r-muted focus:border-r-accent focus:outline-none"
        />
      </label>
      {groups.length === 0 && (
        <p data-testid="xray-no-match" className={TAB_MESSAGE}>
          Nothing in the index matches “{filter.trim()}”.
        </p>
      )}
      {groups.map((group) => (
        <section key={group.kind} aria-labelledby={`${id}-${group.kind}`}>
          <h3 id={`${id}-${group.kind}`} className="eyebrow mb-2 px-1 text-r-muted">
            {group.title}
          </h3>
          <ul className="space-y-1.5">
            {group.entries.map((entry) => (
              <Entry
                key={entry.name}
                entry={entry}
                book={book}
                position={position}
                positionKey={positionKey}
                onNavigate={onNavigate}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
