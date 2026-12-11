import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { openApiDocument } from '~/server/api/v1/openapi'

/**
 * Every route file under the public API's folders has its path and methods in the OpenAPI document, and the document
 * names no path that has no route, so neither can change without the other (#153).
 */

const FOLDERS = ['src/routes/api/v1', 'src/routes/api/tokens']

interface RouteFile {
  file: string
  path: string
  methods: string[]
}

/** The URL path a TanStack route file serves: `index` is its folder, `$id` a parameter, `[.]` a dot. */
function routePath(file: string): string {
  const path = file
    .replace(/^src\/routes/, '')
    .replace(/\.tsx?$/, '')
    .replace(/\/index$/, '')
    .replaceAll('[.]', '.')
    .replace(/\$(\w+)/g, '{$1}')
  return path === '' ? '/' : path
}

/** The HTTP methods a route file's server handlers answer, lower case as OpenAPI names them. */
function handlerMethods(text: string): string[] {
  return [...text.matchAll(/\b(GET|POST|PUT|PATCH|DELETE):/g)].map((match) => (match[1] ?? '').toLowerCase()).sort()
}

/** What the document and the route files disagree on. */
function routeProblems(routes: readonly RouteFile[], paths: Record<string, Record<string, unknown>>): string[] {
  const problems: string[] = []
  for (const route of routes) {
    const item = paths[route.path]
    if (!item) {
      problems.push(`${route.file}: ${route.path} has no path in the OpenAPI document`)
      continue
    }
    for (const method of route.methods)
      if (!(method in item))
        problems.push(`${route.file}: ${method.toUpperCase()} ${route.path} is not in the document`)
    for (const method of Object.keys(item))
      if (!route.methods.includes(method))
        problems.push(
          `${route.file}: the document has ${method.toUpperCase()} ${route.path}, which the route doesn't answer`,
        )
  }
  const served = new Set(routes.map((route) => route.path))
  for (const path of Object.keys(paths))
    if (!served.has(path)) problems.push(`${path} is in the document but has no route`)
  return problems
}

function routeFiles(): RouteFile[] {
  return FOLDERS.flatMap((folder) =>
    readdirSync(folder, { recursive: true, encoding: 'utf8' })
      .filter((name) => /\.tsx?$/.test(name))
      .map((name) => {
        const file = `${folder}/${name.replaceAll('\\', '/')}`
        return { file, path: routePath(file), methods: handlerMethods(readFileSync(file, 'utf8')) }
      }),
  )
}

describe('routePath and handlerMethods', () => {
  it('turn a route file into the path and methods it serves', () => {
    expect(routePath('src/routes/api/v1/books/index.ts')).toBe('/api/v1/books')
    expect(routePath('src/routes/api/v1/books/$book.ts')).toBe('/api/v1/books/{book}')
    expect(routePath('src/routes/api/v1/openapi[.]json.ts')).toBe('/api/v1/openapi.json')
    expect(handlerMethods('handlers: { POST: () => a, GET: () => b }')).toEqual(['get', 'post'])
  })
})

describe('routeProblems', () => {
  const route = { file: 'src/routes/api/v1/a.ts', path: '/api/v1/a', methods: ['get'] }

  it('names a route the document lacks, a method it lacks or adds, and a path with no route', () => {
    expect(routeProblems([route], {})).toEqual([
      'src/routes/api/v1/a.ts: /api/v1/a has no path in the OpenAPI document',
    ])
    expect(routeProblems([{ ...route, methods: ['get', 'post'] }], { '/api/v1/a': { get: {} } })).toEqual([
      'src/routes/api/v1/a.ts: POST /api/v1/a is not in the document',
    ])
    expect(routeProblems([route], { '/api/v1/a': { get: {}, post: {} }, '/api/v1/b': { get: {} } })).toEqual([
      "src/routes/api/v1/a.ts: the document has POST /api/v1/a, which the route doesn't answer",
      '/api/v1/b is in the document but has no route',
    ])
  })
})

describe('the OpenAPI document', () => {
  it('has a path for every route under /api/v1/ and /api/tokens/, with the same methods', () => {
    const paths = openApiDocument().paths as Record<string, Record<string, unknown>>
    const routes = routeFiles()
    expect(routes.length).toBeGreaterThanOrEqual(10)
    expect(routeProblems(routes, paths)).toEqual([])
  })
})
