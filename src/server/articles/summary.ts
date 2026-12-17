import '@tanstack/react-start/server-only'
import { siteOf } from '../../shared/articles/contract.ts'
import type { AskErrorCode } from '../../shared/ask/events.ts'
import { privateBookSlug } from '../../shared/content/book-slug.ts'
import { isObject } from '../../shared/lib/json-shape.ts'
import { sentenceSpans } from '../../shared/read-aloud/sentences.ts'
import { isSmartShelf } from '../../shared/shelves/contract.ts'
import { cleanShelfName, shelfNameKey } from '../../shared/shelves/shelves.ts'
import {
  type AiCallOptions,
  type AiTarget,
  askOnce,
  modelOf,
  readerAiTarget,
  type Spent,
  withTargetKey,
} from '../ai-call.ts'
import { bookText } from '../ask/book-text.ts'
import { CHARS_PER_TOKEN, cut } from '../ask/context.ts'
import { parseStudyAnswer } from '../ask/study-json.ts'
import { openTextBook } from '../books/book.ts'
import { getDb, type Pool } from '../db.ts'
import { take } from '../quota.ts'
import { logError } from '../redact.ts'
import { listShelves } from '../shelves/store.ts'
import { fileSuggested } from './filing.ts'
import { ARTICLE_SUMMARY_PROMPT, ARTICLE_SUMMARY_SCHEMA, articleSummaryMessage, escaped } from './summary-prompt.ts'

/** The most characters a summary keeps, as the table allows. */
export const SUMMARY_MAX = 1_500

/** The most shelves suggested for an article, as the table allows, and how many of them the reader may not have yet. */
const SHELVES_MAX = 5
const NEW_SHELVES_MAX = 2

/** The most of an article's text that is sent, in characters. */
const TEXT_MAX = 40_000

/** The share of an endpoint's context the message may fill, leaving the rest for the prompt and the answer. */
const ENDPOINT_MESSAGE_SHARE = 0.7

/** The least text sent, however many shelves the message names: about a paragraph. */
const TEXT_MIN = 1_000

/**
 * How long a run may wait for its model, retries and an endpoint's second try included, and how long it holds the
 * article. The lease is the longer, so a call still going is never made again by another run.
 */
const TIMEOUT_MS = 5 * 60_000
const LEASE = '10 minutes'

/** One of the reader's shelves, and whether it is smart, which holds no books of its own. */
export interface ShelfChoice {
  name: string
  smart: boolean
}

export interface ParsedSummary {
  summary: string
  shelves: string[]
}

/** The first SUMMARY_MAX characters of a text: up to its last whole sentence, or cut short when not even one fits. */
function cutSummary(text: string): string {
  const chars = [...text]
  if (chars.length <= SUMMARY_MAX) return text
  const head = chars.slice(0, SUMMARY_MAX).join('')
  /** The language only tunes a few abbreviations, and English's are the ones the splitter knows. */
  const end = sentenceSpans(text, 'en').findLast(([, sentenceEnd]) => sentenceEnd <= head.length)?.[1]
  return end ? text.slice(0, end).trim() : `${chars.slice(0, SUMMARY_MAX - 1).join('')}…`
}

/**
 * A model's answer as it is kept, or null when it isn't the schema. The summary loses any thinking left in it and the
 * control characters the database can't store. A shelf the reader has keeps their spelling, whatever the model's; smart
 * shelves, duplicates and names no shelf can have are dropped, as is every new name after the second.
 */
export function parseSummary(value: unknown, shelves: readonly ShelfChoice[]): ParsedSummary | null {
  if (!isObject(value) || typeof value.summary !== 'string' || !Array.isArray(value.shelves)) return null
  const summary = value.summary
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/\r\n?/g, '\n')
    .replace(/\p{Cc}/gu, (char) => (char === '\n' || char === '\t' ? char : ''))
    .trim()
  if (!summary) return null
  const known = new Map(shelves.map((shelf) => [shelfNameKey(shelf.name), shelf]))
  const suggested = new Map<string, string>()
  let added = 0
  for (const raw of value.shelves) {
    const name = typeof raw === 'string' ? cleanShelfName(raw) : null
    if (name === null) continue
    const key = shelfNameKey(name)
    const shelf = known.get(key)
    if (suggested.has(key) || shelf?.smart) continue
    if (!shelf && ++added > NEW_SHELVES_MAX) continue
    suggested.set(key, shelf?.name ?? name)
  }
  return { summary: cutSummary(summary), shelves: [...suggested.values()].slice(0, SHELVES_MAX) }
}

