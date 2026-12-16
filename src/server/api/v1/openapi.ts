import '@tanstack/react-start/server-only'
import { z } from 'zod'
import {
  apiArticleChangeBodySchema,
  apiArticleSaveBodySchema,
  apiArticleSavedSchema,
  apiArticleTooLargeSchema,
  apiBookDetailSchema,
  apiBookSchema,
  apiCardSchema,
  apiChapterSchema,
  apiDeletedSchema,
  apiErrorBodySchema,
  apiErrorSchema,
  apiHighlightChangeBodySchema,
  apiHighlightCreateBodySchema,
  apiHighlightSchema,
  apiInvalidUrlSchema,
  apiLimitedSchema,
  apiNoteDetailSchema,
  apiNotePageSchema,
  apiNoteSchema,
  apiPage,
  apiPassageAmbiguousSchema,
  apiPlaceSchema,
  apiProgressSchema,
  apiQuotaSchema,
  apiShelfChangeBodySchema,
  apiShelfCreateBodySchema,
  apiShelfSchema,
  apiSmartRulesSchema,
  apiStrokeSchema,
  apiTokenCreatedSchema,
  apiTokenErrorBodySchema,
  apiTokenErrorSchema,
  apiTokenListSchema,
  apiTokenQuotaSchema,
  apiTokenRevokedSchema,
  apiTokenSchema,
  apiTokenScopeSchema,
  apiUnfetchableSchema,
} from '../../../shared/api/v1.ts'
import { MAX_PAGE_BYTES } from '../../../shared/articles/contract.ts'
import { MB } from '../../../shared/import/limits.ts'
import { MAX_CREATE_BYTES, MAX_REVOKE_BYTES } from '../../access-tokens/actions.ts'
import {
  CODE_FIELD_MAX,
  DEFAULT_TOKEN_NAME,
  MAX_TOKEN_DAYS,
  PASSWORD_FIELD_MAX,
  TOKEN_NAME_MAX,
  USERNAME_FIELD_MAX,
} from '../../access-tokens/input.ts'
import { MAX_ACCESS_TOKENS } from '../../access-tokens/store.ts'
import { sessionCookieName } from '../../auth.ts'
import { getConfig } from '../../config.ts'
import { API_READ_LIMIT, API_WRITE_LIMIT, ARTICLE_FETCH_LIMIT, ARTICLE_SAVE_LIMIT } from '../../rate-limit.ts'
import { MAX_ARTICLE_BODY_BYTES, MAX_ARTICLE_CHANGE_BYTES } from './articles.ts'
import { MAX_HIGHLIGHT_BYTES } from './highlights.ts'
import { DEFAULT_LIMIT, MAX_LIMIT } from './query.ts'
import { MAX_SHELF_BYTES } from './shelves.ts'

/**
 * The OpenAPI 3.1 document for the public API under /api/v1/ and the token endpoints under /api/tokens/, built from
 * the Zod schemas the code answers with (`src/shared/api/v1.ts`). Served at /api/v1/openapi.json. /api/mcp is left
 * out: MCP describes itself.
 */

type Json = Record<string, unknown>

const tokenCreateBodySchema = z.strictObject({
  username: z.string().max(USERNAME_FIELD_MAX),
  password: z.string().max(PASSWORD_FIELD_MAX),
  code: z
    .string()
    .max(CODE_FIELD_MAX)
    .optional()
    .describe(
      'For an account with two-step sign-in on: the six-digit code its authenticator app shows now, or an unused recovery code. Each works once. Ignored for any other account.',
    ),
  name: z
    .string()
    .min(1)
    .max(TOKEN_NAME_MAX)
    .optional()
    .describe(
      `What the token is for, shown on the account page. Spaces around it are trimmed, and it may hold no control characters. "${DEFAULT_TOKEN_NAME}" when left out.`,
    ),
  expiresInDays: z
    .int()
    .min(1)
    .max(MAX_TOKEN_DAYS)
    .optional()
    .describe(`Its lifetime in days. ${MAX_TOKEN_DAYS} when left out.`),
  scope: apiTokenScopeSchema.optional().describe('`read` when left out.'),
})

const tokenRevokeBodySchema = z.strictObject({ intent: z.literal('revoke') })

