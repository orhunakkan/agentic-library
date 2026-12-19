import '@tanstack/react-start/server-only'
import { siteOf } from '../../shared/articles/contract.ts'
import { privateBookHref, privateBookSlug } from '../../shared/content/book-slug.ts'
import {
  MAX_PROPOSED,
  ORGANISE_SCOPES,
  type OrganiseDone,
  type OrganiseError,
  type OrganiseKind,
  type OrganisePageView,
  type OrganiseProblem,
  type OrganiseProgress,
  type OrganiseRunView,
  type OrganiseScopeView,
  type SuggestedItem,
  type SuggestionGroup,
} from '../../shared/organise/contract.ts'
import { isSmartShelf } from '../../shared/shelves/contract.ts'
import { shelfNameKey } from '../../shared/shelves/shelves.ts'
import { isUuid } from '../../shared/uuid.ts'
import { type AiTarget, modelOf, readerAiTarget } from '../ai-call.ts'
import { cut } from '../ask/context.ts'
import { seeOther } from '../auth.ts'
import { labelsFor } from '../books/book.ts'
import { refFor, slugOf } from '../books/ref.ts'
import { type Db, getDb, type Pool } from '../db.ts'
import { allTags, highlightsToTag, tagHighlights } from '../highlights/tagging.ts'
import { formField } from '../json-body.ts'
import type { SessionUser } from '../sessions.ts'
import { fileOnShelf } from '../shelves/file.ts'
import { listShelves } from '../shelves/store.ts'
import { signedInForm } from '../signed-in.ts'
import { articleUrls } from '../user-books.ts'
import { namesFor } from './names.ts'
import {
  answersKey,
  continueRun,
  kindOf,
  namesLengthOf,
  pressPlan,
  scheduleOrganise,
  startRun,
  stopRun,
  unsortedIds,
} from './run.ts'

const PAGE = '/account/organise'

/** The most characters of a passage shown with its suggestion: enough to know it by. */
const PASSAGE_SHOWN = 300

interface ProposedRow {
  id: string
  user_book_id: string | null
  highlight_id: string | null
  names: string[]
}

/** The names suggested for one item, with how the page shows it. */
interface Suggested {
  item: SuggestedItem
  names: string[]
}

/** The suggestions by name, most items first and then by name; `named` gives a name's group, or null to leave it out. */
function grouped(
  kind: OrganiseKind,
  suggested: readonly Suggested[],
  named: (name: string, item: SuggestedItem) => { key: string; name: string; isNew: boolean } | null,
): SuggestionGroup[] {
  const groups = new Map<string, SuggestionGroup>()
  for (const { item, names } of suggested)
    for (const one of names) {
      const found = named(one, item)
      if (!found) continue
      const { key, name, isNew } = found
      const group = groups.get(key) ?? { kind, name, isNew, items: [] }
      group.items.push(item)
      groups.set(key, group)
    }
  return [...groups.values()].sort((a, b) => b.items.length - a.items.length || a.name.localeCompare(b.name, 'en'))
}

/** What is suggested for books and articles, by shelf, as the reader's shelves are now. */
async function shelfGroups(db: Db, userId: number, rows: readonly ProposedRow[]): Promise<SuggestionGroup[]> {
  const ids = rows.flatMap((row) => row.user_book_id ?? [])
  if (ids.length === 0) return []
  const refs = ids.map((id) => refFor(privateBookSlug(id)))
  const [labels, addresses, shelves] = await Promise.all([
    labelsFor(db, userId, refs),
    articleUrls(db, userId, ids),
    listShelves(db, userId),
  ])
  const byKey = new Map(
    shelves.map((shelf) => [shelfNameKey(shelf.name), { shelf, books: new Set(shelf.books.map(slugOf)) }]),
  )
  const slugs = new Map<string, string>()
  const suggested = rows.flatMap((row): Suggested[] => {
    if (row.user_book_id === null) return []
    const slug = privateBookSlug(row.user_book_id)
    const label = labels.get(slug)
    if (!label) return []
    slugs.set(row.id, slug)
    const address = addresses.get(row.user_book_id)
    const by = (address === undefined ? label.author : siteOf(address)) || null
    return [{ item: { id: row.id, text: label.title, by }, names: row.names }]
  })
  return grouped('book', suggested, (name, item) => {
    const key = shelfNameKey(name)
    const known = byKey.get(key)
    if (!known) return { key, name, isNew: true }
    if (isSmartShelf(known.shelf) || known.books.has(slugs.get(item.id) ?? '')) return null
    return { key, name: known.shelf.name, isNew: false }
  })
}