/**
 * As many of an article's paragraphs, from its start, as fit in `max` characters. When they fill less than half of it,
 * as before a long list, which is one paragraph here, part of the next one fills the rest.
 */
export function articleText(paragraphs: readonly string[], max: number): string {
  let text = ''
  for (const paragraph of paragraphs) {
    const before = text ? `${text}\n\n` : ''
    if (before.length + paragraph.length > max)
      return text.length >= max / 2 ? text : before + cut(paragraph, max - before.length - 1)
    text = before + paragraph
  }
  return text
}

export interface ArticleInput {
  title: string
  site: string
  language: string
  /** The article's paragraphs, in order. */
  blocks: readonly string[]
  shelves: readonly ShelfChoice[]
}

/** A summary, or why there is none; either way, the tokens spent, for the audit. */
export type SummaryResult = Spent & (ParsedSummary | { error: AskErrorCode })

/**
 * The message for one article, with as much of its text as the model takes: TEXT_MAX characters, or for an endpoint
 * with a small context as much as leaves the whole message within its share.
 */
function messageFor(target: AiTarget, { title, site, language, blocks, shelves }: ArticleInput): string {
  const names = shelves.filter((shelf) => !shelf.smart).map((shelf) => shelf.name)
  const message = (escapedText: string) => articleSummaryMessage({ title, site, language, shelves: names, escapedText })
  const room =
    target.provider === 'compatible'
      ? Math.floor(target.endpoint.contextTokens * ENDPOINT_MESSAGE_SHARE * CHARS_PER_TOKEN) - message('').length
      : TEXT_MAX
  return message(articleText(blocks.map(escaped), Math.min(TEXT_MAX, Math.max(TEXT_MIN, room))))
}

/** Asks the model for one article's summary and shelves, in one call. */
export async function summariseArticle(
  target: AiTarget,
  input: ArticleInput,
  apiKey: string | null,
  options: AiCallOptions = {},
): Promise<SummaryResult> {
  const answer = await askOnce(
    target,
    {
      system: ARTICLE_SUMMARY_PROMPT,
      text: messageFor(target, input),
      schema: { name: 'article_summary', schema: ARTICLE_SUMMARY_SCHEMA },
      maxTokens: 2_000,
    },
    apiKey,
    { ...options, log: 'article summary' },
  )
  if ('error' in answer) return { error: answer.error, inputTokens: 0, outputTokens: 0 }
  const spent = { inputTokens: answer.inputTokens, outputTokens: answer.outputTokens }
  if (answer.text === null) return { error: 'failed', ...spent }
  const parsed = parseSummary(parseStudyAnswer(answer.text), input.shelves)
  return parsed ? { ...parsed, ...spent } : { error: 'bad_format', ...spent }
}

interface ClaimedArticle {
  title: string
  article_url: string
  language: string
  /** The lease as the database wrote it, to the microsecond, which is how this run knows the row is still its own. */
  lease: string
}

/** How a run ended: the article summarised, left to another run or wanting none, or the state it was left in. */
export type SummaryOutcome = 'summarised' | 'not_claimed' | 'failed' | 'no_key' | 'limited'

/**
 * Writes the summary of one article waiting for one, with the model that answers the reader, on their key or endpoint.
 * It claims the row first, so two runs at once make one call, and writes the outcome only while the claim is its own.
 * It takes a unit of the `article-summary` quota, recorded as `article.summarised`, and settles it with the call's
 * tokens or its error. With the reader's filing on, the article then goes on the suggested shelves they have. A run
 * that dies leaves the row waiting, with a lease that runs out.
 */
