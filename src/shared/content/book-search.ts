import { chapterPageHref, pagedHref } from '~/shared/content/navigation'
import { foldText } from '~/shared/lib/search'
import { libraryQueryWords } from '~/shared/library-search/query'
import { htmlParagraphs } from './html-text'
import type { BookContent } from './schema'

export interface BookSearchHit {
  href: string
  chapterTitle: string
  page: number
  snippet: { text: string; hit: boolean }[]
}

export const IN_BOOK_HIT_LIMIT = 40

interface BookParagraph {
  href: string
  chapterTitle: string
  page: number
  pageIndex: number
  text: string
}

function* pagedParagraphs(content: Extract<BookContent, { kind: 'paged' }>): Generator<BookParagraph> {
  for (const [pageIndex, page] of content.pages.entries()) {
    const chapter = content.chapters.find(
      (entry) => entry.startPage <= page.pageNumber && page.pageNumber <= entry.endPage,
    )
    const href = pagedHref(content.slug, page.pageNumber)
    for (const block of page.blocks) {
      yield {
        href,
        chapterTitle: chapter?.title ?? '',
        page: page.pageNumber,
        pageIndex,
        text: block.content.map((part) => part.text).join(''),
      }
    }
  }
}

function* chapterParagraphs(content: Extract<BookContent, { kind: 'chapter' }>): Generator<BookParagraph> {
  let pageIndex = 0
  for (const chapter of content.chapters) {
    for (const [i, html] of chapter.pages.entries()) {
      const href = chapterPageHref(content.slug, chapter.slug, i + 1)
      for (const text of htmlParagraphs(html)) yield { href, chapterTitle: chapter.title, page: i + 1, pageIndex, text }
      pageIndex++
    }
  }
}

/** Each paragraph in reading order, with the index of its page among all the book's pages. */
function paragraphs(content: BookContent): Generator<BookParagraph> {
  return content.kind === 'paged' ? pagedParagraphs(content) : chapterParagraphs(content)
}