/** What is suggested for highlights, by tag, as their tags are now. */
async function tagGroups(db: Db, userId: number, rows: readonly ProposedRow[]): Promise<SuggestionGroup[]> {
  const ids = rows.flatMap((row) => row.highlight_id ?? [])
  if (ids.length === 0) return []
  const [highlights, tags] = await Promise.all([highlightsToTag(db, userId, ids), allTags(db, userId)])
  const taken = new Set(tags)
  const byId = new Map(highlights.map((highlight) => [highlight.id, highlight]))
  const suggested = rows.flatMap((row): Suggested[] => {
    const highlight = byId.get(row.highlight_id ?? '')
    if (!highlight) return []
    const item = { id: row.id, text: cut(highlight.quote, PASSAGE_SHOWN), by: highlight.bookTitle }
    return [{ item, names: row.names.filter((tag) => !highlight.tags.includes(tag)) }]
  })
  return grouped('highlight', suggested, (name) => ({ key: name, name, isNew: !taken.has(name) }))
}

/** How many of the reader's items are in each state. */
interface Counts {
  waiting: number
  proposed: number
  failed: number
  settled: number
}

async function countItems(db: Db, userId: number): Promise<Counts> {
  const rows = await db<{ state: keyof Counts; count: number }[]>`
    select state, count(*)::int as count from organise_items where user_id = ${userId} group by state`
  const counts: Counts = { waiting: 0, proposed: 0, failed: 0, settled: 0 }
  for (const { state, count } of rows) counts[state] = count
  return counts
}

interface RunRow {
  held: boolean
  live: boolean
  total: number
  done: number
  problem: OrganiseProblem | null
  retry_at: Date | null
}

function runState(run: RunRow): 'running' | 'interrupted' | 'paused' {
  if (run.live) return 'running'
  return run.held ? 'interrupted' : 'paused'
}

function runView(run: RunRow | undefined, counts: Counts): OrganiseRunView {
  if (!run || (!run.live && counts.waiting + counts.failed === 0)) return { state: 'idle' }
  return {
    state: runState(run),
    done: run.done,
    total: run.total,
    failed: counts.failed,
    problem: run.problem,
    retryAt: run.retry_at?.toISOString() ?? null,
  }
}

/**
 * How the reader's run stands, and their items. The run is read before its items: one that ends in between still shows
 * as going on, so the page asks again, and one that has ended has no items left to change.
 */
async function progressOf(db: Db, userId: number): Promise<{ run: OrganiseRunView; counts: Counts }> {
  const [row] = await db<RunRow[]>`
    select run_id is not null as held, run_id is not null and coalesce(leased_until > now(), false) as live, total, done,
      problem, retry_at
    from organise_runs where user_id = ${userId}`
  const counts = await countItems(db, userId)
  return { run: runView(row, counts), counts }
}

/** What a page left open while a run goes on asks for again. */
export async function organiseProgress({ userId }: SessionUser): Promise<OrganiseProgress> {
  const { run, counts } = await progressOf(getDb(), userId)
  return { run, proposed: counts.proposed }
}

/** Each scope's unsorted items, and what one press takes of them. */
async function scopeViews(
  db: Db,
  userId: number,
  target: AiTarget | null,
  room: number,
): Promise<{ scopes: OrganiseScopeView[]; shelfNamesLength: number }> {
  const [counts, shelves, tags] = await Promise.all([
    Promise.all(ORGANISE_SCOPES.map(async (scope) => (await unsortedIds(db, userId, scope)).length)),
    namesFor(db, userId, 'book'),
    namesFor(db, userId, 'highlight'),
  ])
  const lengths: Record<OrganiseKind, number> = { book: namesLengthOf(shelves), highlight: namesLengthOf(tags) }
  const scopes = ORGANISE_SCOPES.map((scope, i): OrganiseScopeView => {
    const kind = kindOf(scope)
    const count = counts[i] ?? 0
    const plan = target && pressPlan({ target, kind, namesLength: lengths[kind], waiting: count, room })
    return { scope, count, plan }
  })
  return { scopes, shelfNamesLength: lengths.book }
}

/** The book the page was opened for, with what asking about it alone sends; null when it isn't the reader's. */
async function namedBook(
  db: Db,
  userId: number,
  id: string,
  { target, namesLength, proposed }: { target: AiTarget | null; namesLength: number; proposed: number },
): Promise<OrganisePageView['book']> {
  if (!isUuid(id)) return null
  const slug = privateBookSlug(id)
  const label = (await labelsFor(db, userId, [refFor(slug)])).get(slug)
  if (!label) return null
  const [item] = await db<{ state: string }[]>`
    select state from organise_items where user_id = ${userId} and user_book_id = ${id}`
  /** Asking again replaces what was suggested for it, which leaves its own place. */
  const room = MAX_PROPOSED - proposed + (item?.state === 'proposed' ? 1 : 0)
  return {
    id,
    title: label.title,
    href: privateBookHref(id),
    plan: target && pressPlan({ target, kind: 'book', namesLength, waiting: 1, room }),
    settled: item?.state === 'settled',
  }
}

