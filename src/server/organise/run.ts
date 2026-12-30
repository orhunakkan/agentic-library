import '@tanstack/react-start/server-only'
import { createHash, randomUUID } from 'node:crypto'
import type { AskErrorCode } from '../../shared/ask/events.ts'
import { privateBookSlug } from '../../shared/content/book-slug.ts'
import {
  BATCH_MAX,
  MAX_PROPOSED,
  ORGANISE_KEPT_DAYS,
  type OrganiseKind,
  type OrganiseProblem,
  type OrganiseScope,
  PRESS_MAX,
  PRESS_REQUESTS,
  type PressPlan,
} from '../../shared/organise/contract.ts'
import { isUuid } from '../../shared/uuid.ts'
import {
  type AiAnswer,
  type AiCallOptions,
  type AiTarget,
  askOnce,
  modelOf,
  readerAiTarget,
  withTargetKey,
} from '../ai-call.ts'
import { CHARS_PER_TOKEN, cut } from '../ask/context.ts'
import { parseStudyAnswer } from '../ask/study-json.ts'
import { ownsBook } from '../books/book.ts'
import { refFor } from '../books/ref.ts'
import { type Db, getDb, type Pool } from '../db.ts'
import { highlightsToTag, untaggedHighlights } from '../highlights/tagging.ts'
import { quotaRetryAt, take } from '../quota.ts'
import { logError } from '../redact.ts'
import { unshelvedIds } from '../user-books.ts'
import { BOOK_CHARS, bookDigest, HIGHLIGHT_CHARS, highlightDigest } from './digest.ts'
import { type Names, namesFor } from './names.ts'
import {
  ITEM_FRAME_CHARS,
  namesText,
  organiseMessage,
  PROMPTS,
  readSuggestions,
  requestOverhead,
  SUGGESTIONS_SCHEMA,
} from './prompt.ts'

/** The share of an endpoint's context a request may fill, leaving the rest for the answer. */
const ENDPOINT_SHARE = 0.7

/** The most characters sent about an item, and the least, however little an endpoint's context leaves. */
const ITEM_CHARS: Record<OrganiseKind, number> = { book: BOOK_CHARS, highlight: HIGHLIGHT_CHARS }
const ITEM_CHARS_MIN = 1_000

/**
 * How long one request may take, retries and an endpoint's second try included, and how long a run holds its place
 * without renewing it. The lease is the longer, so a run still waiting for its model is never taken for a dead one.
 */
const TIMEOUT_MS = 5 * 60_000
const LEASE = '10 minutes'

/** How many answers in a row that can't be read pause a run. */
const BAD_IN_A_ROW = 2

/** The characters a request to an endpoint has for its items, after the prompt and the names; no limit for a listed model. */
function roomFor(target: AiTarget, kind: OrganiseKind, namesLength: number): number {
  if (target.provider !== 'compatible') return Number.POSITIVE_INFINITY
  const all = Math.floor(target.endpoint.contextTokens * ENDPOINT_SHARE * CHARS_PER_TOKEN)
  return all - requestOverhead(kind) - namesLength
}

/** How many items one request asks about: as many at their longest as fit, and at least one. */
export function batchSize(target: AiTarget, kind: OrganiseKind, namesLength: number): number {
  const fit = Math.floor(roomFor(target, kind, namesLength) / (ITEM_CHARS[kind] + ITEM_FRAME_CHARS))
  return Math.min(BATCH_MAX[kind], Math.max(1, fit))
}

/** The most characters sent about each item: less than usual only where not even one fits whole. */
export function itemChars(target: AiTarget, kind: OrganiseKind, namesLength: number): number {
  const room = roomFor(target, kind, namesLength) - ITEM_FRAME_CHARS
  return Math.min(ITEM_CHARS[kind], Math.max(ITEM_CHARS_MIN, room))
}

/** What one press takes of `waiting` items, with `room` left among the suggestions the reader has yet to look at. */
export function pressPlan({
  target,
  kind,
  namesLength,
  waiting,
  room,
}: {
  target: AiTarget
  kind: OrganiseKind
  namesLength: number
  waiting: number
  room: number
}): PressPlan {
  const size = batchSize(target, kind, namesLength)
  const items = Math.max(0, Math.min(waiting, room, PRESS_MAX[kind], size * PRESS_REQUESTS))
  const requests = Math.ceil(items / size)
  const chars = items * itemChars(target, kind, namesLength) + requests * (requestOverhead(kind) + namesLength)
  return { items, requests, tokens: Math.ceil(chars / CHARS_PER_TOKEN) }
}

