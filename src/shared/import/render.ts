import { withoutReadings } from '../content/html-text.ts'
import type { RunLang } from '../run-code/langs.ts'
import type { BookBlock, ImageBlock, ListBlock, ListItem, MathRun, Run, TextRun } from './blocks.ts'
import { pageWeight } from './image.ts'
import { renderMath } from './math.ts'

export interface Block {
  html: string
  words: number
  heading: boolean
  /** The HTML of each note whose marker is in `html`, in order, each paragraph a `<p>`. */
  notes?: string[]
}

export interface RenderContext {
  imageSrc(n: number): string
  imageSize(n: number): { width: number; height: number } | null
}

export const NO_PICTURES: RenderContext = { imageSrc: () => '', imageSize: () => null }

const WORDS_PER_CODE_LINE = 9

export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

export function escapeAttribute(text: string): string {
  return escapeHtml(text).replace(/"/g, '&quot;')
}

const CHARACTERS_PER_MATH_WORD = 8

/** The letters of the scripts written without spaces between words. `ー`, which lengthens a vowel, is in no script. */
const UNSPACED_LETTER = /(?=[\p{L}\p{N}])[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]/gu
const UNSPACED_LETTERS_PER_WORD = 2

/**
 * The words of a page. A formula weighs one word per 8 characters of its text, so a page of equations isn't too long,
 * and Japanese and Chinese one for every two letters, rounded up for the whole text. Readings aren't counted.
 */
export function countWords(html: string): number {
  let formulas = 0
  const prose = withoutReadings(html).replace(/<math\b[^>]*>([\s\S]*?)<\/math>/g, (_, inner: string) => {
    const length = inner.replace(/<[^>]+>/g, '').replace(/&[a-z]+;/g, 'x').length
    formulas += Math.ceil(length / CHARACTERS_PER_MATH_WORD)
    return ' '
  })
  const text = prose.replace(/<[^>]+>/g, ' ').replace(/&[a-z]+;/g, 'x')
  let unspaced = 0
  const spaced = text.replace(UNSPACED_LETTER, () => {
    unspaced++
    return ' '
  })
  const words = spaced.match(/[\p{L}\p{N}]+(?:[’'-][\p{L}\p{N}]+)*/gu)
  return (words?.length ?? 0) + Math.ceil(unspaced / UNSPACED_LETTERS_PER_WORD) + formulas
}

export const hasText = (html: string): boolean => Boolean(html.replace(/<[^>]+>/g, '').trim())

/** Adds the notes gathered while rendering a block, and their words, to the block. */
function withNotes(block: Block | null, notes: readonly string[]): Block | null {
  if (!block || !notes.length) return block
  return { ...block, words: block.words + countWords(notes.join(' ')), notes: [...notes] }
}

function textBlock(tag: 'p' | 'blockquote' | 'ul' | 'ol' | 'table', inner: string): Block | null {
  if (!hasText(inner)) return null
  const html = `<${tag}>${inner}</${tag}>`
  return { html, words: countWords(html), heading: false }
}

function headingBlock(level: 3 | 4, inner: string): Block | null {
  if (!hasText(inner)) return null
  return { html: `<h${level}>${inner}</h${level}>`, words: countWords(inner), heading: true }
}

function codeBlock(code: string, lang?: RunLang): Block | null {
  const lines = code.replace(/\t/g, '  ').replace(/\s+$/, '').split('\n')
  while (lines.length && !lines[0]?.trim()) lines.shift()
  if (!lines.length) return null
  return {
    html: `<pre${lang ? ` data-lang="${escapeAttribute(lang)}"` : ''}>${escapeHtml(lines.map((l) => l.trimEnd()).join('\n'))}</pre>`,
    words: lines.length * WORDS_PER_CODE_LINE,
    heading: false,
  }
}

function figureBlock(block: ImageBlock, context: RenderContext, notes: string[]): Block | null {
  const caption = renderRuns(block.caption ?? [], notes)
  const hasCaption = hasText(caption)
  const figcaption = hasCaption ? `<figcaption>${caption}</figcaption>` : ''
  const size = block.image > 0 ? context.imageSize(block.image) : null
  if (!size)
    return hasCaption ? { html: `<figure>${figcaption}</figure>`, words: countWords(caption), heading: false } : null
  const src = escapeAttribute(context.imageSrc(block.image))
  const label = block.alt ? '' : ' aria-label="View picture"'
  const img = `<img src="${src}" alt="${escapeAttribute(block.alt)}" width="${size.width}" height="${size.height}" loading="lazy" decoding="async">`
  return {
    html: `<figure><a href="${src}"${label}>${img}</a>${figcaption}</figure>`,
    words: pageWeight(size.width, size.height) + (hasCaption ? countWords(caption) : 0),
    heading: false,
  }
}

/**
 * Runs next to each other that lead to the same chapter make one link. It names the chapter by its place, and the
 * reader gives it the chapter's address, which is only known once every chapter is saved.
 *
 * A note becomes a button holding its marker, with an empty `data-note` that paginate numbers, and its body is added
 * to `notes`, when given. A reading is marked as text that isn't the page's, for `readPage` and `withoutReadings`.
 */
export function renderRuns(runs: readonly Run[], notes?: string[]): string {
  let html = ''
  let open: number | undefined
  for (const run of runs) {
    const chapter = 'text' in run ? run.chapter : undefined
    if (chapter !== open) {
      if (open !== undefined) html += '</a>'
      if (chapter !== undefined) html += `<a data-chapter="${chapter}">`
      open = chapter
    }
    if ('br' in run) html += '<br>'
    else if ('math' in run) html += mathHtml(run)
    else if ('note' in run) {
      html += `<sup class="note-ref"><button type="button" data-note aria-label="Note ${escapeAttribute(run.note)}">${escapeHtml(run.note)}</button></sup>`
      notes?.push(run.body.map((paragraph) => `<p>${renderRuns(paragraph)}</p>`).join(''))
    } else html += run.style ? `<${run.style}>${textHtml(run)}</${run.style}>` : textHtml(run)
  }
  return open === undefined ? html : `${html}</a>`
}

const textHtml = ({ text, ruby }: TextRun) =>
  ruby ? `<ruby>${escapeHtml(text)}<rt data-highlight-skip>${escapeHtml(ruby)}</rt></ruby>` : escapeHtml(text)

function mathHtml(run: MathRun): string {
  const display = run.display ? ' display="block"' : ''
  const alt = run.alt ? ` alttext="${escapeAttribute(run.alt)}"` : ''
  const tex = run.tex ? ` data-tex="${escapeAttribute(run.tex)}"` : ''
  return `<math${display}${alt}${tex}>${renderMath(run.math)}</math>`
}

function renderItem(item: ListItem, notes: string[]): string {
  return `<li>${renderRuns(item.runs, notes)}${(item.lists ?? []).map((list) => renderList(list, notes)).join('')}</li>`
}

function renderList(list: ListBlock, notes: string[]): string {
  const tag = list.ordered ? 'ol' : 'ul'
  return `<${tag}>${list.items.map((item) => renderItem(item, notes)).join('')}</${tag}>`
}

function renderRows(rows: Run[][][], section: 'thead' | 'tbody', cell: 'th' | 'td', notes: string[]): string {
  if (!rows.length) return ''
  const html = rows.map((row) => `<tr>${row.map((c) => `<${cell}>${renderRuns(c, notes)}</${cell}>`).join('')}</tr>`)
  return `<${section}>${html.join('')}</${section}>`
}

export function renderBlock(block: BookBlock, context: RenderContext = NO_PICTURES): Block | null {
  const notes: string[] = []
  return withNotes(renderBare(block, context, notes), notes)
}

function renderBare(block: BookBlock, context: RenderContext, notes: string[]): Block | null {
  switch (block.type) {
    case 'heading':
      return headingBlock(block.level, renderRuns(block.runs, notes))
    case 'paragraph':
      return textBlock('p', renderRuns(block.runs, notes))
    case 'blockquote':
      return textBlock('blockquote', block.paragraphs.map((p) => `<p>${renderRuns(p, notes)}</p>`).join(''))
    case 'list':
      return textBlock(block.ordered ? 'ol' : 'ul', block.items.map((item) => renderItem(item, notes)).join(''))
    case 'table':
      return textBlock(
        'table',
        renderRows(block.head, 'thead', 'th', notes) + renderRows(block.body, 'tbody', 'td', notes),
      )
    case 'code':
      return codeBlock(block.text, block.lang)
    case 'image':
      return figureBlock(block, context, notes)
  }
}

export function renderBlocks(blocks: readonly BookBlock[], context: RenderContext = NO_PICTURES): Block[] {
  return blocks.map((b) => renderBlock(b, context)).filter((b) => b !== null)
}
