import { readdirSync, readFileSync } from 'node:fs'
import { parseSync } from 'vite'
import { describe, expect, it } from 'vitest'

/**
 * Every piece of module-level state in `src/server/` says, in its doc comment, why it is safe with two app processes
 * behind one proxy, or what was changed so it is (#154). State is a top-level `let` or `var`, a top-level `const` the
 * module changes (an assignment to, `++` on, or a mutating call such as `.set()` or `.push()` on it or a property of
 * it), an empty `Map`, `Set`, `WeakMap` or `WeakSet`, a holder on `globalThis`, and what a state-making factory
 * returns. The doc comment just before it, or before the
 * state declared on the lines just above it with no blank line between, has to contain `Two processes:`.
 */

const UNDER = 'src/server'
const MARK = 'Two processes:'
/** Calls that hand back state of their own: a cache, or a set of work in flight. */
const STATE_FACTORIES = new Set(['answerCache', 'afterAnswer', 'oncePerSlug'])
/** An empty one of these at the top of a module is there to be filled, even when a helper fills it. */
const COLLECTIONS = new Set(['Map', 'Set', 'WeakMap', 'WeakSet'])
const MUTATORS = new Set(['set', 'add', 'delete', 'clear', 'push', 'pop', 'shift', 'unshift', 'splice', 'sort'])

interface AstNode {
  type: string
  start: number
  end: number
  [key: string]: unknown
}

const isNode = (value: unknown): value is AstNode =>
  typeof value === 'object' && value !== null && typeof (value as { type?: unknown }).type === 'string'

/** Every node under `node`, itself included. */
function* walk(node: unknown): Generator<AstNode> {
  if (Array.isArray(node)) {
    for (const child of node) yield* walk(child)
    return
  }
  if (!isNode(node)) return
  yield node
  for (const [key, child] of Object.entries(node)) if (key !== 'type') yield* walk(child)
}

/** The name an expression such as `a.b[c].d` starts from, or null. */
function rootName(node: unknown): string | null {
  if (!isNode(node)) return null
  if (node.type === 'Identifier') return String(node.name)
  if (node.type === 'MemberExpression') return rootName(node.object)
  return null
}

/** The top-level names the module changes after declaring them. */
function mutatedNames(program: AstNode): Set<string> {
  const names = new Set<string>()
  for (const node of walk(program)) {
    if (node.type === 'AssignmentExpression' && isNode(node.left) && node.left.type === 'MemberExpression') {
      const name = rootName(node.left)
      if (name) names.add(name)
    }
    if (node.type === 'UpdateExpression' && isNode(node.argument) && node.argument.type === 'MemberExpression') {
      const name = rootName(node.argument)
      if (name) names.add(name)
    }
    if (node.type === 'CallExpression' && isNode(node.callee) && node.callee.type === 'MemberExpression') {
      const property = node.callee.property
      const name = rootName(node.callee.object)
      if (name && isNode(property) && MUTATORS.has(String(property.name))) names.add(name)
    }
  }
  return names
}

/** Whether a top-level declaration holds state, by the rules above. */
function holdsState(text: string, declaration: AstNode, mutated: ReadonlySet<string>): boolean {
  if (declaration.kind !== 'const') return true
  const declarators = Array.isArray(declaration.declarations) ? declaration.declarations : []
  return declarators.some((declarator: unknown) => {
    if (!isNode(declarator)) return false
    const name = isNode(declarator.id) ? String(declarator.id.name) : ''
    const init = declarator.init
    if (mutated.has(name)) return true
    if (!isNode(init)) return false
    if (/\bglobalThis\b/.test(text.slice(init.start, init.end))) return true
    if (init.type === 'NewExpression' && isNode(init.callee) && COLLECTIONS.has(String(init.callee.name)))
      return Array.isArray(init.arguments) && init.arguments.length === 0
    if (init.type === 'CallExpression' && isNode(init.callee) && init.callee.type === 'Identifier')
      return STATE_FACTORIES.has(String(init.callee.name))
    return false
  })
}

/** The module-level state in a source that no `Two processes:` doc comment covers, by line. */
function uncoveredState(file: string, text: string): string[] {
  const { program, comments } = parseSync(file, text, { lang: 'ts' })
  const root = program as unknown as AstNode
  const mutated = mutatedNames(root)
  const body = Array.isArray(root.body) ? (root.body as AstNode[]) : []
  const problems: string[] = []
  let previous: { end: number; covered: boolean } | null = null
  for (const statement of body) {
    const declaration = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement
    if (!isNode(declaration) || declaration.type !== 'VariableDeclaration' || !holdsState(text, declaration, mutated)) {
      previous = null
      continue
    }
    const doc = comments.find((c) => c.end <= statement.start && text.slice(c.end, statement.start).trim() === '')
    const own = doc !== undefined && text.slice(doc.start, doc.end).startsWith('/**')
    const covered: boolean = own
      ? text.slice(doc.start, doc.end).includes(MARK)
      : previous !== null && previous.covered && /^[ \t]*\n[ \t]*$/.test(text.slice(previous.end, statement.start))
    if (!covered) problems.push(`${file}:${text.slice(0, statement.start).split('\n').length}`)
    previous = { end: statement.end, covered }
  }
  return problems
}

function sources(): string[] {
  return readdirSync(UNDER, { recursive: true, encoding: 'utf8' })
    .map((name) => `${UNDER}/${name.replaceAll('\\', '/')}`)
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.d.ts'))
}

describe('uncoveredState', () => {
  it('finds a let, a changed const, a global holder and a factory’s state without the comment', () => {
    const text = [
      'let a = 0',
      'const seen = new Map<string, number>()',
      'const box = { n: 0 }',
      'const filled = new Map()',
      'const holder = globalThis as { x?: number }',
      'const cache = answerCache(1, 2)',
      'const FIXED = new Set([1, 2])',
      'export function f() { a++; seen.set("k", 1); box.n += 1; return FIXED.has(1) }',
    ].join('\n')
    expect(uncoveredState('x.ts', text)).toEqual(['x.ts:1', 'x.ts:2', 'x.ts:3', 'x.ts:4', 'x.ts:5', 'x.ts:6'])
  })

  it('takes the comment just before, or before the state on the lines just above', () => {
    const text = [
      '/** Two processes: safe, as it only caches. */',
      'const seen = new Map<string, number>()',
      'let size = 0',
      '',
      'let lost = 0',
      '/** A cache, without saying why it is safe. */',
      'let other = 0',
      'export function f() { seen.clear(); size = 1; lost = 1; other = 1 }',
    ].join('\n')
    expect(uncoveredState('x.ts', text)).toEqual(['x.ts:5', 'x.ts:7'])
  })
})

describe('the server', () => {
  it('says why each piece of module-level state is safe with two processes', () => {
    expect(sources().flatMap((file) => uncoveredState(file, readFileSync(file, 'utf8')))).toEqual([])
  })
})