/** How much of a request the names take. */
export const namesLengthOf = (names: Pick<Names, 'sent'>): number => namesText(names.sent).length

export const kindOf = (scope: OrganiseScope): OrganiseKind => (scope === 'highlights' ? 'highlight' : 'book')

/** The reader's unsorted items a scope's next press takes from, newest first. */
export const unsortedIds = (db: Db, userId: number, scope: OrganiseScope): Promise<string[]> =>
  scope === 'highlights' ? untaggedHighlights(db, userId) : unshelvedIds(db, userId, scope)

/** The provider and model the reader is told will answer, and an endpoint's address, as a run holds on to them. */
const answersOf = (target: AiTarget): string =>
  target.provider === 'compatible'
    ? `compatible ${modelOf(target)} at ${target.endpoint.baseUrl}`
    : `${target.provider} ${modelOf(target)}`

/**
 * What stands for the model that answers in the page's forms, so that a press sends only to the one the page named. A
 * hash, as the address of an endpoint has no place in a page's source. Empty while none answers.
 */
export const answersKey = (target: AiTarget | null): string =>
  target ? createHash('sha256').update(answersOf(target)).digest('base64url').slice(0, 16) : ''

export type StartProblem = 'no_key' | 'model_changed' | 'busy' | 'nothing' | 'review' | 'missing'
export type Started = { runId: string } | StartProblem

/** The column of an item that holds its book or its highlight. */
const SUBJECT: Record<OrganiseKind, { table: string; column: string }> = {
  book: { table: 'user_books', column: 'user_book_id' },
  highlight: { table: 'highlights', column: 'highlight_id' },
}

/** Whether a run goes on now, or left items to go on with. Run with the reader's row locked. */
async function unfinished(tx: Db, userId: number): Promise<boolean> {
  const [run] = await tx`
    select 1 from organise_runs where user_id = ${userId} and run_id is not null and leased_until > now()`
  if (run) return true
  const [item] = await tx`
    select 1 from organise_items where user_id = ${userId} and state in ('waiting', 'failed') limit 1`
  return Boolean(item)
}

/** What a start takes, in the order it is gone through, or why there is nothing to take. */
async function chosenItems(
  tx: Db,
  userId: number,
  target: AiTarget,
  what: { scope: OrganiseScope } | { book: string },
): Promise<string[] | StartProblem> {
  const own = 'book' in what ? what.book : null
  if (own !== null && !(isUuid(own) && (await ownsBook(tx, userId, refFor(privateBookSlug(own)))))) return 'missing'
  const [proposed] = await tx<{ count: number }[]>`
    select count(*)::int as count from organise_items
    where user_id = ${userId} and state = 'proposed' ${own === null ? tx`` : tx`and user_book_id is distinct from ${own}`}`
  const room = MAX_PROPOSED - (proposed?.count ?? 0)
  if (room <= 0) return 'review'
  if ('book' in what) return [what.book]
  const kind = kindOf(what.scope)
  const ids = await unsortedIds(tx, userId, what.scope)
  const namesLength = namesLengthOf(await namesFor(tx, userId, kind))
  const { items } = pressPlan({ target, kind, namesLength, waiting: ids.length, room })
  return items > 0 ? ids.slice(0, items) : 'nothing'
}

/**
 * Starts a run over a scope's unsorted items, as many as one press takes, or over one of the reader's books, which may
 * be on shelves already. Only the rows are made: `scheduleOrganise` then sends them. `shown` is the `answersKey` of the
 * model the reader's page named: with any other by now, nothing starts.
 */