/** The schemas the document names, each under `#/components/schemas/<name>`. */
export const OPENAPI_SCHEMAS: Record<string, z.ZodType> = {
  ApiPlace: apiPlaceSchema,
  ApiBook: apiBookSchema,
  ApiBookList: apiPage(apiBookSchema),
  ApiChapter: apiChapterSchema,
  ApiBookDetail: apiBookDetailSchema,
  ApiProgress: apiProgressSchema,
  ApiProgressList: apiPage(apiProgressSchema),
  ApiHighlight: apiHighlightSchema,
  ApiHighlightList: apiPage(apiHighlightSchema),
  ApiHighlightCreateBody: apiHighlightCreateBodySchema,
  ApiHighlightChangeBody: apiHighlightChangeBodySchema,
  ApiCard: apiCardSchema,
  ApiCardList: apiPage(apiCardSchema),
  ApiNote: apiNoteSchema,
  ApiNoteList: apiPage(apiNoteSchema),
  ApiStroke: apiStrokeSchema,
  ApiNotePage: apiNotePageSchema,
  ApiNoteDetail: apiNoteDetailSchema,
  ApiArticleSaveBody: apiArticleSaveBodySchema,
  ApiArticleSaved: apiArticleSavedSchema,
  ApiArticleChangeBody: apiArticleChangeBodySchema,
  ApiSmartRules: apiSmartRulesSchema,
  ApiShelf: apiShelfSchema,
  ApiShelfList: apiPage(apiShelfSchema),
  ApiShelfCreateBody: apiShelfCreateBodySchema,
  ApiShelfChangeBody: apiShelfChangeBodySchema,
  ApiDeleted: apiDeletedSchema,
  ApiError: apiErrorSchema,
  ApiErrorBody: apiErrorBodySchema,
  ApiLimited: apiLimitedSchema,
  ApiQuota: apiQuotaSchema,
  ApiPassageAmbiguous: apiPassageAmbiguousSchema,
  ApiInvalidUrl: apiInvalidUrlSchema,
  ApiUnfetchable: apiUnfetchableSchema,
  ApiArticleTooLarge: apiArticleTooLargeSchema,
  ApiTokenScope: apiTokenScopeSchema,
  ApiToken: apiTokenSchema,
  ApiTokenList: apiTokenListSchema,
  ApiTokenCreateBody: tokenCreateBodySchema,
  ApiTokenCreated: apiTokenCreatedSchema,
  ApiTokenRevokeBody: tokenRevokeBodySchema,
  ApiTokenRevoked: apiTokenRevokedSchema,
  ApiTokenError: apiTokenErrorSchema,
  ApiTokenErrorBody: apiTokenErrorBodySchema,
  ApiTokenQuota: apiTokenQuotaSchema,
}

/** The bodies the endpoints read, which refuse a field they don't name, so the document keeps them closed. */
const REQUEST_BODIES: ReadonlySet<object> = new Set([
  tokenCreateBodySchema,
  tokenRevokeBodySchema,
  apiArticleSaveBodySchema,
  apiArticleChangeBodySchema,
  apiHighlightCreateBodySchema,
  apiHighlightChangeBodySchema,
  ...apiShelfCreateBodySchema.options,
  ...apiShelfChangeBodySchema.options,
])

/**
 * The schemas as JSON Schema, each referring to the others by `$ref`. Answers are left open: the schemas are strict so
 * the tests catch an answer outgrowing them, but a client should keep working when a field is added. A `format` stands
 * for the pattern Zod also writes, which only repeats it, and a whole number's bounds are left out when they are only
 * JavaScript's safe integers.
 */
function componentSchemas(): Json {
  const registry = z.registry<{ id: string }>()
  for (const [id, schema] of Object.entries(OPENAPI_SCHEMAS)) registry.add(schema, { id })
  const { schemas } = z.toJSONSchema(registry, {
    uri: (id) => `#/components/schemas/${id}`,
    override: ({ zodSchema, jsonSchema }) => {
      if (jsonSchema.additionalProperties === false && !REQUEST_BODIES.has(zodSchema))
        delete jsonSchema.additionalProperties
      if (typeof jsonSchema.format === 'string') delete jsonSchema.pattern
      if (jsonSchema.maximum === Number.MAX_SAFE_INTEGER) delete jsonSchema.maximum
      if (jsonSchema.minimum === Number.MIN_SAFE_INTEGER) delete jsonSchema.minimum
    },
  })
  return Object.fromEntries(Object.entries(schemas).map(([id, { $schema: _, $id: __, ...schema }]) => [id, schema]))
}

