import { readdirSync, readFileSync } from 'node:fs'
import { parse } from '@babel/parser'
import { describe, expect, it } from 'vitest'

/**
 * Text a reader meets in the app's pages is marked for translation: JSX text sits inside `<Trans>`, and an
 * `aria-label`, `title`, `alt`, `placeholder` or `label` is a translated string, not a literal. Words of two or more
 * Latin letters left unmarked fail here, so they can't slip past the translators. A few are the same in every language,
 * each listed with why.
 */

const UNDER = ['src/client', 'src/routes']
const ATTRIBUTES = new Set(['aria-label', 'title', 'alt', 'placeholder', 'label'])
const WORD = /[A-Za-z]{2,}/

/** Text that stays as it is in every language, by file, and why. */
const ALLOWED: { file: string; text: string; why: string }[] = [
  { file: 'src/client/features/book-details/PrivateBookPage.tsx', text: 'KOReader', why: 'a product name' },
  { file: 'src/client/features/home/HomeFooter.tsx', text: '© 2026 Orhun Akkan', why: 'the copyright line' },
  { file: 'src/client/features/home/ReaderPreview.tsx', text: 'Aa', why: 'a sample of the type, not a word' },
  { file: 'src/client/features/home/previews-shelf.tsx', text: 'Aa', why: 'a sample of the type, not a word' },
  { file: 'src/client/features/read-aloud/VoiceMenu.tsx', text: 'ElevenLabs', why: 'a product name' },
  { file: 'src/client/features/read-aloud/VoiceMenu.tsx', text: 'OpenAI', why: 'a product name' },
  { file: 'src/routes/signup.tsx', text: 'Website', why: 'the hidden field that catches bots, which no reader sees' },
  { file: 'src/routes/account/api-keys.tsx', text: 'https://openrouter.ai/api/v1', why: 'an example URL' },
  { file: 'src/routes/account/api-keys.tsx', text: 'llama3.3', why: 'an example model name' },
  { file: 'src/routes/account/api-keys.tsx', text: 'kokoro', why: 'an example model name' },
  { file: 'src/routes/account/api-keys.tsx', text: 'af_heart, am_michael', why: 'example voice names' },
]

interface Found {
  file: string
  line: number
  text: string
}

/** A node of Babel's tree, as far as this walk reads it. */
interface Node {
  type: string
  loc?: { start: { line: number } } | null
  [key: string]: unknown
}

const isNode = (value: unknown): value is Node =>
  typeof value === 'object' && value !== null && typeof (value as { type?: unknown }).type === 'string'

/** An attribute's value when it's a literal string: `"…"`, `{'…'}` or a template with nothing in it. */
function literalOf(value: unknown): string | null {
  if (!isNode(value)) return null
  if (value.type === 'StringLiteral') return String(value.value)
  if (value.type !== 'JSXExpressionContainer' || !isNode(value.expression)) return null
  const expression = value.expression
  if (expression.type === 'StringLiteral') return String(expression.value)
  const quasis = expression.quasis
  if (expression.type === 'TemplateLiteral' && Array.isArray(expression.expressions) && !expression.expressions.length)
    return Array.isArray(quasis) && isNode(quasis[0]) ? String((quasis[0].value as { cooked: string }).cooked) : null
  return null
}

const isTrans = (node: Node) => {
  const opening = node.openingElement
  return (
    isNode(opening) && isNode(opening.name) && opening.name.type === 'JSXIdentifier' && opening.name.name === 'Trans'
  )
}

/** The unmarked text in a `.tsx` file's source. */
function unmarkedIn(file: string, source: string): Found[] {
  const found: Found[] = []
  /** The line the text's first word is on: JSX text starts at the line break before it. */
  const note = (node: Node, text: string) => {
    const before = text.slice(0, text.length - text.trimStart().length).split('\n').length - 1
    found.push({ file, line: (node.loc?.start.line ?? 0) + before, text: text.trim() })
  }
  const walk = (node: Node, inTrans: boolean) => {
    const translated = inTrans || (node.type === 'JSXElement' && isTrans(node))
    if (!translated && node.type === 'JSXText' && WORD.test(String(node.value))) note(node, String(node.value))
    if (node.type === 'JSXAttribute' && isNode(node.name) && ATTRIBUTES.has(String(node.name.name))) {
      const text = literalOf(node.value)
      if (text !== null && WORD.test(text)) note(node, text)
    }
    for (const [key, child] of Object.entries(node)) {
      if (key === 'loc') continue
      for (const each of Array.isArray(child) ? child : [child]) if (isNode(each)) walk(each, translated)
    }
  }
  walk(parse(source, { sourceType: 'module', plugins: ['typescript', 'jsx'] }).program as unknown as Node, false)
  return found
}

const isAllowed = (found: Found) =>
  ALLOWED.some((allowed) => allowed.file === found.file && allowed.text === found.text)

describe('unmarkedIn', () => {
  it('finds JSX text and literal labels outside <Trans>, and leaves translated ones', () => {
    const source = [
      'export const A = () => (',
      '  <div>',
      '    Hello there',
      '    <Trans>Marked text</Trans>',
      '    <Trans><b>Inside a tag</b></Trans>',
      '    <img alt="A cover" />',
      '    <button aria-label={t`Close`} title="Close it" />',
      '    <input placeholder={`Search books`} label={"Name"} />',
      '    <span>· 3</span>',
      '    <span data-testid="kept-as-is" />',
      '  </div>',
      ')',
    ].join('\n')
    expect(unmarkedIn('a.tsx', source)).toEqual([
      { file: 'a.tsx', line: 3, text: 'Hello there' },
      { file: 'a.tsx', line: 6, text: 'A cover' },
      { file: 'a.tsx', line: 7, text: 'Close it' },
      { file: 'a.tsx', line: 8, text: 'Search books' },
      { file: 'a.tsx', line: 8, text: 'Name' },
    ])
  })
})

describe('the app’s pages', () => {
  const files = UNDER.flatMap((dir) =>
    readdirSync(dir, { recursive: true, encoding: 'utf8' })
      .map((name) => `${dir}/${name.replaceAll('\\', '/')}`)
      .filter((file) => file.endsWith('.tsx')),
  )
  const found = files.flatMap((file) => unmarkedIn(file, readFileSync(file, 'utf8')))

  it('mark every text and label a reader meets for translation', () => {
    const unmarked = found.filter((each) => !isAllowed(each)).map((each) => `${each.file}:${each.line} ${each.text}`)
    expect(unmarked, 'Wrap the text in <Trans>, or the label in t`…`, then run `pnpm i18n:extract`.').toEqual([])
  })

  it('still have each allowed exception, so the list stays short', () => {
    const stale = ALLOWED.filter(
      (allowed) => !found.some((each) => each.file === allowed.file && each.text === allowed.text),
    )
    expect(stale.map((allowed) => `${allowed.file} ${allowed.text}`)).toEqual([])
  })
})