export function startRun(
  db: Pool,
  userId: number,
  what: { scope: OrganiseScope } | { book: string },
  shown: string,
): Promise<Started> {
  return db.begin(async (tx): Promise<Started> => {
    await tx`select id from users where id = ${userId} for update`
    const target = await readerAiTarget(tx, userId)
    if (!target) return 'no_key'
    if (answersKey(target) !== shown) return 'model_changed'
    if (await unfinished(tx, userId)) return 'busy'
    const chosen = await chosenItems(tx, userId, target, what)
    if (typeof chosen === 'string') return chosen
    const { table, column } = SUBJECT['book' in what ? 'book' : kindOf(what.scope)]
    if ('book' in what) await tx`delete from organise_items where user_id = ${userId} and user_book_id = ${what.book}`
    /** Held, so one being deleted is gone by now or waits. Each is dated a moment before the last, to keep the order. */
    const inserted = await tx`
      insert into organise_items (user_id, ${tx(column)}, created_at)
      select ${userId}, subject.id, now() - chosen.place * interval '1 microsecond'
      from unnest(${chosen}::uuid[]) with ordinality as chosen(id, place) join ${tx(table)} subject using (id)
      order by chosen.place
      for key share of subject`
    if (inserted.count === 0) return 'nothing'
    const runId = randomUUID()
    await tx`
      insert into organise_runs (user_id, run_id, leased_until, answers, total)
      values (${userId}, ${runId}, now() + ${LEASE}::interval, ${answersOf(target)}, ${inserted.count})
      on conflict (user_id) do update
      set run_id = excluded.run_id, leased_until = excluded.leased_until, answers = excluded.answers,
        total = excluded.total, done = 0, problem = null, retry_at = null`
    return { runId }
  })
}

/**
 * Goes on with a run that stopped for a reason or whose process died, with the model as it is now, which has to be the
 * one the reader's page named, as for `startRun`. What the model couldn't sort is tried again.
 */
export function continueRun(db: Pool, userId: number, shown: string): Promise<Started> {
  return db.begin(async (tx): Promise<Started> => {
    const [run] = await tx<{ live: boolean }[]>`
      select run_id is not null and coalesce(leased_until > now(), false) as live from organise_runs
      where user_id = ${userId} for update`
    if (!run) return 'nothing'
    if (run.live) return 'busy'
    const target = await readerAiTarget(tx, userId)
    if (!target) return 'no_key'
    if (answersKey(target) !== shown) return 'model_changed'
    await tx`update organise_items set state = 'waiting' where user_id = ${userId} and state = 'failed'`
    const [item] = await tx`
      select 1 from organise_items where user_id = ${userId} and state = 'waiting' limit 1`
    if (!item) return 'nothing'
    const runId = randomUUID()
    await tx`
      update organise_runs
      set run_id = ${runId}, leased_until = now() + ${LEASE}::interval, answers = ${answersOf(target)}, problem = null,
        retry_at = null
      where user_id = ${userId}`
    return { runId }
  })
}

/**
 * Ends the reader's run, with everything it hadn't looked at or couldn't read; false when there was nothing to end. An
 * answer on its way is dropped when it comes.
 */
export function stopRun(db: Pool, userId: number): Promise<boolean> {
  return db.begin(async (tx): Promise<boolean> => {
    const [run] = await tx<{ going: boolean }[]>`
      select run_id is not null as going from organise_runs where user_id = ${userId} for update`
    if (!run) return false
    const left = await tx`
      delete from organise_items where user_id = ${userId} and state in ('waiting', 'failed')`
    await tx`
      update organise_runs set run_id = null, leased_until = null, problem = null, retry_at = null
      where user_id = ${userId}`
    return run.going || left.count > 0
  })
}

/** Locks the run's row, before any item as every change to a run does, and says whether it is still `runId`'s. */
async function holds(tx: Db, userId: number, runId: string): Promise<boolean> {
  const [run] = await tx`
    select 1 from organise_runs where user_id = ${userId} and run_id = ${runId} for update`
  return Boolean(run)
}

/** Stores what came of a batch's items, if the run is still its own, and counts them as looked at. */
function storeNames(
  db: Pool,
  userId: number,
  runId: string,
  items: readonly { id: string; names: string[] }[],
): Promise<boolean> {
  return db.begin(async (tx): Promise<boolean> => {
    if (!(await holds(tx, userId, runId))) return false
    /** One whose book or highlight is being deleted is locked by that, and goes with it. */
    await tx`
      with open as (
        select id from organise_items where id = any(${items.map((item) => item.id)}::uuid[]) and state = 'waiting'
        order by id for update skip locked)
      update organise_items i
      set names = found.names, state = case when cardinality(found.names) > 0 then 'proposed' else 'settled' end
      from jsonb_to_recordset(${tx.json(items as never)}::jsonb) as found(id uuid, names text[]), open
      where i.id = found.id and i.id = open.id`
    await tx`update organise_runs set done = done + ${items.length} where user_id = ${userId}`
    return true
  })
}

