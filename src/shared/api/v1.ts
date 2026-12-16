import { z } from 'zod'
import { ARTICLE_URL_PROBLEMS, MAX_ARTICLE_URL_LENGTH, WEB_FETCH_PROBLEMS } from '../articles/contract.ts'
import { privateBookSlug } from '../content/book-slug.ts'
import { HIGHLIGHT_COLORS } from '../highlights/colors.ts'
import { MAX_CONTEXT, MAX_MATCHES } from '../highlights/find-passage.ts'
import { MAX_NOTE, MAX_PASSAGE } from '../highlights/limits.ts'
import { HIGHLIGHT_STYLES } from '../highlights/styles.ts'
import { MAX_TAGS, TAG_MAX } from '../highlights/tags.ts'
import { TITLE_MAX } from '../import/blocks.ts'
import { STROKE_WIDTHS } from '../notes/format.ts'
import { MAX_PRESSURE } from '../notes/limits.ts'
import { HIGHLIGHTER_COLORS, PEN_COLORS } from '../notes/palette.ts'
import { PAGE_TEMPLATES } from '../notes/templates.ts'
import { SHELF_NAME_MAX } from '../shelves/shelves.ts'
import { SMART_AUTHOR_MAX, SMART_KINDS, SMART_STATUSES } from '../shelves/smart-rules.ts'

/**
 * The shapes the public API answers under /api/v1/, and the token endpoints under /api/tokens/, as Zod schemas: the
 * OpenAPI document (`src/server/api/v1/openapi.ts`) is generated from them, and the integration tests parse every
 * answer with them. They are a contract with outside clients: a field may be added, but none is renamed, removed or
 * changed in meaning. A breaking change goes under /api/v2/.
 *
 * Each answer is strict, so a test parsing an answer fails on a field the schema doesn't name: the document can't fall
 * behind the code. The published document drops that strictness, so a client keeps working when a field is added. A
 * request's body stays strict there too: the endpoints refuse a field they don't name.
 */

const time = () => z.iso.datetime().describe('An ISO 8601 time in UTC.')
const link = () => z.url().describe('An absolute link.')
const count = () => z.int().min(0)

/** A list, and the cursor for the next page of it, or null when this is the last. */
export const apiPage = <T extends z.ZodType>(item: T) =>
  z.strictObject({
    items: z.array(item),
    next: z.string().nullable().describe('The cursor for the next page, or null on the last.'),
  })

export type ApiPage<T> = { items: T[]; next: string | null }

/** Where the reader is in a book: the page they see, and when and on which device they were there. */
export const apiPlaceSchema = z.strictObject({
  label: z.string().describe('The page label the reader sees.'),
  chapterTitle: z.string(),
  url: link().describe('Absolute link to that page in the reader.'),
  at: time(),
  device: z.string(),
})

export type ApiPlace = z.infer<typeof apiPlaceSchema>

export const apiBookSchema = z.strictObject({
  book: z
    .string()
    .describe(`The book slug: \`${privateBookSlug('<uuid>')}\` for the reader’s own, the catalogue slug otherwise.`),
  source: z.enum(['mine', 'catalogue']),
  kind: z.enum(['book', 'audiobook', 'article']),
  title: z.string(),
  author: z.string(),
  language: z.string(),
  addedAt: time().nullable().describe('Null for catalogue books.'),
  url: link().describe('Absolute link to the book in Folio.'),
  articleUrl: link().nullable(),
  archivedAt: time()
    .nullable()
    .describe('When the reader archived an article; null for one in their inbox, and for anything but an article.'),
  place: apiPlaceSchema.nullable().describe('Where the reader is, from their reading places.'),
  finishedAt: time()
    .nullable()
    .describe('When the reader last finished the book (the newest finish, after a re-read), or null.'),
  highlights: count(),
  cards: count(),
})

export type ApiBook = z.infer<typeof apiBookSchema>

export const apiChapterSchema = z.strictObject({
  title: z.string(),
  url: link().describe('Absolute link to the chapter’s first page in the reader.'),
})

export type ApiChapter = z.infer<typeof apiChapterSchema>

/** One book, with its chapters in order (none for an audiobook). */
export const apiBookDetailSchema = apiBookSchema.extend({ chapters: z.array(apiChapterSchema) })

export type ApiBookDetail = z.infer<typeof apiBookDetailSchema>

