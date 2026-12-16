import '@tanstack/react-start/server-only'
import { z } from 'zod'
import {
  apiBookDetailSchema,
  apiBookSchema,
  apiCardSchema,
  apiChapterSchema,
  apiErrorBodySchema,
  apiErrorSchema,
  apiHighlightSchema,
  apiLimitedSchema,
  apiNoteDetailSchema,
  apiNotePageSchema,
  apiNoteSchema,
  apiPage,
  apiPlaceSchema,
  apiProgressSchema,
  apiStrokeSchema,
  apiTokenCreatedSchema,
  apiTokenErrorBodySchema,
  apiTokenErrorSchema,
  apiTokenListSchema,
  apiTokenQuotaSchema,
  apiTokenRevokedSchema,
  apiTokenSchema,
  apiTokenScopeSchema,
} from '../../../shared/api/v1.ts'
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
import { API_READ_LIMIT } from '../../rate-limit.ts'
import { DEFAULT_LIMIT, MAX_LIMIT } from './query.ts'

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
  ApiCard: apiCardSchema,
  ApiCardList: apiPage(apiCardSchema),
  ApiNote: apiNoteSchema,
  ApiNoteList: apiPage(apiNoteSchema),
  ApiStroke: apiStrokeSchema,
  ApiNotePage: apiNotePageSchema,
  ApiNoteDetail: apiNoteDetailSchema,
  ApiError: apiErrorSchema,
  ApiErrorBody: apiErrorBodySchema,
  ApiLimited: apiLimitedSchema,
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
const REQUEST_BODIES: ReadonlySet<object> = new Set([tokenCreateBodySchema, tokenRevokeBodySchema])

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

const CHALLENGE = {
  description: '`Bearer`, with `error="invalid_token"` when a token was sent but has ended or was never made.',
  schema: { type: 'string' },
}

const PLAIN_FORBIDDEN = { schema: { type: 'string', const: 'Forbidden' } }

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
  Limited: {
    ...answer(
      `Over the pacing limit of ${API_READ_LIMIT.max} reads an hour per account, by token and cookie together: \`limited\`.`,
      'ApiLimited',
    ),
    headers: {
      'Retry-After': {
        description: 'Seconds until the next read is allowed.',
        schema: { type: 'integer', minimum: 1 },
      },
    },
  },
  Failed: answer('The server failed: `failed`.', 'ApiErrorBody'),
}

/** Every read takes a token of `read` scope or more, or the session cookie. */
const READ_SECURITY = [{ bearer: ['read'] }, { cookie: [] }]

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
        'A read-only JSON API for one account: the books, reading progress, highlights, handwritten notes and flashcards of whoever the token belongs to. Links in answers are absolute. Fields may be added to an answer, but none is renamed, removed or given a new meaning; a breaking change gets /api/v2/.',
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