/** Sets aside a batch whose answer couldn't be read, if the run is still its own, and says whether more waits. */
function failItems(db: Pool, userId: number, runId: string, ids: readonly string[]): Promise<'lost' | 'more' | 'last'> {
  return db.begin(async (tx): Promise<'lost' | 'more' | 'last'> => {
    if (!(await holds(tx, userId, runId))) return 'lost'
    await tx`
      update organise_items set state = 'failed' where id = any(${[...ids]}::uuid[]) and state = 'waiting'`
    const [waiting] = await tx`
      select 1 from organise_items where user_id = ${userId} and state = 'waiting' limit 1`
    return waiting ? 'more' : 'last'
  })
}

/** Leaves the run waiting for the reader, if it is still its own, with why. */
async function pause(
  db: Db,
  userId: number,
  runId: string,
  problem: OrganiseProblem,
  retryAt: Date | null = null,
): Promise<void> {
  await db`
    update organise_runs
    set run_id = null, leased_until = null, problem = ${problem}, retry_at = ${retryAt}
    where user_id = ${userId} and run_id = ${runId}`
}

/**
 * Ends a run that has gone through its items. Any still waiting are past the requests one press may make, as when the
 * reader's shelves grew while it ran and fewer items fit in each: they go back to the unsorted ones.
 */
function finish(db: Pool, userId: number, runId: string): Promise<void> {
  return db.begin(async (tx): Promise<void> => {
    if (!(await holds(tx, userId, runId))) return
    await tx`delete from organise_items where user_id = ${userId} and state = 'waiting'`
    await tx`
      update organise_runs set run_id = null, leased_until = null, problem = null, retry_at = null
      where user_id = ${userId}`
  })
}

/** An item as a batch sends it, with what its names are checked against. */
interface BatchItem {
  id: string
  digest: string
  has: Parameters<Names['pick']>[1]
}

interface Batch {
  kind: OrganiseKind
  names: Names
  items: BatchItem[]
  /** The items that can't be read any more, which aren't sent. */
  unreadable: string[]
}

/** The kind of the item that waits next, or null when none does. */
async function nextKind(db: Db, userId: number): Promise<OrganiseKind | null> {
  const [next] = await db<{ kind: OrganiseKind }[]>`
    select case when user_book_id is null then 'highlight' else 'book' end as kind from organise_items
    where user_id = ${userId} and state = 'waiting' order by created_at desc limit 1`
  return next?.kind ?? null
}

/** Loads item digests for a batch, sequentially for books so only one book's text is loaded at once. */
async function loadDigests(
  db: Db,
  userId: number,
  kind: OrganiseKind,
  subjects: readonly string[],
): Promise<Map<string, Omit<BatchItem, 'id'>>> {
  const digests = new Map<string, Omit<BatchItem, 'id'>>()
  if (kind === 'highlight') {
    for (const highlight of await highlightsToTag(db, userId, subjects))
      digests.set(highlight.id, { digest: highlightDigest(highlight), has: { tags: highlight.tags } })
    return digests
  }
  /** One after another, as a book's whole text is loaded to find its opening. */
  for (const subject of subjects) {
    const digest = await bookDigest(db, userId, subject)
    if (digest !== null) digests.set(subject, { digest, has: { bookId: subject } })
  }
  return digests
}

/** The next items of one kind that wait, read and cut to what the model takes. */
async function nextBatch(db: Db, userId: number, target: AiTarget, kind: OrganiseKind): Promise<Batch> {
  const names = await namesFor(db, userId, kind)
  const namesLength = namesLengthOf(names)
  const column = db(SUBJECT[kind].column)
  const waiting = await db<{ id: string; subject: string }[]>`
    select id, ${column} as subject from organise_items
    where user_id = ${userId} and state = 'waiting' and ${column} is not null
    order by created_at desc, id limit ${batchSize(target, kind, namesLength)}`
  const chars = itemChars(target, kind, namesLength)
  const digests = await loadDigests(
    db,
    userId,
    kind,
    waiting.map((item) => item.subject),
  )
  const batch: Batch = { kind, names, items: [], unreadable: [] }
  for (const { id, subject } of waiting) {
    const found = digests.get(subject)
    if (found) batch.items.push({ id, has: found.has, digest: cut(found.digest, chars) })
    else batch.unreadable.push(id)
  }
  return batch
}