const ref = (kind: 'schemas' | 'responses', name: string) => ({ $ref: `#/components/${kind}/${name}` })

const json = (schema: string) => ({ 'application/json': { schema: ref('schemas', schema) } })

const answer = (description: string, schema: string) => ({ description, content: json(schema) })

/** An answer whose body is any one of `schemas`, as a refusal whose code decides what else it says. */
const anyAnswer = (description: string, schemas: readonly string[]) => ({
  description,
  content: { 'application/json': { schema: { anyOf: schemas.map((name) => ref('schemas', name)) } } },
})

const CHALLENGE = {
  description: '`Bearer`, with `error="invalid_token"` when a token was sent but has ended or was never made.',
  schema: { type: 'string' },
}

const PLAIN_FORBIDDEN = { schema: { type: 'string', const: 'Forbidden' } }

const limited = (description: string, what: 'read' | 'write') => ({
  ...answer(description, 'ApiLimited'),
  headers: {
    'Retry-After': {
      description: `Seconds until the next ${what} is allowed.`,
      schema: { type: 'integer', minimum: 1 },
    },
  },
})

const RESPONSES = {
  Invalid: answer(
    'A query parameter the endpoint doesn’t take, a parameter given twice, or a bad value: `invalid`.',
    'ApiErrorBody',
  ),
  SignedOut: {
    ...answer('No token or session, or a token that has ended: `signed_out`.', 'ApiErrorBody'),
    headers: { 'WWW-Authenticate': CHALLENGE },
  },
  InsufficientScope: {
    description:
      'A token whose scope doesn’t cover the endpoint: `insufficient_scope`, as JSON. Or a request from another site’s page (an `Origin` other than Folio’s): `Forbidden`, as plain text.',
    content: { ...json('ApiErrorBody'), 'text/plain': PLAIN_FORBIDDEN },
    headers: {
      'WWW-Authenticate': {
        description: '`Bearer error="insufficient_scope", scope="<the scope needed>"`.',
        schema: { type: 'string' },
      },
    },
  },
  NotFound: answer('Not the caller’s, or not there: `not_found`.', 'ApiErrorBody'),
  Limited: limited(
    `Over the pacing limit of ${API_READ_LIMIT.max} reads an hour per account, by token and cookie together: \`limited\`.`,
    'read',
  ),
  WriteLimited: limited(
    `Over the pacing limit of ${API_WRITE_LIMIT.max} writes an hour per account, by token and cookie together, counted apart from reads: \`limited\`.`,
    'write',
  ),
  NotJson: answer('A body that isn’t `application/json`: `invalid`.', 'ApiErrorBody'),
  Failed: answer('The server failed: `failed`.', 'ApiErrorBody'),
}

/** Every read takes a token of `read` scope or more, or the session cookie. */
const READ_SECURITY = [{ bearer: ['read'] }, { cookie: [] }]

/** Every write takes a token of `write` scope, or the session cookie from Folio’s own pages. */
const WRITE_SECURITY = [{ bearer: ['write'] }, { cookie: [] }]

const query = (name: string, description: string, schema: Json) => ({ name, in: 'query', description, schema })

const path = (name: string, description: string, schema: Json = { type: 'string' }) => ({
  name,
  in: 'path',
  required: true,
  description,
  schema,
})

const BOOK_QUERY = query('book', 'Only those in this book, by its slug.', { type: 'string' })
const CURSOR_QUERY = query('cursor', 'The `next` of the page before.', { type: 'string' })
const LIMIT_QUERY = query('limit', `How many to answer, 1 to ${MAX_LIMIT}.`, {
  type: 'integer',
  minimum: 1,
  maximum: MAX_LIMIT,
  default: DEFAULT_LIMIT,
})