/** A word: a letter or digit, then letters, combining marks (a decomposed accent, an Indic vowel sign), digits, ' and -. */
const WORD = /[\p{L}\p{N}][\p{L}\p{M}\p{N}'’-]*/gu

interface Token {
  start: number
  end: number
  folded: string
}

function tokenize(text: string): Token[] {
  return [...text.matchAll(WORD)].map((m) => ({ start: m.index, end: m.index + m[0].length, folded: foldText(m[0]) }))
}

/**
 * The words around the first hit, the hits marked. `joined(i)` says the space before token `i` is part of a hit too,
 * as it is inside a phrase.
 */
function snippetAround(
  text: string,
  tokens: Token[],
  isHit: (t: Token) => boolean,
  joined: (i: number) => boolean = () => false,
): BookSearchHit['snippet'] {
  const first = tokens.findIndex(isHit)
  const from = Math.max(0, first - 10)
  const to = Math.min(tokens.length - 1, first + 16)
  const snippet: BookSearchHit['snippet'] = []
  const push = (part: string, hit: boolean) => {
    const last = snippet.at(-1)
    if (last && last.hit === hit) last.text += part
    else if (part) snippet.push({ text: part, hit })
  }
  if (from > 0) push('…', false)
  let cursor = tokens[from]?.start ?? 0
  for (let i = from; i <= to; i++) {
    const token = tokens[i]
    if (!token) continue
    push(text.slice(cursor, token.start), i > from && joined(i))
    push(text.slice(token.start, token.end), isHit(token))
    cursor = token.end
  }
  if (to < tokens.length - 1) push('…', false)
  else push(text.slice(cursor), false)
  return snippet
}

export interface SearchOptions {
  limit?: number
  /** Match the query's words next to each other, each a whole word or that word with a possessive. */
  phrase?: boolean
  /** With `phrase`, a word of the query with a capital first letter matches only a word with one in the text. */
  capitals?: boolean
  /** The last page index to search, inclusive: pages after it are never read. */
  upTo?: number
}

const POSSESSIVE = /^(.+?)(?:['’]s?)$/u
const CAPITAL = /^\p{Lu}/u

/** Where a phrase's words stand next to each other in a paragraph's tokens: the index of each match's first token. */
function phraseStarts(text: string, tokens: Token[], words: readonly Token[], query: string, capitals: boolean) {
  const matches = (token: Token, word: Token) => {
    if (token.folded !== word.folded && POSSESSIVE.exec(token.folded)?.[1] !== word.folded) return false
    return !capitals || !CAPITAL.test(query.slice(word.start)) || CAPITAL.test(text.slice(token.start))
  }
  const starts: number[] = []
  for (let i = 0; i + words.length <= tokens.length; i++)
    if (words.every((word, j) => matches(tokens[i + j] as Token, word))) starts.push(i)
  return starts
}

/**
 * The paragraphs `snippetOf` finds a match in, as hits in reading order: the first on each page, up to `limit` hits
 * and no further than the page at index `upTo`.
 */
function collectHits(
  content: BookContent,
  options: SearchOptions,
  snippetOf: (text: string, tokens: Token[]) => BookSearchHit['snippet'] | null,
): BookSearchHit[] {
  const limit = options.limit ?? 50
  const hits: BookSearchHit[] = []
  const seen = new Set<string>()
  for (const para of paragraphs(content)) {
    if (hits.length >= limit || para.pageIndex > (options.upTo ?? Number.POSITIVE_INFINITY)) break
    if (seen.has(para.href)) continue
    const snippet = snippetOf(para.text, tokenize(para.text))
    if (!snippet) continue
    seen.add(para.href)
    hits.push({ href: para.href, chapterTitle: para.chapterTitle, page: para.page, snippet })
  }
  return hits
}

function searchPhrase(content: BookContent, query: string, options: SearchOptions): BookSearchHit[] {
  const words = tokenize(query)
  if (words.map((w) => w.folded).join('').length < 2) return []
  return collectHits(content, options, (text, tokens) => {
    const starts = phraseStarts(text, tokens, words, query, options.capitals === true)
    if (!starts.length) return null
    const inMatch = new Set(starts.flatMap((start) => words.map((_, j) => start + j)))
    const hitTokens = new Set([...inMatch].map((i) => tokens[i]))
    const startSet = new Set(starts)
    return snippetAround(
      text,
      tokens,
      (t) => hitTokens.has(t),
      (i) => inMatch.has(i) && inMatch.has(i - 1) && !startSet.has(i),
    )
  })
}

export function searchBook(content: BookContent, query: string, options: SearchOptions = {}): BookSearchHit[] {
  if (options.phrase) return searchPhrase(content, query, options)
  const words = foldText(query).split(' ').filter(Boolean)
  if (words.join('').length < 2) return []
  const isHit = (t: Token) => words.some((w) => t.folded.startsWith(w))
  return collectHits(content, options, (text, tokens) =>
    words.every((w) => tokens.some((t) => t.folded.startsWith(w))) ? snippetAround(text, tokens, isHit) : null,
  )
}

/** A token's folded text and, for a word with hyphens or apostrophes, each of its parts, as Postgres indexes them. */
const tokenParts = (token: Token) => [token.folded, ...token.folded.split(/[-'’]/)]

/**
 * The snippet of a page's text that a library search shows: around the first block (blocks are split on blank lines)
 * holding every word of `query`, or any word failing that, with the words marked as the in-book search marks them; or,
 * when no block holds one, the first block's opening words, unmarked. The words are the ones `libraryTsQuery` sends,
 * and a token is a hit when it, or a part of it between hyphens or apostrophes, starts with one.
 */
export function passageSnippet(text: string, query: string): BookSearchHit['snippet'] {
  const words = libraryQueryWords(query)
  const startsWith = (token: Token, word: string) => tokenParts(token).some((part) => part.startsWith(word))
  const isHit = (token: Token) => words.some((word) => startsWith(token, word))
  const blocks = text.split('\n\n').map((block) => ({ block, tokens: tokenize(block) }))
  const holds = (tokens: Token[], word: string) => tokens.some((token) => startsWith(token, word))
  /** Splitting always leaves a first block, if only an empty one. */
  const chosen =
    blocks.find(({ tokens }) => words.every((word) => holds(tokens, word))) ??
    blocks.find(({ tokens }) => words.some((word) => holds(tokens, word))) ??
    (blocks[0] as (typeof blocks)[number])
  return snippetAround(chosen.block, chosen.tokens, isHit)
}
