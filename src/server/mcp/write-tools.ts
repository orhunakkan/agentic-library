import '@tanstack/react-start/server-only'
import type { McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'
import {
  type ApiError,
  type ApiRefusal,
  apiArticleSaveBodySchema,
  apiHighlightChangeBodySchema,
  apiHighlightCreateBodySchema,
} from '../../shared/api/v1.ts'
import type { ArticleUrlProblem, WebFetchProblem } from '../../shared/articles/contract.ts'
import { MAX_CONTEXT } from '../../shared/highlights/find-passage.ts'
import { MAX_NOTE, MAX_PASSAGE } from '../../shared/highlights/limits.ts'
import { MAX_TAGS, TAG_MAX } from '../../shared/highlights/tags.ts'
import { parseShelfCreate } from '../../shared/shelves/contract.ts'
import { SHELF_NAME_MAX } from '../../shared/shelves/shelves.ts'
import { isUuid } from '../../shared/uuid.ts'
import { savedArticleData } from '../api/v1/articles.ts'
import { highlightData, parseHighlightChange, parseHighlightCreate } from '../api/v1/highlights.ts'
import { addShelf, putShelfBook } from '../api/v1/shelves.ts'
import { fetchOptions } from '../articles/actions.ts'
import { saveArticleFor } from '../articles/save.ts'
import { recordEvent } from '../audit.ts'
import { changeHighlight, saveHighlight } from '../highlights/write.ts'
import { takePace } from '../pace.ts'
import { bookId, FAILED, guarded, jsonResult, type McpReader, NO_BOOK, retryTime, toolError } from './tool.ts'

/**
 * The tools that change the reader's library. They add and edit, and none deletes a book, a highlight, an article or a
 * shelf, as what an agent reads in a book can steer it. `update_highlight` can still replace or clear a note and tags,
 * and Folio keeps no older ones, which the page that connects an app says.
 */

export const saveHighlightInput = apiHighlightCreateBodySchema.omit({ id: true }).extend({ book: bookId })

const highlightId = z
  .string()
  .refine(isUuid, 'Not a highlight id. Take one from list_highlights.')
  .describe('The highlight’s id, the `id` field from list_highlights.')

export const updateHighlightInput = apiHighlightChangeBodySchema
  .extend({ id: highlightId })
  .refine(({ id: _, ...change }) => Object.values(change).some((value) => value !== undefined), {
    message: 'Give at least one of color, style, note and tags.',
  })

export const saveArticleInput = apiArticleSaveBodySchema.pick({ url: true })

export const createShelfInput = z.strictObject({
  name: z.string().describe(`1 to ${SHELF_NAME_MAX} characters. Two shelves can’t share a name.`),
  book: bookId.optional().describe('A book to put on it, the `book` field from list_books.'),
})

export const setShelfBookInput = z.strictObject({
  shelf: z
    .string()
    .refine(isUuid, 'Not a shelf id. Take one from list_shelves.')
    .describe('The shelf’s id, the `id` field from list_shelves.'),
  book: bookId,
  on: z.boolean().describe('`true` puts the book on the shelf, `false` takes it off.'),
})

const PRIVATE = 'Folio can’t open addresses on a private network.'

const URL_TEXTS: Record<ArticleUrlProblem, string> = {
  empty: 'Give the article’s address.',
  too_long: 'That address is too long.',
  not_url: 'That isn’t a web address. Give one like https://example.com/a-long-read.',
  scheme: 'Only http and https addresses can be saved.',
  port: 'Folio only opens addresses on the usual web ports.',
  credentials: 'Leave the name and password out of the address.',
  private_host: PRIVATE,
  own_site: 'That’s a Folio address, which is in the library already.',
}

const FETCH_TEXTS: Record<WebFetchProblem, string> = {
  blocked: PRIVATE,
  page_not_found: 'That site has no page at that address.',
  refused: 'That site didn’t let Folio in. It may need a sign-in, or block apps like Folio.',
  not_html: 'That address isn’t a web page. The reader can import a PDF or EPUB in Folio.',
  too_large: 'That page is too large to save.',
  too_many_redirects: 'That address redirects too many times.',
  unavailable: 'Folio couldn’t reach that site. Check the address and try again.',
}

type Full = Extract<ApiRefusal, { error: 'quota' }>

/** What is full, as the reader has it. `pictures` counts bytes, which say nothing to an agent. */
function fullText({ scope, max }: Full): string {
  const most = max.toLocaleString('en')
  const texts: Record<Full['scope'], string> = {
    shelves: `The reader has ${most} shelves`,
    shelf_books: `The reader has ${most} books on their shelves`,
    book: `The reader has ${most} highlights in this book`,
    user: `The reader has ${most} highlights`,
    articles: `The reader has ${most} articles`,
    pictures: 'The reader’s pictures take up all the room Folio gives them',
  }
  return `${texts[scope]}, the most there may be. They can delete one in Folio.`
}

/** Each place of words found more than once, with the two fields that pick it, quoted so every space shows. */
function placesText({ matches }: Extract<ApiRefusal, { error: 'passage_ambiguous' }>): string {
  const places = matches.map(
    ({ before, after, chapterTitle, label, url }, i) =>
      `${i + 1}. ${label}, ${chapterTitle}: ${url}\n   before: ${JSON.stringify(before)}, after: ${JSON.stringify(after)}`,
  )
  return [
    'Those words are in the book more than once. Call save_highlight again with the before and after of the one you mean:',
    ...places,
  ].join('\n')
}

/** What a tool says for the refusals whose meaning depends on it. */
type OwnTexts = Partial<Record<ApiError, string>>

const TEXTS: OwnTexts = {
  busy: 'Folio is busy fetching other pages. Try again in a minute.',
  no_article: 'Folio found no article on that page. It may need a sign-in, or be mostly pictures or video.',
  article_too_large: 'That article is longer than Folio keeps.',
  passage_not_found:
    'Those words aren’t together on one page of that book. Give the passage exactly as the book has it, capitals included, and only as much as one page holds. search_book shows a page’s own words.',
}

/** What a refused write means and what to do about it, for an agent to read. */
export function refusalText(refusal: ApiRefusal, own: OwnTexts = {}): string {
  if (refusal.error === 'limited')
    return `That’s as much as Folio takes in an hour. Try again after ${retryTime(new Date(refusal.retryAt))}.`
  if (refusal.error === 'quota') return fullText(refusal)
  if (refusal.error === 'passage_ambiguous') return placesText(refusal)
  if (refusal.error === 'unfetchable') return FETCH_TEXTS[refusal.reason]
  if ('reason' in refusal) return URL_TEXTS[refusal.reason]
  return own[refusal.error] ?? TEXTS[refusal.error] ?? FAILED
}

/** What a write answers: its data, or what its refusal means. No data of the API's has an `error` field. */
const writeResult = (answer: object | ApiRefusal, own: OwnTexts) =>
  'error' in answer ? toolError(refusalText(answer, own)) : jsonResult(answer)

const INVALID: ApiRefusal = { error: 'invalid' }
const NOT_FOUND: ApiRefusal = { error: 'not_found' }

const characters = (count: number) => `${count.toLocaleString('en')} characters`
const MARKS = `a note ${characters(MAX_NOTE)} and ${MAX_TAGS} tags, each one word of ${characters(TAG_MAX)}`

/** A write's hints, all four given: MCP reads a missing `destructiveHint` or `openWorldHint` as true. */
const writes = (hints: { destructiveHint: boolean; idempotentHint: boolean; openWorldHint?: boolean }) => ({
  readOnlyHint: false,
  openWorldHint: false,
  ...hints,
})

/** Adds the write tools to a server whose reader's token or connection may write. */
export function registerWriteTools(server: McpServer, { db, userId, ip, web }: McpReader): void {
  /** Runs a write once it is counted with the public API's writes, and answers its data or what its refusal means. */
  const write = (name: string, own: OwnTexts, work: () => Promise<object | ApiRefusal>) =>
    guarded(name, async () => {
      const retryAt = await takePace(db, 'api-write', String(userId))
      return writeResult(retryAt ? { error: 'limited', retryAt: retryAt.toISOString() } : await work(), own)
    })

  server.registerTool(
    'save_highlight',
    {
      title: 'Save a highlight',
      description:
        'Highlights a passage in one of the reader’s books, found by its words, with a colour, a style, a note and tags when given. The words must be the book’s own, all on one page. Words that are there more than once need the `before` or `after` that tells them apart. A passage already highlighted is answered as it stands and not changed: use update_highlight for that.',
      inputSchema: saveHighlightInput,
      annotations: writes({ destructiveHint: false, idempotentHint: true }),
    },
    (input) =>
      write(
        'save_highlight',
        {
          not_found: NO_BOOK,
          invalid: `A highlight can be at most ${characters(MAX_PASSAGE)}, with ${characters(MAX_CONTEXT)} before and after it, ${MARKS}.`,
        },
        async () => {
          const passage = parseHighlightCreate(input)
          if (!passage) return INVALID
          const saved = await saveHighlight(db, userId, passage)
          return 'error' in saved ? saved : ((await highlightData(db, userId, saved.id)) ?? NOT_FOUND)
        },
      ),
  )

  server.registerTool(
    'update_highlight',
    {
      title: 'Change a highlight',
      description:
        'Changes the colour, style, note or tags of one of the reader’s highlights. What is left out stays as it is. A note or tags given replace the ones there, so read the highlight first to add to them.',
      inputSchema: updateHighlightInput,
      annotations: writes({ destructiveHint: true, idempotentHint: true }),
    },
    ({ id, ...change }) =>
      write(
        'update_highlight',
        {
          not_found: 'No highlight with that id. Take one from list_highlights.',
          invalid: `A highlight can have ${MARKS}.`,
        },
        async () => {
          const parsed = parseHighlightChange(change)
          if (!parsed) return INVALID
          const { intent: _, ...marks } = parsed
          if (!(await changeHighlight(db, userId, id, marks))) return NOT_FOUND
          return (await highlightData(db, userId, id)) ?? NOT_FOUND
        },
      ),
  )

  server.registerTool(
    'save_article',
    {
      title: 'Save an article',
      description:
        'Saves a web page to the reader’s articles in Folio, which fetches it and keeps its text and pictures. The site sees the address, so never put anything of the reader’s in one. An address already saved is answered as it is.',
      inputSchema: saveArticleInput,
      annotations: writes({ destructiveHint: false, idempotentHint: true, openWorldHint: true }),
    },
    (input) =>
      write('save_article', {}, async () => {
        const saved = await saveArticleFor(db, userId, input, { ip, via: 'mcp', web: fetchOptions(web) })
        if (!('error' in saved)) return (await savedArticleData(db, userId, saved)) ?? NOT_FOUND
        /**
         * A site asked for a page has seen its address, which a steered agent can put something in: a save that failed
         * leaves no article to show it, so where it went is recorded.
         */
        if (saved.error !== 'invalid')
          await recordEvent(db, 'article.save_failed', {
            userId,
            ip,
            detail: {
              via: 'mcp',
              host: URL.parse(input.url.trim())?.host ?? null,
              problem: 'reason' in saved ? saved.reason : saved.error,
            },
          })
        return saved
      }),
  )

  server.registerTool(
    'create_shelf',
    {
      title: 'Make a shelf',
      description: 'Makes a shelf to put books on, with a first book on it when one is given.',
      inputSchema: createShelfInput,
      annotations: writes({ destructiveHint: false, idempotentHint: false }),
    },
    (input) =>
      write(
        'create_shelf',
        {
          not_found: NO_BOOK,
          invalid: `A shelf’s name is 1 to ${characters(SHELF_NAME_MAX)}.`,
          duplicate: 'The reader has a shelf with that name already. Its id is in list_shelves.',
        },
        async () => {
          const shelf = parseShelfCreate(input)
          return shelf ? addShelf(db, userId, shelf) : INVALID
        },
      ),
  )

  server.registerTool(
    'set_shelf_book',
    {
      title: 'Put a book on a shelf, or take it off',
      description:
        'Puts one of the reader’s books on one of their shelves, or takes it off, and answers the shelf. The book itself stays in the library either way. Doing the same again changes nothing.',
      inputSchema: setShelfBookInput,
      annotations: writes({ destructiveHint: true, idempotentHint: true }),
    },
    ({ shelf, book, on }) =>
      write(
        'set_shelf_book',
        {
          not_found: 'No shelf or no book with that id. Take them from list_shelves and list_books.',
          invalid: 'That is a smart shelf: its rules pick its books, so none can be put on it or taken off.',
        },
        () => putShelfBook(db, userId, shelf, book, on),
      ),
  )
}