/** One read: its answer, then the refusals every read shares, and the ones it adds. */
function read(
  operationId: string,
  summary: string,
  list: string,
  extra: { parameters?: Json[]; invalid?: boolean; notFound?: boolean } = {},
): Json {
  return {
    operationId,
    summary,
    security: READ_SECURITY,
    ...(extra.parameters ? { parameters: extra.parameters } : {}),
    responses: {
      200: answer(summary, list),
      ...(extra.invalid ? { 400: ref('responses', 'Invalid') } : {}),
      401: ref('responses', 'SignedOut'),
      403: ref('responses', 'InsufficientScope'),
      ...(extra.notFound ? { 404: ref('responses', 'NotFound') } : {}),
      429: ref('responses', 'Limited'),
      500: ref('responses', 'Failed'),
    },
  }
}

interface WriteSpec {
  parameters?: Json[]
  /** The schema of its body and the most bytes it may be; left out for a write that takes none. */
  body?: { schema: string; maxBytes: number; invalid: string }
  /** What it answers, by status. */
  answers: Record<number, Json>
  /** The refusals it adds to those every write shares, by status. */
  refusals?: Record<number, Json>
}

/** One write: its body and answers, then the refusals every write shares, and the ones it adds. */
function write(operationId: string, summary: string, { parameters, body, answers, refusals }: WriteSpec): Json {
  return {
    operationId,
    summary,
    security: WRITE_SECURITY,
    ...(parameters ? { parameters } : {}),
    ...(body ? { requestBody: { required: true, content: json(body.schema) } } : {}),
    responses: {
      ...answers,
      ...(body
        ? {
            400: answer(`${body.invalid}: \`invalid\`.`, 'ApiErrorBody'),
            413: answer(`A body over ${body.maxBytes / 1024} KB: \`invalid\`.`, 'ApiErrorBody'),
            415: ref('responses', 'NotJson'),
          }
        : {}),
      401: ref('responses', 'SignedOut'),
      403: ref('responses', 'InsufficientScope'),
      429: ref('responses', 'WriteLimited'),
      500: ref('responses', 'Failed'),
      ...refusals,
    },
  }
}

const HIGHLIGHT_PATH = path('id', 'The highlight’s id.', { type: 'string', format: 'uuid' })

const ARTICLE_PATH = path('book', 'The article’s book slug.')

const SHELF_PATH = path('id', 'The shelf’s id.', { type: 'string', format: 'uuid' })

const SHELF_BOOK_WRITE = {
  parameters: [SHELF_PATH, path('book', 'The book’s slug.')],
  answers: { 200: answer('The shelf as it is now.', 'ApiShelf') },
}

const NOT_FOUND = ref('responses', 'NotFound')

const SMART_SHELF = answer('A smart shelf, which its rules fill: `invalid`.', 'ApiErrorBody')

const tokenRefusal = (description: string) => answer(description, 'ApiTokenErrorBody')

/** A body over `max`, or one that isn't JSON. */
const bodyRefusals = (max: string) => ({
  413: tokenRefusal(`A body over ${max}: \`invalid\`.`),
  415: tokenRefusal('A body that isn’t `application/json`: `invalid`.'),
})