/** Why a run may not ask: it isn't its own any more, or the model the reader was told of changed or went. */
type Halt = 'lost' | 'no_key' | 'model_changed'

/** Renews the run's hold, and answers the model it may ask, or why it may ask none. */
async function mayAsk(db: Db, userId: number, runId: string): Promise<AiTarget | Halt> {
  const [held] = await db<{ answers: string }[]>`
    update organise_runs set leased_until = now() + ${LEASE}::interval
    where user_id = ${userId} and run_id = ${runId} returning answers`
  if (!held) return 'lost'
  const target = await readerAiTarget(db, userId)
  if (!target) return 'no_key'
  return answersOf(target) === held.answers ? target : 'model_changed'
}

/** What came of a request: the names, why its answer couldn't be read, or why the run stops here. */
type Asked = { names: Map<number, readonly unknown[]> } | { unreadable: string } | { stop: OrganiseProblem | 'lost' }

type OrganiseCallAnswer = { halt: Halt } | AiAnswer | { error: AskErrorCode }

function interpretOrganiseAnswer(answer: OrganiseCallAnswer, itemCount: number): { asked: Asked; outcome: object } {
  if ('halt' in answer) {
    const { halt } = answer
    const error = halt === 'lost' ? 'stopped' : halt
    return { asked: { stop: halt }, outcome: { error, inputTokens: 0, outputTokens: 0 } }
  }
  if ('error' in answer) {
    const { error } = answer
    const asked: Asked = error === 'too_long' ? { unreadable: error } : { stop: error }
    return { asked, outcome: { error, inputTokens: 0, outputTokens: 0 } }
  }
  const { text, inputTokens, outputTokens } = answer
  const found = text === null ? null : readSuggestions(parseStudyAnswer(text), itemCount)
  if (found) return { asked: { names: found }, outcome: { inputTokens, outputTokens } }
  const error = text === null ? 'declined' : 'bad_format'
  return { asked: { unreadable: error }, outcome: { error, inputTokens, outputTokens } }
}

/**
 * Asks the model about one batch, spending a unit of the hour's requests first. Reading the batch can take a while, so
 * whether the run may still ask is checked last, with the key already read: a reader who stopped it or changed their
 * model meanwhile has nothing more sent, and no key goes to an address it isn't for.
 */
async function askAbout(
  db: Pool,
  userId: number,
  runId: string,
  target: AiTarget,
  { kind, names, items }: Batch,
  options: Pick<AiCallOptions, 'fetch'>,
): Promise<{ asked: Asked; settle: () => Promise<void> } | { retryAt: Date }> {
  const detail = { kind, items: items.length, model: modelOf(target) }
  const taken = await take(db, userId, 'organise', { detail })
  if (!taken.ok) return { retryAt: taken.retryAt }
  const call = {
    system: PROMPTS[kind],
    text: organiseMessage(
      kind,
      names.sent,
      items.map((item) => item.digest),
    ),
    schema: { name: 'suggestions', schema: SUGGESTIONS_SCHEMA },
    maxTokens: 3_000,
  }
  const signal = AbortSignal.timeout(TIMEOUT_MS)
  const answer = await withTargetKey(db, userId, target, async (apiKey) => {
    const may = await mayAsk(db, userId, runId)
    return typeof may === 'string'
      ? { halt: may }
      : askOnce(target, call, apiKey, { ...options, signal, log: 'organise' })
  }).catch((error: unknown) => {
    logError('organise', error)
    return { error: 'failed' as const }
  })
  const { asked, outcome } = interpretOrganiseAnswer(answer, items.length)
  /** Whether or not the audit can be written, what came of the request stands: the reader has paid for it. */
  const settle = () => taken.settle(outcome).catch((error: unknown) => logError('organise audit', error))
  return { asked, settle }
}

