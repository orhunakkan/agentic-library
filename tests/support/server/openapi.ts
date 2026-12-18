import { expect } from 'vitest'
import { OPENAPI_SCHEMAS, openApiDocument } from '~/server/api/v1/openapi'

/** Checks an answer of the public API against the OpenAPI document, which is how a test knows the two agree. */

const doc = openApiDocument()

/** The value at `keys` inside `value`, or undefined when a step of the way isn't an object. */
export const at = (value: unknown, ...keys: string[]): unknown =>
  keys.reduce<unknown>(
    (node, key) => (typeof node === 'object' && node !== null ? (node as Record<string, unknown>)[key] : undefined),
    value,
  )

/** The node a `$ref` points at, or the node itself when it isn't one. */
const resolved = (node: unknown): unknown => {
  const ref = at(node, '$ref')
  return typeof ref === 'string' ? at(doc, ...ref.slice(2).split('/')) : node
}

/** The schemas the document names for `content`: one, or any of several. */
function schemasOf(content: unknown): string[] {
  const schema = at(content, 'application/json', 'schema')
  const options = at(schema, 'anyOf')
  return (Array.isArray(options) ? options : [schema]).flatMap((option) => {
    const ref = at(option, '$ref')
    return typeof ref === 'string' ? [ref.split('/').at(-1) ?? ''] : []
  })
}

/**
 * Parses `response`'s body with the schema the document names for its path, method and status. The schemas are strict,
 * so an answer with a field the document lacks fails, as does one missing a field the document promises.
 */
export async function parsed(
  path: string,
  method: 'get' | 'post' | 'put' | 'patch' | 'delete',
  response: Response,
): Promise<unknown> {
  const body: unknown = await response.json()
  const where = `${method} ${path} ${response.status} ${JSON.stringify(body)}`
  const described = resolved(at(doc, 'paths', path, method, 'responses', String(response.status)))
  const names = schemasOf(at(described, 'content'))
  expect(names.length, `${where}: the document names no schema`).toBeGreaterThan(0)
  const matching = names.find((name) => OPENAPI_SCHEMAS[name]?.safeParse(body).success)
  expect(matching, `${where}: not ${names.join(' or ')}`).toBeDefined()
  return body
}

/** A response's status, and its body as `parsed` checks it. */
export async function parsedAnswer(
  path: string,
  method: Parameters<typeof parsed>[1],
  response: Response,
): Promise<readonly [number, unknown]> {
  return [response.status, await parsed(path, method, response)]
}
