import { describe, expect, it } from 'vitest'
import { handleOpenApi, openApiDocument } from '~/server/api/v1/openapi'
import { getConfig } from '~/server/config'

type Json = Record<string, unknown>

const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'] as const

const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

const at = (value: unknown, ...keys: string[]): unknown =>
  keys.reduce<unknown>((node, key) => (isRecord(node) ? node[key] : undefined), value)

/** Every `$ref` anywhere in `value`. */
function refsIn(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(refsIn)
  if (!isRecord(value)) return []
  return Object.entries(value).flatMap(([key, child]) =>
    key === '$ref' && typeof child === 'string' ? [child] : refsIn(child),
  )
}

/** Every object schema anywhere in `value` that refuses fields it doesn't name. */
function closedObjects(value: unknown): unknown[] {
  if (Array.isArray(value)) return value.flatMap(closedObjects)
  if (!isRecord(value)) return []
  const own = value.additionalProperties === false ? [value] : []
  return [...own, ...Object.values(value).flatMap(closedObjects)]
}

/**
 * The problems with a document as OpenAPI 3.1, by its structure: the fields the specification requires, operations
 * with responses, parameters with a name, a place and a schema, path parameters required and named in the path, and
 * every `$ref` pointing at something in the document. Not a full validator, which the repo doesn't carry for this.
 */
function openApiProblems(doc: unknown): string[] {
  const problems: string[] = []
  if (typeof at(doc, 'openapi') !== 'string' || !String(at(doc, 'openapi')).startsWith('3.1.'))
    problems.push('openapi is not 3.1.x')
  if (typeof at(doc, 'info', 'title') !== 'string') problems.push('info.title is missing')
  if (typeof at(doc, 'info', 'version') !== 'string') problems.push('info.version is missing')
  const paths = at(doc, 'paths')
  if (!isRecord(paths)) return [...problems, 'paths is missing']
  for (const [path, item] of Object.entries(paths)) {
    if (!path.startsWith('/')) problems.push(`${path} does not start with /`)
    if (!isRecord(item)) {
      problems.push(`${path} is not a path item`)
      continue
    }
    for (const method of METHODS) {
      const operation = item[method]
      if (operation === undefined) continue
      const name = `${method.toUpperCase()} ${path}`
      const responses = at(operation, 'responses')
      if (!isRecord(responses) || Object.keys(responses).length === 0) problems.push(`${name} has no responses`)
      for (const [status, response] of Object.entries(isRecord(responses) ? responses : {})) {
        if (!/^[1-5]\d\d$/.test(status)) problems.push(`${name} answers ${status}`)
        if (!isRecord(response) || (response.$ref === undefined && typeof response.description !== 'string'))
          problems.push(`${name} ${status} has no description`)
      }
      const parameters = at(operation, 'parameters') ?? []
      if (!Array.isArray(parameters)) problems.push(`${name} parameters is not a list`)
      for (const parameter of Array.isArray(parameters) ? parameters : []) {
        const where = at(parameter, 'in')
        const named = at(parameter, 'name')
        if (typeof named !== 'string' || !['query', 'path', 'header', 'cookie'].includes(String(where)))
          problems.push(`${name} has a parameter without a name or place`)
        if (!isRecord(at(parameter, 'schema'))) problems.push(`${name} ${String(named)} has no schema`)
        if (where === 'path' && (at(parameter, 'required') !== true || !path.includes(`{${String(named)}}`)))
          problems.push(`${name} path parameter ${String(named)} is not required and in the path`)
      }
    }
  }
  for (const ref of refsIn(doc)) {
    const target = ref.startsWith('#/') ? at(doc, ...ref.slice(2).split('/')) : undefined
    if (!isRecord(target)) problems.push(`${ref} points at nothing`)
  }
  return problems
}

const doc = openApiDocument()

const operation = (path: string, method: string) => at(doc, 'paths', path, method)