export async function runSummary(
  db: Pool,
  userId: number,
  bookId: string,
  options: Pick<AiCallOptions, 'fetch'> = {},
): Promise<SummaryOutcome> {
  const [article] = await db<ClaimedArticle[]>`
    update user_books set summary_leased_until = now() + ${LEASE}::interval
    where id = ${bookId} and user_id = ${userId} and article_url is not null and summary_state = 'pending'
      and (summary_leased_until is null or summary_leased_until < now())
    returning title, article_url, language, summary_leased_until::text as lease`
  if (!article) return 'not_claimed'
  const mine = db`id = ${bookId} and summary_state = 'pending' and summary_leased_until = ${article.lease}::timestamptz`
  const stop = async (state: 'failed' | 'no_key' | 'limited') => {
    await db`update user_books set summary_state = ${state}, summary_leased_until = null where ${mine}`
    return state
  }

  const target = await readerAiTarget(db, userId)
  if (!target) return stop('no_key')
  const model = modelOf(target)
  const taken = await take(db, userId, 'article-summary', { detail: { id: bookId, model } })
  if (!taken.ok) return stop('limited')

  const write = async (): Promise<SummaryResult> => {
    const book = await openTextBook(db, userId, privateBookSlug(bookId))
    const blocks = book ? bookText(await book.content()).pages.flatMap((page) => page.blocks) : []
    if (blocks.length === 0) throw new Error('The article has no text')
    const shelves = (await listShelves(db, userId)).map((shelf) => ({ name: shelf.name, smart: isSmartShelf(shelf) }))
    const input = {
      title: article.title,
      site: siteOf(article.article_url),
      language: article.language,
      blocks,
      shelves,
    }
    const signal = AbortSignal.timeout(TIMEOUT_MS)
    return withTargetKey(db, userId, target, (apiKey) =>
      summariseArticle(target, input, apiKey, { ...options, signal }),
    )
  }
  const result = await write().catch((error: unknown): SummaryResult => {
    logError('article summary', error)
    return { error: 'failed', inputTokens: 0, outputTokens: 0 }
  })
  const { inputTokens, outputTokens } = result
  /** The outcome is stored before the audit, and whether or not that can be written: the reader has paid for it. */
  const settle = (outcome: object) =>
    taken.settle(outcome).catch((error: unknown) => logError('article summary audit', error))
  if ('error' in result) {
    await stop('failed')
    await settle({ error: result.error, inputTokens, outputTokens })
    return 'failed'
  }
  const stored = await db`
    update user_books
    set summary = ${result.summary}, summary_model = ${model}, suggested_shelves = ${result.shelves}::text[],
      summary_state = null, summary_leased_until = null
    where ${mine}`
  /** A step of its own, so whatever stops it costs the reader no summary: the shelves stay suggested. */
  if (stored.count > 0)
    await fileSuggested(db, userId, bookId).catch((error: unknown) => logError('article filing', error))
  await settle({ inputTokens, outputTokens })
  return 'summarised'
}

/**
 * Each reader's summaries to be written by this process, as the promise of their last one. They are written one after
 * another, so a batch of articles saved together doesn't crowd a small model of the reader's own, or their key's rate
 * limit. Two processes: safe, as the lease each run takes in Postgres keeps two from writing one article's summary; a
 * reader whose saves reach both has one written by each at a time.
 */
const queues = new Map<number, Promise<void>>()

/** Resolves once every summary scheduled so far is written, so tests can wait for them. */
export async function summariesSettled(): Promise<void> {
  await Promise.all(queues.values())
}

/**
 * Writes an article's summary in this process, after the answer has gone and the reader's earlier ones are done, when
 * it is waiting for one by then; otherwise it does nothing, so it can be called for any book, and again for the same
 * one. Errors are logged, never thrown to the caller.
 */
export function scheduleSummary(userId: number, bookId: string): void {
  const turn = (queues.get(userId) ?? Promise.resolve())
    .then(async () => {
      await runSummary(getDb(), userId, bookId)
    })
    .catch((error: unknown) => logError('article summary', error))
    .finally(() => {
      if (queues.get(userId) === turn) queues.delete(userId)
    })
  queues.set(userId, turn)
}