/** Marks items whose content can no longer be read as settled with no names; returns false if the run is no longer held. */
async function settleUnreadable(
  db: Pool,
  userId: number,
  runId: string,
  unreadableIds: readonly string[],
): Promise<boolean> {
  if (unreadableIds.length === 0) return true
  return storeNames(
    db,
    userId,
    runId,
    unreadableIds.map((id) => ({ id, names: [] })),
  )
}

/** The run's steps, batch by batch, until nothing waits, it has to pause, or it isn't its own any more. */
async function goThrough(
  db: Pool,
  userId: number,
  runId: string,
  options: Pick<AiCallOptions, 'fetch'>,
): Promise<void> {
  let requests = 0
  let badInARow = 0
  while (true) {
    const target = await mayAsk(db, userId, runId)
    if (target === 'lost') return
    if (typeof target === 'string') return pause(db, userId, runId, target)
    const kind = requests < PRESS_REQUESTS ? await nextKind(db, userId) : null
    if (!kind) return finish(db, userId, runId)
    /** Before the books are read, so a run continued again and again at the limit costs the server little. */
    const retryAt = await quotaRetryAt(db, userId, 'organise')
    if (retryAt) return pause(db, userId, runId, 'limited', retryAt)
    const batch = await nextBatch(db, userId, target, kind)
    if (!(await settleUnreadable(db, userId, runId, batch.unreadable))) return
    if (batch.items.length === 0) continue
    const call = await askAbout(db, userId, runId, target, batch, options)
    if ('retryAt' in call) return pause(db, userId, runId, 'limited', call.retryAt)
    requests++
    const { asked, settle } = call
    if ('stop' in asked) {
      if (asked.stop !== 'lost') await pause(db, userId, runId, asked.stop)
      return settle()
    }
    if ('unreadable' in asked) {
      badInARow++
      const ids = batch.items.map((item) => item.id)
      const left = await failItems(db, userId, runId, ids)
      if (left === 'more' && badInARow >= BAD_IN_A_ROW) await pause(db, userId, runId, 'bad_format')
      await settle()
      continue
    }
    badInARow = 0
    const named = batch.items.map(({ id, has }, i) => ({
      id,
      names: batch.names.pick(asked.names.get(i + 1) ?? [], has),
    }))
    /** Settled even when the answer can't be stored, as it was paid for. */
    await storeNames(db, userId, runId, named).finally(settle)
  }
}

/**
 * Works through a run's items on the reader's own model and stores the shelves or tags it names as suggestions, which
 * put nothing on a shelf and tag nothing. It goes on only while the run is `runId`'s, so one stopped, or taken over
 * after its process seemed dead, makes no further request and stores nothing. Whatever breaks leaves it waiting for the
 * reader.
 */
export async function runOrganise(
  db: Pool,
  userId: number,
  runId: string,
  options: Pick<AiCallOptions, 'fetch'> = {},
): Promise<void> {
  try {
    await goThrough(db, userId, runId, options)
  } catch (error) {
    logError('organise', error)
    await pause(db, userId, runId, 'failed')
  }
}

/**
 * The runs going on in this process, so tests can wait for them. Two processes: safe, as each `run_id` is handed to the
 * one process that started or continued it, and only its holder goes on.
 */
const going = new Set<Promise<void>>()

/** Resolves once every run scheduled so far has ended or paused. */
export async function organiseSettled(): Promise<void> {
  await Promise.all(going)
}

/** Works through a run in this process, after the answer has gone. Errors are logged, never thrown to the caller. */
export function scheduleOrganise(userId: number, runId: string): void {
  const run = runOrganise(getDb(), userId, runId)
    .catch((error: unknown) => logError('organise', error))
    .finally(() => going.delete(run))
  going.add(run)
}

/** Deletes items past their 30 days, and runs with no items left that nothing is working on. */
export async function sweepOrganise(db: Db): Promise<void> {
  await db`delete from organise_items where created_at < now() - make_interval(days => ${ORGANISE_KEPT_DAYS})`
  await db`
    delete from organise_runs r
    where (r.leased_until is null or r.leased_until < now())
      and not exists (select 1 from organise_items i where i.user_id = r.user_id)`
}
