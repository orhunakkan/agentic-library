import { cleanText, type DraftBook } from './blocks.ts'
import { NO_DETAILS } from './details.ts'
import { chaptersOf, titleFromFileName } from './detect.ts'
import type { HtmlItem } from './html.ts'

/** The encoding a byte-order mark names, or null when the bytes start with none. */
export function bomEncoding(bytes: Uint8Array): 'utf-8' | 'utf-16le' | 'utf-16be' | null {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return 'utf-8'
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le'
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be'
  return null
}

/**
 * Text in the encoding its byte-order mark names, else the one its markup declares in its first 1,024 bytes (read as
 * Latin-1, as `declaration` finds it), else UTF-8. A label the browser doesn't know is passed over.
 */
export function decodeDeclared(bytes: Uint8Array, declaration: RegExp): string {
  const declared = declaration.exec(new TextDecoder('latin1').decode(bytes.subarray(0, 1024)))?.[1]
  for (const label of [bomEncoding(bytes), declared]) {
    if (!label) continue
    try {
      return new TextDecoder(label).decode(bytes)
    } catch {
      /** An encoding the browser doesn't know: try the next. */
    }
  }
  return new TextDecoder('utf-8').decode(bytes)
}

/**
 * A text file's text, with `\n` for every line end: in the encoding its byte-order mark names, else UTF-8 when the
 * bytes are valid UTF-8, else Windows-1252, which reads any byte and is what older Western text files mostly are.
 */
export function decodeText(bytes: Uint8Array): string {
  const bom = bomEncoding(bytes)
  let text: string
  if (bom) text = new TextDecoder(bom).decode(bytes)
  else {
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      text = new TextDecoder('windows-1252').decode(bytes)
    }
  }
  return text.replace(/\r\n?/g, '\n')
}

const GUTENBERG_START = /^\*\*\* ?START OF (THE|THIS) PROJECT GUTENBERG EBOOK.*$/im
const GUTENBERG_END = /^\*\*\* ?END OF (THE|THIS) PROJECT GUTENBERG EBOOK/im

const GUTENBERG_LANGUAGES: Record<string, string> = {
  english: 'en',
  french: 'fr',
  german: 'de',
  spanish: 'es',
  italian: 'it',
  portuguese: 'pt',
  dutch: 'nl',
  finnish: 'fi',
}

interface TextBook {
  text: string
  title: string | null
  author: string
  language: string
}

/**
 * A Project Gutenberg file's book: the text between its START and END lines, with the title, author and language
 * from the header above START. Any other file is all book, with nothing known about it.
 */
function gutenberg(text: string): TextBook {
  const start = GUTENBERG_START.exec(text)
  if (!start) return { text, title: null, author: '', language: 'en' }
  const header = text.slice(0, start.index)
  const field = (name: string) => new RegExp(`^${name}:[ \\t]*(.+)$`, 'im').exec(header)?.[1]?.trim() ?? ''
  const rest = text.slice(start.index + start[0].length)
  const end = GUTENBERG_END.exec(rest)
  return {
    text: end ? rest.slice(0, end.index) : rest,
    title: field('Title') || null,
    author: field('Author'),
    language: GUTENBERG_LANGUAGES[field('Language').toLowerCase()] ?? 'en',
  }
}

const HEADING_MAX = 80
const HEADING = /^(chapter|part|book|section|prologue|epilogue)\b/i
const ROMAN_HEADING = /^[IVXLCDM]+\.?$/

/** Paragraphs are runs of lines between blank lines; a file with no blank line at all has one per line. */
function paragraphsOf(text: string): string[][] {
  const lines = text
    .trim()
    .split('\n')
    .map((line) => line.trim())
  if (!lines.includes('')) return lines.map((line) => [line])
  const paragraphs: string[][] = [[]]
  for (const line of lines) {
    if (line) paragraphs.at(-1)?.push(line)
    else if (paragraphs.at(-1)?.length) paragraphs.push([])
  }
  return paragraphs.filter((lines) => lines.length)
}

function itemOf(lines: readonly string[]): HtmlItem | null {
  const text = cleanText(lines.join(' ')).replace(/ {2,}/g, ' ').trim()
  if (!text) return null
  if (lines.length === 1 && text.length <= HEADING_MAX && (HEADING.test(text) || ROMAN_HEADING.test(text)))
    return { kind: 'heading', level: 1, title: text, runs: [{ text }] }
  return { kind: 'block', block: { type: 'paragraph', runs: [{ text }] } }
}

export function readTextFile(bytes: Uint8Array, fileName: string): DraftBook {
  const book = gutenberg(decodeText(bytes))
  const items = paragraphsOf(book.text).flatMap((lines) => itemOf(lines) ?? [])
  const title = book.title ?? titleFromFileName(fileName)
  return {
    title,
    author: book.author,
    language: book.language,
    details: NO_DETAILS,
    cover: null,
    chapters: chaptersOf(items, title).chapters,
    pictures: [],
  }
}