/** What the Organise page shows, and sends nowhere: `book` is the one it was opened for. */
export async function organisePage({ userId }: SessionUser, book?: string): Promise<OrganisePageView> {
  const db = getDb()
  const { run, counts } = await progressOf(db, userId)
  const [target, rows] = await Promise.all([
    readerAiTarget(db, userId),
    db<ProposedRow[]>`
      select id, user_book_id, highlight_id, names from organise_items
      where user_id = ${userId} and state = 'proposed' order by created_at desc, id`,
  ])
  const room = MAX_PROPOSED - counts.proposed
  const { scopes, shelfNamesLength: namesLength } = await scopeViews(db, userId, target, room)
  const [shelves, tags, named] = await Promise.all([
    shelfGroups(
      db,
      userId,
      rows.filter((row) => row.user_book_id !== null),
    ),
    tagGroups(
      db,
      userId,
      rows.filter((row) => row.highlight_id !== null),
    ),
    book === undefined ? null : namedBook(db, userId, book, { target, namesLength, proposed: counts.proposed }),
  ])
  return {
    answers: target && { provider: target.provider, model: modelOf(target), key: answersKey(target) },
    run,
    proposed: counts.proposed,
    scopes,
    settled: counts.settled,
    full: room <= 0,
    clearable: counts.proposed + counts.settled > 0,
    book: named,
    groups: [...shelves, ...tags],
  }
}

type Landing = { status: OrganiseDone; count?: number } | { error: OrganiseError }

/** Back to the page, for the book it was posted from, with what was done or why it wasn't. */
function land(form: FormData, landing: Landing): Response {
  const book = formField(form, 'book')
  const query = new URLSearchParams(isUuid(book) ? { book } : {})
  if ('error' in landing) query.set('error', landing.error)
  else {
    query.set('status', landing.status)
    if (landing.count !== undefined) query.set('count', String(landing.count))
  }
  return seeOther(`${PAGE}?${query}`)
}

async function start(db: Pool, userId: number, form: FormData): Promise<Landing> {
  const field = formField(form, 'scope')
  const scope = ORGANISE_SCOPES.find((one) => one === field)
  const book = formField(form, 'book')
  /** A form on a book's page names the book too, so that it lands there: a scope's own button goes by its scope. */
  if (field ? !scope : !book) return { error: 'invalid' }
  const started = await startRun(db, userId, scope ? { scope } : { book }, formField(form, 'answers'))
  if (typeof started === 'string') return { error: started }
  scheduleOrganise(userId, started.runId)
  return { status: 'started' }
}

async function goOn(db: Pool, userId: number, form: FormData): Promise<Landing> {
  const continued = await continueRun(db, userId, formField(form, 'answers'))
  if (typeof continued === 'string') return { error: continued }
  scheduleOrganise(userId, continued.runId)
  return { status: 'continued' }
}

/** The suggestions ticked in one group's form: the reader's, still open, and with that name. */
interface Ticked {
  kind: OrganiseKind
  /** The name as it was suggested; the form only says which. */
  name: string
  /** Every way the name is written in these suggestions, as a shelf's case may differ. */
  spellings: string[]
  rows: ProposedRow[]
}

async function tickedItems(db: Db, userId: number, form: FormData): Promise<Ticked | OrganiseError> {
  const kind = (['book', 'highlight'] as const).find((one) => one === formField(form, 'kind'))
  if (!kind) return 'invalid'
  const ids = form.getAll('item').flatMap((id) => (typeof id === 'string' && isUuid(id) ? [id] : []))
  if (ids.length === 0) return 'none'
  const keyOf = (name: string) => (kind === 'book' ? shelfNameKey(name) : name)
  const key = keyOf(formField(form, 'name'))
  const open = await db<ProposedRow[]>`
    select id, user_book_id, highlight_id, names from organise_items
    where id = any(${ids}::uuid[]) and user_id = ${userId} and state = 'proposed'
      and ${kind === 'book' ? db`user_book_id is not null` : db`highlight_id is not null`}`
  const rows = open.filter((row) => row.names.some((name) => keyOf(name) === key))
  const spellings = [...new Set(rows.flatMap((row) => row.names.filter((name) => keyOf(name) === key)))]
  const [name] = spellings
  return name === undefined ? 'gone' : { kind, name, spellings, rows }
}