describe('openApiProblems', () => {
  it('finds what a broken document lacks', () => {
    expect(
      openApiProblems({
        openapi: '3.0.3',
        info: { title: 'x' },
        paths: {
          '/a/{id}': {
            get: {
              parameters: [{ name: 'id', in: 'path', schema: {} }],
              responses: { 200: { content: { 'application/json': { schema: { $ref: '#/components/schemas/X' } } } } },
            },
          },
        },
      }),
    ).toEqual([
      'openapi is not 3.1.x',
      'info.version is missing',
      'GET /a/{id} 200 has no description',
      'GET /a/{id} path parameter id is not required and in the path',
      '#/components/schemas/X points at nothing',
    ])
  })
})

describe('openApiDocument', () => {
  it('is a well-formed OpenAPI 3.1 document', () => {
    expect(openApiProblems(doc)).toEqual([])
  })

  it('describes every endpoint of the public API and the token endpoints, and not MCP', () => {
    const paths = at(doc, 'paths')
    const operations = Object.entries(isRecord(paths) ? paths : {}).flatMap(([path, item]) =>
      METHODS.filter((method) => isRecord(item) && item[method] !== undefined).map((m) => `${m.toUpperCase()} ${path}`),
    )
    expect(operations.sort()).toEqual([
      'DELETE /api/v1/articles/{book}',
      'DELETE /api/v1/highlights/{id}',
      'DELETE /api/v1/shelves/{id}',
      'DELETE /api/v1/shelves/{id}/books/{book}',
      'GET /api/tokens',
      'GET /api/v1/books',
      'GET /api/v1/books/{book}',
      'GET /api/v1/cards',
      'GET /api/v1/highlights',
      'GET /api/v1/highlights/{id}',
      'GET /api/v1/notes',
      'GET /api/v1/notes/{id}',
      'GET /api/v1/openapi.json',
      'GET /api/v1/progress',
      'GET /api/v1/shelves',
      'GET /api/v1/shelves/{id}',
      'PATCH /api/v1/articles/{book}',
      'PATCH /api/v1/highlights/{id}',
      'PATCH /api/v1/shelves/{id}',
      'POST /api/tokens',
      'POST /api/tokens/{id}',
      'POST /api/v1/articles',
      'POST /api/v1/highlights',
      'POST /api/v1/shelves',
      'PUT /api/v1/shelves/{id}/books/{book}',
    ])
  })

  it('names the app’s origin as its server', () => {
    expect(at(doc, 'servers')).toEqual([{ url: getConfig().appOrigin }])
  })

  it('takes the query parameters the endpoints read, with their limits', () => {
    const highlights = at(operation('/api/v1/highlights', 'get'), 'parameters')
    expect(Array.isArray(highlights) && highlights.map((p) => at(p, 'name'))).toEqual([
      'book',
      'updatedAfter',
      'cursor',
      'limit',
    ])
    const cards = at(operation('/api/v1/cards', 'get'), 'parameters')
    expect(Array.isArray(cards) && cards.map((p) => at(p, 'name'))).toEqual(['book', 'due', 'cursor', 'limit'])
    const limit = Array.isArray(cards) ? cards.find((p) => at(p, 'name') === 'limit') : undefined
    expect(at(limit, 'schema')).toMatchObject({ type: 'integer', minimum: 1, maximum: 200, default: 100 })
    expect(at(operation('/api/v1/progress', 'get'), 'parameters')).toBeUndefined()
  })

  it('signs in with a bearer token of read or write scope, or the session cookie', () => {
    expect(at(doc, 'components', 'securitySchemes', 'bearer')).toMatchObject({ type: 'http', scheme: 'bearer' })
    expect(at(doc, 'components', 'securitySchemes', 'cookie')).toMatchObject({ type: 'apiKey', in: 'cookie' })
    expect(at(operation('/api/v1/books', 'get'), 'security')).toEqual([{ bearer: ['read'] }, { cookie: [] }])
    expect(at(operation('/api/tokens/{id}', 'post'), 'security')).toEqual([{ bearer: ['read'] }, { cookie: [] }])
    expect(at(operation('/api/tokens', 'post'), 'security')).toEqual([])
    expect(at(operation('/api/v1/openapi.json', 'get'), 'security')).toEqual([])
  })

  it('asks a write token for every change, and counts it against the writes', () => {
    const paths = at(doc, 'paths')
    const changes = Object.entries(isRecord(paths) ? paths : {}).flatMap(([path, item]) =>
      path.startsWith('/api/v1/')
        ? METHODS.filter((method) => method !== 'get' && at(item, method) !== undefined).map(
            (method) => [`${method} ${path}`, at(item, method)] as const,
          )
        : [],
    )
    expect(changes.length).toBeGreaterThan(0)
    for (const [name, change] of changes) {
      expect(at(change, 'security'), name).toEqual([{ bearer: ['write'] }, { cookie: [] }])
      const limited = at(change, 'responses', '429')
      const shared = at(limited, '$ref') === '#/components/responses/WriteLimited'
      const described = shared ? at(doc, 'components', 'responses', 'WriteLimited') : limited
      expect(at(described, 'description'), name).toMatch(/600 writes/)
      expect(at(described, 'headers', 'Retry-After'), name).toBeDefined()
      const takesBody = at(change, 'requestBody') !== undefined
      for (const status of ['413', '415']) expect(at(change, 'responses', status) !== undefined, name).toBe(takesBody)
    }
    expect(at(doc, 'info', 'description')).not.toMatch(/read-only/)
  })

  it('answers 401 with a challenge, 403 insufficient_scope, and 429 limited with Retry-After', () => {
    const books = at(operation('/api/v1/books', 'get'), 'responses')
    expect(at(books, '401', '$ref')).toBe('#/components/responses/SignedOut')
    expect(at(books, '403', '$ref')).toBe('#/components/responses/InsufficientScope')
    expect(at(books, '429', '$ref')).toBe('#/components/responses/Limited')
    const responses = at(doc, 'components', 'responses')
    expect(at(responses, 'SignedOut', 'headers', 'WWW-Authenticate')).toBeTruthy()
    expect(at(responses, 'InsufficientScope', 'headers', 'WWW-Authenticate')).toBeTruthy()
    expect(at(responses, 'Limited', 'headers', 'Retry-After', 'schema')).toEqual({ type: 'integer', minimum: 1 })
    expect(at(responses, 'Limited', 'content', 'application/json', 'schema', '$ref')).toBe(
      '#/components/schemas/ApiLimited',
    )
  })

  it('describes each answer by its schema, open to fields added later, and the request bodies closed', () => {
    const answer = at(operation('/api/v1/books/{book}', 'get'), 'responses', '200', 'content', 'application/json')
    expect(at(answer, 'schema', '$ref')).toBe('#/components/schemas/ApiBookDetail')
    expect(at(doc, 'components', 'schemas', 'ApiBookDetail', 'required')).toContain('chapters')
    const schemas = at(doc, 'components', 'schemas')
    const named = Object.entries(isRecord(schemas) ? schemas : {})
    for (const [name, schema] of named) {
      const options = at(schema, 'anyOf') ?? [schema]
      const closed = name.endsWith('Body') && name !== 'ApiErrorBody' && name !== 'ApiTokenErrorBody'
      expect(closedObjects(schema), name).toHaveLength(closed && Array.isArray(options) ? options.length : 0)
    }
    expect(at(schemas, 'ApiTokenCreateBody', 'additionalProperties')).toBe(false)
  })

  it('names only the refusals each endpoint gives', () => {
    expect(at(operation('/api/v1/books', 'get'), 'responses', '503')).toBeUndefined()
    expect(at(operation('/api/tokens', 'get'), 'responses', '503')).toBeUndefined()
    expect(at(operation('/api/tokens', 'post'), 'responses', '503')).toBeDefined()
    for (const path of ['/api/tokens', '/api/tokens/{id}']) {
      const responses = at(operation(path, 'post'), 'responses')
      expect(Object.keys(isRecord(responses) ? responses : {}), path).toEqual(
        expect.arrayContaining(['403', '413', '415']),
      )
    }
    const forbidden = at(doc, 'components', 'responses', 'InsufficientScope', 'content')
    expect(Object.keys(isRecord(forbidden) ? forbidden : {})).toEqual(['application/json', 'text/plain'])
  })
})

describe('handleOpenApi', () => {
  it('serves the document as public, cacheable JSON, which a viewer on another site may load', async () => {
    const response = handleOpenApi()
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('application/json')
    expect(response.headers.get('cache-control')).toBe('public, max-age=3600')
    expect(response.headers.get('access-control-allow-origin')).toBe('*')
    expect(await response.json()).toEqual(doc)
  })
})
