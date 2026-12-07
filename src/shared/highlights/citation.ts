import { escapeInline } from './escape.ts'
import type { HighlightPlace } from './group.ts'

export const CITATION_STYLES = ['apa', 'mla', 'chicago'] as const
export type CitationStyle = (typeof CITATION_STYLES)[number]

export interface CitationSource {
  kind: 'book' | 'article'
  title: string
  author: string
  publisher: string | null
  year: number | null
  /** An article's address. */
  url: string | null
}

/** A piece of a citation, as plain text and as Markdown. */
interface Run {
  text: string
  markdown: string
}

const plain = (text: string): Run => ({ text, markdown: escapeInline(text) })

const italic = (text: string): Run => ({ text, markdown: `*${escapeInline(text)}*` })

/** A CommonMark autolink holds an absolute address with no space, control character, `<` or `>`. */
const AUTOLINK = /^https?:\/\/[^\s<>\p{Cc}]+$/u

const address = (url: string): Run => ({ text: url, markdown: AUTOLINK.test(url) ? `<${url}>` : escapeInline(url) })

function joined(runs: readonly Run[], separator = ''): Run {
  return {
    text: runs.map((run) => run.text).join(separator),
    markdown: runs.map((run) => run.markdown).join(escapeInline(separator)),
  }
}

/** `run` ended with `mark`, unless it already ends with a full stop, question mark or exclamation mark. */
function ended(run: Run, mark = '.'): Run {
  return /[.?!]$/.test(run.text) ? run : joined([run, plain(mark)])
}

/** `title` in quotation marks, `mark` inside them unless the title already ends with it or with ? or !. */
function quoted(title: string, mark: string): Run {
  const own = /[?!]$/.test(title) || title.endsWith(mark)
  return joined([plain('"'), plain(own ? title : `${title}${mark}`), plain('"')])
}

/** A last word that is a suffix, such as "Jr." or "VIII", not a surname. */
const SUFFIX = /^(?:Jr|Sr)\.?$|^[IVX]+$/

/**
 * The author's given names and surname, or null when the name is better used as written: several people, a name
 * already inverted, one word, a suffix, or a lowercase word such as "de" or "van", whose place in a sorted name
 * varies by language.
 */
function nameParts(author: string): { given: string[]; surname: string } | null {
  if (/[,&;]/.test(author) || /(^|\s)and(\s|$)/i.test(author)) return null
  const words = author.trim().split(/\s+/)
  if (words.some((word) => /^\p{Ll}/u.test(word))) return null
  const surname = words.pop()
  if (!surname || !words.length || SUFFIX.test(surname)) return null
  return { given: words, surname }
}

/** A given name as an initial: "Jane" is "J.", "Jean-Paul" is "J.-P.", and "J.R.R." stays as it is. */
const initial = (name: string) =>
  name.includes('.')
    ? name
    : name
        .split('-')
        .flatMap((part) => {
          const letter = /\p{L}/u.exec(part)
          return letter ? [`${letter[0]}.`] : []
        })
        .join('-') || name

function invertedName(author: string, initials: boolean): string {
  const parts = nameParts(author)
  if (!parts) return author.trim()
  const given = initials ? parts.given.map(initial) : parts.given
  return `${parts.surname}, ${given.join(' ')}`
}

type Location = { kind: 'chapter'; number: number } | { kind: 'page'; page: string }

/** Where a passage is: its printed page when the book has them, else its chapter. Folio's screen pages change. */
function locate(source: CitationSource, place: HighlightPlace | null): Location | null {
  if (!place || source.kind === 'article') return null
  const printed = /^p\. (.+)$/.exec(place.label)
  return printed?.[1] ? { kind: 'page', page: printed[1] } : { kind: 'chapter', number: place.chapterIndex + 1 }
}

function apa(source: CitationSource, location: Location | null): Run {
  const author = source.author.trim()
  const date = plain(`(${source.year ?? 'n.d.'}).`)
  const title = ended(italic(source.title))
  const head = author ? [ended(plain(invertedName(author, true))), date, title] : [title, date]
  const tail: Run[] = []
  if (source.kind === 'article') {
    if (source.url) tail.push(address(source.url))
  } else {
    if (source.publisher) tail.push(ended(plain(source.publisher)))
    if (location) tail.push(plain(location.kind === 'page' ? `p. ${location.page}.` : `Chapter ${location.number}.`))
  }
  return joined([...head, ...tail], ' ')
}

function mla(source: CitationSource, location: Location | null): Run {
  const author = source.author.trim()
  const head = author ? [ended(plain(invertedName(author, false)))] : []
  if (source.kind === 'article') {
    const tail = source.url ? [ended(address(source.url))] : []
    return joined([...head, quoted(source.title, '.'), ...tail], ' ')
  }
  const facts = [
    source.publisher,
    source.year === null ? null : String(source.year),
    location && (location.kind === 'page' ? `p. ${location.page}` : `ch. ${location.number}`),
  ].filter((fact) => fact !== null)
  const tail = facts.length ? [ended(plain(facts.join(', ')))] : []
  return joined([...head, ended(italic(source.title)), ...tail], ' ')
}

function chicago(source: CitationSource, location: Location | null): Run {
  const author = source.author.trim()
  const head = author ? [plain(`${author}, `)] : []
  if (source.kind === 'article') {
    if (!source.url) return joined([...head, quoted(source.title, '.')])
    return joined([...head, quoted(source.title, ','), plain(' '), ended(address(source.url))])
  }
  const facts = [source.publisher, source.year === null ? null : String(source.year)].filter((fact) => fact !== null)
  const published = facts.length ? [plain(` (${facts.join(', ')})`)] : []
  const where = location ? [plain(location.kind === 'page' ? `, ${location.page}` : `, chap. ${location.number}`)] : []
  return ended(joined([...head, italic(source.title), ...published, ...where]))
}

const STYLES: Record<CitationStyle, (source: CitationSource, location: Location | null) => Run> = { apa, mla, chicago }

/** `text` on one line: each run of spaces, tabs and line breaks, as an EPUB's metadata can hold, made one space. */
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

/** The line for one highlight: `text` for CSV and JSON, `markdown` with the title in italics, escaped. */
export function citation(
  style: CitationStyle,
  source: CitationSource,
  place: HighlightPlace | null,
): { text: string; markdown: string } {
  const tidy: CitationSource = {
    ...source,
    title: oneLine(source.title),
    author: oneLine(source.author),
    publisher: oneLine(source.publisher ?? '') || null,
    url: oneLine(source.url ?? '') || null,
  }
  return STYLES[style](tidy, locate(tidy, place))
}