export const apiErrorSchema = z.enum([
  'signed_out',
  'insufficient_scope',
  'not_found',
  'invalid',
  'conflict',
  'duplicate',
  'quota',
  'passage_not_found',
  'passage_ambiguous',
  'unfetchable',
  'no_article',
  'article_too_large',
  'limited',
  'busy',
  'unavailable',
  'failed',
])

export type ApiError = z.infer<typeof apiErrorSchema>

/** A refusal: every error answer has this body, some with more beside the code. */
export const apiErrorBodySchema = z.strictObject({ error: apiErrorSchema })

/** The refusal of a caller over the pacing limit, saying when to try again. */
export const apiLimitedSchema = z.strictObject({
  error: z.literal('limited'),
  retryAt: time().describe('When the next request is allowed, as the Retry-After header says in seconds.'),
})

/** The refusal of something past the most an account may have. */
export const apiQuotaSchema = z.strictObject({
  error: z.literal('quota'),
  scope: z
    .enum(['shelves', 'shelf_books', 'book', 'user', 'articles', 'pictures'])
    .describe(
      'What is full: the account’s shelves, the books on them, a book’s highlights, the account’s highlights, its articles, or its pictures.',
    ),
  max: z.int().min(1).describe('The most there may be.'),
})

/** The refusal of a highlight whose words are in the book more than once, with each place, so one can be picked. */
export const apiPassageAmbiguousSchema = z.strictObject({
  error: z.literal('passage_ambiguous'),
  matches: z
    .array(
      z.strictObject({
        before: z.string().describe('The book’s own words directly before it.'),
        after: z.string().describe('The book’s own words directly after it.'),
        chapterTitle: z.string(),
        label: z.string().describe('The page label the reader sees.'),
        url: link().describe('Absolute link to its page in the reader.'),
      }),
    )
    .describe(
      `Up to ${MAX_MATCHES} places, in the book’s order. Send the highlight again with one’s \`before\` and \`after\` to make it there.`,
    ),
})

/** The refusal of an article's address, which names what is wrong with it. */
export const apiInvalidUrlSchema = z.strictObject({
  error: z.literal('invalid'),
  reason: z.enum(ARTICLE_URL_PROBLEMS).describe('What is wrong with the `url`.'),
})

/** The refusal of an article whose page couldn't be fetched. */
export const apiUnfetchableSchema = z.strictObject({
  error: z.literal('unfetchable'),
  reason: z
    .enum(WEB_FETCH_PROBLEMS)
    .describe('What the page’s site, or Folio, said: `blocked` is an address inside a private network.'),
})

/** The refusal of an article longer than Folio keeps. */
export const apiArticleTooLargeSchema = z.strictObject({
  error: z.literal('article_too_large'),
  max: z.int().min(1).describe('The most bytes an article’s text may be.'),
})

/** A refusal the API's functions answer with, before it is a response. */
export type ApiRefusal =
  | { error: Exclude<ApiError, 'quota' | 'limited' | 'passage_ambiguous' | 'unfetchable' | 'article_too_large'> }
  | z.infer<typeof apiInvalidUrlSchema>
  | z.infer<typeof apiUnfetchableSchema>
  | z.infer<typeof apiArticleTooLargeSchema>
  | z.infer<typeof apiPassageAmbiguousSchema>
  | z.infer<typeof apiQuotaSchema>
  | z.infer<typeof apiLimitedSchema>

export const apiDeletedSchema = z.strictObject({ deleted: z.literal(true) })

export const apiArticleSaveBodySchema = z.strictObject({
  url: z
    .string()
    .describe(`The page’s address, at most ${MAX_ARTICLE_URL_LENGTH} characters: http or https, on the public web.`),
  html: z
    .string()
    .optional()
    .describe(
      'The page’s HTML, at most 5 MB, when you have it already: it is read instead of fetching the page. Send a long page as UTF-8 rather than as `\\u` escapes, which count toward the body’s 6 MB.',
    ),
  title: z
    .string()
    .min(1)
    .optional()
    .describe(`Put in place of the page’s own title. At most ${TITLE_MAX} characters.`),
})

export const apiArticleSavedSchema = z.strictObject({
  article: apiBookSchema,
  picturesLeftOut: count().describe(
    'Pictures the article is saved without: only a JPEG or PNG within Folio’s size is kept, and one that couldn’t be fetched is left out too. 0 for an article already saved.',
  ),
})

export type ApiArticleSaved = z.infer<typeof apiArticleSavedSchema>