/** Takes a name off the suggestions ticked, and settles those with none left. */
async function dropName(db: Pool, userId: number, { rows, spellings }: Ticked): Promise<void> {
  const ids = rows.map((row) => row.id)
  await db.begin(async (tx) => {
    /** Locked in one order, so two groups' forms at once can't deadlock over the items they share. */
    await tx`
      select 1 from organise_items where id = any(${ids}::uuid[]) and user_id = ${userId} order by id for update`
    await tx`
      update organise_items i
      set names = left_over.names, state = case when cardinality(left_over.names) > 0 then 'proposed' else 'settled' end
      from organise_items o cross join lateral (
        select coalesce(array_agg(one.name order by one.place), '{}') as names
        from unnest(o.names) with ordinality as one(name, place) where one.name <> all(${spellings}::text[])) left_over
      where i.id = o.id and o.id = any(${ids}::uuid[]) and o.user_id = ${userId} and o.state = 'proposed'`
  })
}

/** Puts the ticked books on their shelf, or the tag on the ticked highlights, and takes the suggestion off them. */
async function apply(db: Pool, userId: number, form: FormData): Promise<Landing> {
  const ticked = await tickedItems(db, userId, form)
  if (typeof ticked === 'string') return { error: ticked }
  const { kind, name, rows } = ticked
  if (kind === 'highlight') {
    const ids = rows.flatMap((row) => row.highlight_id ?? [])
    const { tagged, full } = await tagHighlights(db, userId, ids, name)
    await dropName(db, userId, ticked)
    if (full > 0 && tagged === 0) return { error: 'full-tags' }
    return full > 0 ? { status: 'tagged-full', count: full } : { status: 'tagged', count: tagged }
  }
  const books = rows.flatMap((row) => (row.user_book_id ? [refFor(privateBookSlug(row.user_book_id))] : []))
  const filed = await fileOnShelf(db, userId, books, name)
  if (filed === 'changed') throw new Error('The shelf kept changing while books were put on it')
  if (filed === 'limit-shelves' || filed === 'limit-books') return { error: filed }
  await dropName(db, userId, ticked)
  return filed === 'smart-shelf' ? { error: filed } : { status: 'shelved', count: filed.added }
}

async function dismiss(db: Pool, userId: number, form: FormData): Promise<Landing> {
  const ticked = await tickedItems(db, userId, form)
  if (typeof ticked === 'string') return { error: ticked }
  await dropName(db, userId, ticked)
  return { status: 'dismissed', count: ticked.rows.length }
}

/**
 * Forgets what was suggested, and that there was nothing to suggest, so a later run may ask about the items again. With
 * nothing left to go on with, the last run is forgotten too, and with it the model and address it named.
 */
async function clear(db: Pool, userId: number): Promise<Landing> {
  await db.begin(async (tx) => {
    const [run] = await tx<{ live: boolean }[]>`
      select run_id is not null and coalesce(leased_until > now(), false) as live from organise_runs
      where user_id = ${userId} for update`
    /** Locked in one order, as `dropName` does, so the two at once can't deadlock. */
    await tx`
      with kept as (
        select id from organise_items where user_id = ${userId} and state in ('proposed', 'settled')
        order by id for update)
      delete from organise_items using kept where organise_items.id = kept.id`
    if (run && !run.live)
      await tx`
        delete from organise_runs where user_id = ${userId}
          and not exists (select 1 from organise_items where user_id = ${userId})`
  })
  return { status: 'cleared' }
}

/**
 * The Organise page's forms, plain posts so they work without JavaScript: start, continue or stop a run, put what is
 * ticked on a shelf or under a tag, dismiss it, or clear every suggestion. Each lands on the page with a notice.
 */
export function handleOrganise(request: Request): Promise<Response> {
  const failed = (form: FormData) => land(form, { error: 'unavailable' })
  return signedInForm(request, { log: 'organise form', next: PAGE, failed }, async ({ session, db, form }) => {
    const { userId } = session
    switch (formField(form, 'intent')) {
      case 'start':
        return land(form, await start(db, userId, form))
      case 'continue':
        return land(form, await goOn(db, userId, form))
      case 'stop':
        await stopRun(db, userId)
        return land(form, { status: 'stopped' })
      case 'apply':
        return land(form, await apply(db, userId, form))
      case 'dismiss':
        return land(form, await dismiss(db, userId, form))
      case 'clear':
        return land(form, await clear(db, userId))
      default:
        return land(form, { error: 'invalid' })
    }
  })
}