function paths(): Json {
  return {
    '/api/v1/books': {
      get: read(
        'listBooks',
        'The reader’s own books, audiobooks and articles, newest first, then the library’s books they haven’t removed, each with where they are, when they finished it, and its highlight and card counts. Not paged: `next` is always null.',
        'ApiBookList',
      ),
    },
    '/api/v1/books/{book}': {
      get: read('getBook', 'One book, with its chapters in order (none for an audiobook).', 'ApiBookDetail', {
        parameters: [path('book', 'The book’s slug.')],
        notFound: true,
      }),
    },
    '/api/v1/progress': {
      get: read(
        'listProgress',
        'Where the reader is in each book, newest first, up to 50. Not paged: `next` is always null.',
        'ApiProgressList',
        { invalid: true },
      ),
    },
    '/api/v1/highlights': {
      get: read(
        'listHighlights',
        'The reader’s highlights with their notes, tags, colours and styles, oldest change first.',
        'ApiHighlightList',
        {
          parameters: [
            BOOK_QUERY,
            query('updatedAfter', 'Only those changed after this time, an ISO 8601 time with its offset.', {
              type: 'string',
              format: 'date-time',
            }),
            CURSOR_QUERY,
            LIMIT_QUERY,
          ],
          invalid: true,
        },
      ),
      post: write(
        'createHighlight',
        'Makes a highlight from a book and the passage’s words, kept in the book’s own wording. Sent again, it answers the one already made.',
        {
          body: {
            schema: 'ApiHighlightCreateBody',
            maxBytes: MAX_HIGHLIGHT_BYTES,
            invalid: 'A value that can’t be used, or a field the body doesn’t take',
          },
          answers: {
            200: answer(
              'A highlight already there, as it stands: the one with the `id` sent, or without an `id` the one at exactly the same place.',
              'ApiHighlight',
            ),
            201: answer('The new highlight.', 'ApiHighlight'),
          },
          refusals: {
            404: answer('A book that isn’t the caller’s, isn’t there or has no text: `not_found`.', 'ApiErrorBody'),
            409: anyAnswer(
              'Words the book has more than once: `passage_ambiguous`, with each place. The most highlights a book or an account may have: `quota`. An `id` another highlight has: `conflict`.',
              ['ApiPassageAmbiguous', 'ApiQuota', 'ApiErrorBody'],
            ),
            422: answer('Words the book doesn’t have on one page: `passage_not_found`.', 'ApiErrorBody'),
          },
        },
      ),
    },
    '/api/v1/highlights/{id}': {
      get: read('getHighlight', 'One highlight, as the list answers it.', 'ApiHighlight', {
        parameters: [HIGHLIGHT_PATH],
        notFound: true,
      }),
      patch: write('changeHighlight', 'Changes a highlight’s colour, style, note or tags.', {
        parameters: [HIGHLIGHT_PATH],
        body: {
          schema: 'ApiHighlightChangeBody',
          maxBytes: MAX_HIGHLIGHT_BYTES,
          invalid: 'No change, a value that can’t be used, or a field the body doesn’t take',
        },
        answers: { 200: answer('The highlight as it is now.', 'ApiHighlight') },
        refusals: { 404: NOT_FOUND },
      }),
      delete: write('deleteHighlight', 'Deletes a highlight, with its note and tags.', {
        parameters: [HIGHLIGHT_PATH],
        answers: { 200: answer('The highlight is deleted.', 'ApiDeleted') },
        refusals: { 404: NOT_FOUND },
      }),
    },
    '/api/v1/cards': {
      get: read('listCards', 'The reader’s flashcards, oldest first.', 'ApiCardList', {
        parameters: [
          BOOK_QUERY,
          query('due', '`true` for only the cards due now.', {
            type: 'string',
            enum: ['true', 'false'],
            default: 'false',
          }),
          CURSOR_QUERY,
          LIMIT_QUERY,
        ],
        invalid: true,
      }),
    },
    '/api/v1/notes': {
      get: read(
        'listNotes',
        'The reader’s handwritten notes, newest change first, without their pages. Not paged: `next` is always null.',
        'ApiNoteList',
        { invalid: true },
      ),
    },
    '/api/v1/notes/{id}': {
      get: read('getNote', 'One note, with its pages of strokes in order.', 'ApiNoteDetail', {
        parameters: [path('id', 'The note’s id.', { type: 'string', format: 'uuid' })],
        notFound: true,
      }),
    },
    '/api/v1/articles': {
      post: write(
        'saveArticle',
        'Saves a web page as an article, from its address or from HTML you send. An address already saved is answered as it is, so this is safe to repeat.',
        {
          body: {
            schema: 'ApiArticleSaveBody',
            maxBytes: MAX_ARTICLE_BODY_BYTES,
            invalid: 'A value that can’t be used, or a field the body doesn’t take',
          },
          answers: {
            200: answer('The article already saved from that address, as it is.', 'ApiArticleSaved'),
            201: answer('The new article.', 'ApiArticleSaved'),
          },
          refusals: {
            400: anyAnswer(
              'An address Folio can’t save from: `invalid`, with the reason. Or another value that can’t be used, or a field the body doesn’t take: `invalid` alone.',
              ['ApiInvalidUrl', 'ApiErrorBody'],
            ),
            409: answer('The most articles, or pictures, an account may have: `quota`.', 'ApiQuota'),
            413: anyAnswer(
              `An article longer than Folio keeps: \`article_too_large\`. Or a body over ${MAX_ARTICLE_BODY_BYTES / MB} MB, or \`html\` over ${MAX_PAGE_BYTES / MB} MB: \`invalid\`.`,
              ['ApiArticleTooLarge', 'ApiErrorBody'],
            ),
            422: anyAnswer(
              'A page that couldn’t be fetched: `unfetchable`, with the reason. A page with no article to read: `no_article`.',
              ['ApiUnfetchable', 'ApiErrorBody'],
            ),
            429: limited(
              `Over the limit of ${API_WRITE_LIMIT.max} writes, ${ARTICLE_FETCH_LIMIT.max} pages read or ${ARTICLE_SAVE_LIMIT.max} articles saved an hour per account, the last two counted with the app’s own: \`limited\`.`,
              'write',
            ),
            503: answer('The server is reading as many pages as it can: `busy`. Try again shortly.', 'ApiErrorBody'),
          },
        },
      ),
    },
    '/api/v1/articles/{book}': {
      patch: write('changeArticle', 'Archives an article or moves it back to the inbox, and marks it read or unread.', {
        parameters: [ARTICLE_PATH],
        body: {
          schema: 'ApiArticleChangeBody',
          maxBytes: MAX_ARTICLE_CHANGE_BYTES,
          invalid: 'No change, a value that isn’t true or false, or a field the body doesn’t take',
        },
        answers: { 200: answer('The article as it is now.', 'ApiBook') },
        refusals: { 404: NOT_FOUND },
      }),
      delete: write('deleteArticle', 'Deletes an article, with its highlights, cards and reading place.', {
        parameters: [ARTICLE_PATH],
        answers: { 200: answer('The article is deleted.', 'ApiDeleted') },
        refusals: { 404: NOT_FOUND },
      }),
    },
    '/api/v1/shelves': {
      get: read(
        'listShelves',
        'The reader’s shelves by name, each with its books. Not paged: `next` is always null.',
        'ApiShelfList',
      ),
      post: write('createShelf', 'Makes a manual shelf, with a book on it when one is named, or a smart one.', {
        body: {
          schema: 'ApiShelfCreateBody',
          maxBytes: MAX_SHELF_BYTES,
          invalid: 'A name or rules that can’t be used, or a field the body doesn’t take',
        },
        answers: { 201: answer('The new shelf.', 'ApiShelf') },
        refusals: {
          404: NOT_FOUND,
          409: anyAnswer(
            'A name another shelf has: `duplicate`. Or the most shelves, or books on shelves, an account may have: `quota`.',
            ['ApiErrorBody', 'ApiQuota'],
          ),
        },
      }),
    },
    '/api/v1/shelves/{id}': {
      get: read('getShelf', 'One shelf, with its books.', 'ApiShelf', { parameters: [SHELF_PATH], notFound: true }),
      patch: write('changeShelf', 'Renames a shelf, or gives a smart shelf other rules.', {
        parameters: [SHELF_PATH],
        body: {
          schema: 'ApiShelfChangeBody',
          maxBytes: MAX_SHELF_BYTES,
          invalid: 'A name or rules that can’t be used, rules for a manual shelf, or a field the body doesn’t take',
        },
        answers: { 200: answer('The shelf as it is now.', 'ApiShelf') },
        refusals: {
          404: NOT_FOUND,
          409: answer('A name another shelf has: `duplicate`.', 'ApiErrorBody'),
        },
      }),
      delete: write('deleteShelf', 'Deletes a shelf. The books on it stay in the library.', {
        parameters: [SHELF_PATH],
        answers: { 200: answer('The shelf is deleted.', 'ApiDeleted') },
        refusals: { 404: NOT_FOUND },
      }),
    },
    '/api/v1/shelves/{id}/books/{book}': {
      put: write('putShelfBook', 'Puts a book on a manual shelf. A book already there stays, once.', {
        ...SHELF_BOOK_WRITE,
        refusals: {
          400: SMART_SHELF,
          404: NOT_FOUND,
          409: answer('The most books an account may have on its shelves: `quota`.', 'ApiQuota'),
        },
      }),
      delete: write('removeShelfBook', 'Takes a book off a manual shelf. One that isn’t there changes nothing.', {
        ...SHELF_BOOK_WRITE,
        refusals: { 400: SMART_SHELF, 404: NOT_FOUND },
      }),
    },
    '/api/v1/openapi.json': {
      get: {
        operationId: 'getOpenApi',
        summary: 'This document. Public, as it holds no one’s data.',
        security: [],
        responses: {
          200: { description: 'This document.', content: { 'application/json': { schema: { type: 'object' } } } },
        },
      },
    },
    '/api/tokens': {
      get: {
        operationId: 'listTokens',
        summary: 'The account’s access tokens, never the tokens themselves.',
        security: READ_SECURITY,
        responses: {
          200: answer('The tokens.', 'ApiTokenList'),
          401: ref('responses', 'SignedOut'),
          500: ref('responses', 'Failed'),
        },
      },
      post: {
        operationId: 'createToken',
        summary: 'Makes an access token with the account’s username and password. The token is in this answer only.',
        security: [],
        requestBody: { required: true, content: json('ApiTokenCreateBody') },
        responses: {
          201: answer('The new token.', 'ApiTokenCreated'),
          400: tokenRefusal('A body that isn’t the fields above: `invalid`.'),
          401: tokenRefusal(
            'A wrong username, password or two-step code: `invalid_credentials`. The right password without the code the account needs: `code_required`.',
          ),
          403: {
            description:
              'A request from another site’s page (an `Origin` other than Folio’s): `Forbidden`, as plain text.',
            content: { 'text/plain': PLAIN_FORBIDDEN },
          },
          409: answer(`The account already has ${MAX_ACCESS_TOKENS} tokens: \`quota\`.`, 'ApiTokenQuota'),
          ...bodyRefusals(`${MAX_CREATE_BYTES / 1024} KB`),
          429: tokenRefusal('Too many failed sign-ins from this address: `limited`.'),
          500: tokenRefusal('The server failed: `failed`.'),
          503: tokenRefusal('The server has no database: `unavailable`.'),
        },
      },
    },
    '/api/tokens/{id}': {
      post: {
        operationId: 'revokeToken',
        summary:
          'Revokes a token. A token may revoke itself (`current`) on read scope; revoking another of the account’s tokens needs write.',
        security: READ_SECURITY,
        parameters: [path('id', 'The token’s id, or `current` for the token the request is made with.')],
        requestBody: { required: true, content: json('ApiTokenRevokeBody') },
        responses: {
          200: answer('The token is revoked.', 'ApiTokenRevoked'),
          400: tokenRefusal('A body other than `{"intent":"revoke"}`: `invalid`.'),
          401: ref('responses', 'SignedOut'),
          403: ref('responses', 'InsufficientScope'),
          404: tokenRefusal('Not one of the account’s tokens: `not_found`.'),
          ...bodyRefusals(`${MAX_REVOKE_BYTES / 1024} KB`),
          500: ref('responses', 'Failed'),
        },
      },
    },
  }
}