export const apiArticleChangeBodySchema = z
  .strictObject({
    archived: z.boolean().optional().describe('`true` archives it, `false` moves it back to the inbox.'),
    read: z.boolean().optional().describe('`true` marks it read, `false` unread.'),
  })
  .describe('At least one of these. What is left out stays as it is.')

/** A smart shelf's rules, as the app keeps them (`SmartRules`). */
export const apiSmartRulesSchema = z
  .strictObject({
    statuses: z
      .array(z.enum(SMART_STATUSES))
      .min(1)
      .optional()
      .describe('Any of these reading statuses, each once; `none` is a book with no status.'),
    kind: z.enum(SMART_KINDS).optional(),
    author: z
      .string()
      .min(1)
      .optional()
      .describe(`Words of the author’s name, at most ${SMART_AUTHOR_MAX} characters; case and accents don’t matter.`),
    rating: z
      .union([z.literal('unrated'), z.literal([1, 2, 3, 4, 5])])
      .optional()
      .describe('`unrated`, or rated at least this many stars.'),
    audio: z.literal(true).optional().describe('Only books with audio.'),
  })
  .describe('Every rule given must hold. No rules at all pick nothing, and a request must give at least one.')

const shelfName = () =>
  z
    .string()
    .min(1)
    .describe(`At most ${SHELF_NAME_MAX} characters. Spaces around it are trimmed. Two shelves can’t share a name.`)

/** A shelf: a manual one holds the books put on it, a smart one those its rules pick now. */
export const apiShelfSchema = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  kind: z.enum(['manual', 'smart']).describe('Fixed when the shelf is made.'),
  books: z
    .array(z.string())
    .describe('Book slugs: what was put on a manual shelf, newest first, or what a smart shelf’s rules pick now.'),
  rules: apiSmartRulesSchema.nullable().describe('A smart shelf’s rules, null for a manual one.'),
})

export type ApiShelf = z.infer<typeof apiShelfSchema>

export const apiShelfCreateBodySchema = z.union([
  z.strictObject({ name: shelfName(), book: z.string().optional().describe('A book to put on it, by its slug.') }),
  z.strictObject({ name: shelfName(), rules: apiSmartRulesSchema }),
])

export const apiShelfChangeBodySchema = z.union([
  z.strictObject({ name: shelfName() }),
  z.strictObject({ rules: apiSmartRulesSchema }),
])

export const apiHighlightSchema = z.strictObject({
  id: z.uuid(),
  book: z.string(),
  bookTitle: z.string(),
  text: z.string(),
  note: z.string().nullable(),
  tags: z.array(z.string()).describe('Its tags, lower case, in the order the reader gave them.'),
  color: z.enum(HIGHLIGHT_COLORS),
  style: z
    .enum(HIGHLIGHT_STYLES)
    .describe('How it is drawn in its colour: a fill behind the text, an underline, or a line through it.'),
  chapterTitle: z.string().nullable(),
  label: z.string().nullable().describe('The page label the reader sees, null when the passage can’t be found.'),
  url: link()
    .nullable()
    .describe('Absolute link to the highlight in the reader, null when the passage can’t be found.'),
  createdAt: time(),
  updatedAt: time(),
})

export type ApiHighlight = z.infer<typeof apiHighlightSchema>

const highlightMarks = {
  color: z.enum(HIGHLIGHT_COLORS).optional(),
  style: z.enum(HIGHLIGHT_STYLES).optional(),
  note: z.string().nullable().optional().describe(`At most ${MAX_NOTE} characters; null or empty for none.`),
  tags: z
    .array(z.string())
    .optional()
    .describe(
      `At most ${MAX_TAGS}, the whole list each time, each one word of at most ${TAG_MAX} characters, with or without its #. Kept in lower case.`,
    ),
}

export const apiHighlightCreateBodySchema = z.strictObject({
  book: z.string().describe('The book’s slug.'),
  text: z
    .string()
    .min(1)
    .describe(
      `The passage’s words, 1 to ${MAX_PASSAGE} characters, all on one page of the book as Folio shows it. Spacing, line breaks, soft hyphens, and the kind of quotes and dashes don’t matter; case does, and the number of a note in the middle of the passage is part of it.`,
    ),
  before: z
    .string()
    .optional()
    .describe(`The words directly before it, at most ${MAX_CONTEXT} characters, when the passage is there twice.`),
  after: z.string().optional().describe(`The words directly after it, at most ${MAX_CONTEXT} characters.`),
  ...highlightMarks,
  id: z
    .uuid()
    .optional()
    .describe('An id of your own, lower case, so that sending the same highlight again can’t make a second.'),
})

export const apiHighlightChangeBodySchema = z
  .strictObject(highlightMarks)
  .describe('At least one of these. What is left out stays as it is.')

/** Where the reader is in one book. */
export const apiProgressSchema = apiPlaceSchema.extend({ book: z.string(), bookTitle: z.string() })

export type ApiProgress = z.infer<typeof apiProgressSchema>

export const apiCardSchema = z.strictObject({
  id: z.uuid(),
  book: z.string(),
  bookTitle: z.string(),
  front: z.string(),
  back: z.string(),
  box: z
    .int()
    .min(0)
    .max(5)
    .describe(
      'The Leitner box the card was in before Folio scheduled cards with FSRS. No longer changed by a review, and 0 for every card made since; kept so v1 readers don’t break. Use `dueAt` for the schedule.',
    ),
  dueAt: time(),
  reviewedAt: time().nullable(),
  createdAt: time(),
  url: link().nullable().describe('Absolute link to the page the card came from, null when it can’t be found.'),
})

export type ApiCard = z.infer<typeof apiCardSchema>

export const apiNoteSchema = z.strictObject({
  id: z.uuid(),
  title: z.string().nullable(),
  revision: z.int().min(1),
  pageCount: count(),
  createdAt: time(),
  updatedAt: time(),
  url: link().describe('Absolute link to the note in Folio.'),
})

export type ApiNote = z.infer<typeof apiNoteSchema>

const points = z
  .array(z.int().min(0))
  .describe(
    `Flat [x, y, pressure, x, y, pressure, …]: x and y are integers in page units, pressure an integer 0–${MAX_PRESSURE}.`,
  )

/** A stroke: a pen in one of its colours, or a highlighter in one of its own. */
export const apiStrokeSchema = z.discriminatedUnion('tool', [
  z.strictObject({ tool: z.literal('pen'), color: z.enum(PEN_COLORS), width: z.enum(STROKE_WIDTHS), points }),
  z.strictObject({
    tool: z.literal('highlighter'),
    color: z.enum(HIGHLIGHTER_COLORS),
    width: z.enum(STROKE_WIDTHS),
    points,
  }),
])

/** One page of a handwritten note. */
export const apiNotePageSchema = z.strictObject({
  version: z.literal(1),
  strokes: z.array(apiStrokeSchema),
  template: z.enum(PAGE_TEMPLATES).describe('The page’s ruling under the ink; "grid" for pages made before templates.'),
})

/** One note with every page, in order. */
export const apiNoteDetailSchema = apiNoteSchema.extend({ pages: z.array(apiNotePageSchema) })

export type ApiNoteDetail = z.infer<typeof apiNoteDetailSchema>

export const apiTokenScopeSchema = z
  .enum(['read', 'write'])
  .describe('`read` reaches the read endpoints; `write` those and the writes too.')

/** An access token as the list shows it: never the token itself. */
export const apiTokenSchema = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  createdAt: time(),
  lastUsedAt: time().nullable(),
  expiresAt: time(),
  scope: apiTokenScopeSchema,
  current: z.boolean().describe('Whether this is the token the request was made with.'),
})

export type ApiToken = z.infer<typeof apiTokenSchema>

export const apiTokenListSchema = z.strictObject({ tokens: z.array(apiTokenSchema) })

/** A token just made: the only answer that holds the token. */
export const apiTokenCreatedSchema = z.strictObject({
  token: z.string().describe('The token, `folio_at_…`. Shown once.'),
  tokenType: z.literal('Bearer'),
  expiresAt: time(),
  id: z.uuid(),
  name: z.string(),
  scope: apiTokenScopeSchema,
})

export const apiTokenRevokedSchema = z.strictObject({ revoked: z.literal(true) })

/** The refusals of the token endpoints, which also refuse a wrong password or code, a password sent without the two-step
 * code its account needs, and an account at its most tokens. */
export const apiTokenErrorSchema = z.enum([
  'invalid',
  'invalid_credentials',
  'code_required',
  'limited',
  'quota',
  'signed_out',
  'not_found',
  'unavailable',
  'failed',
])

export type ApiTokenError = z.infer<typeof apiTokenErrorSchema>

export const apiTokenErrorBodySchema = z.strictObject({ error: apiTokenErrorSchema })

/** The refusal of a new token when the account already has its most. */
export const apiTokenQuotaSchema = z.strictObject({
  error: z.literal('quota'),
  max: z.int().min(1).describe('The most tokens an account may have.'),
})