export function openApiDocument(): Json {
  const { appOrigin } = getConfig()
  return {
    openapi: '3.1.1',
    info: {
      title: 'Folio API',
      version: '1',
      description:
        'A JSON API for one account: the books, reading progress, highlights, shelves, handwritten notes and flashcards of whoever the token belongs to. A token of `read` scope reads them; one of `write` scope also makes, changes and deletes highlights, articles and shelves. Links in answers are absolute. Fields may be added to an answer, but none is renamed, removed or given a new meaning; a breaking change gets /api/v2/.',
    },
    servers: [{ url: appOrigin }],
    paths: paths(),
    components: {
      schemas: componentSchemas(),
      responses: RESPONSES,
      securitySchemes: {
        bearer: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'folio_at_…',
          description:
            'An access token, made on the account page or with `POST /api/tokens`. Its scope is `read` (reads, and revoking itself) or `write` (those, and changes).',
        },
        cookie: {
          type: 'apiKey',
          in: 'cookie',
          name: sessionCookieName(),
          description:
            'The session cookie of a browser signed in to Folio, which reaches everything a write token does.',
        },
      },
    },
  }
}

/**
 * The document, public and cacheable: it describes the API and holds no one’s data. Any site may read it, so an
 * OpenAPI viewer in the browser can load it by its address.
 */
export function handleOpenApi(): Response {
  return Response.json(openApiDocument(), {
    headers: { 'cache-control': 'public, max-age=3600', 'access-control-allow-origin': '*' },
  })
}
