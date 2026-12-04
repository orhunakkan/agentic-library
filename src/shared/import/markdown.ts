import { Marked } from 'marked'
import { naturalOrder } from '../lib/natural-order.ts'
import type { DraftBook, SourceCover } from './blocks.ts'
import { type BookDetails, cleanDescription, yearFrom } from './details.ts'
import {
  bookToml,
  type ChapterLevel,
  chaptersOf,
  type FileStart,
  frontMatter,
  languageTag,
  titleFromFileName,
} from './detect.ts'
import { type HtmlItem, parseHtml, walkHtml } from './html.ts'
import { sniffImage } from './image.ts'
import { normalizeIsbn } from './isbn.ts'
import { MB, PUBLISHER_MAX } from './limits.ts'
import { type MathsLoader, mathsExtension, needsMaths } from './markdown-maths.ts'
import { decodePath, dirname, joinPath } from './path.ts'
import { PicturePool, pictureSources, type ReadEntry } from './pictures.ts'
import { parseSeriesNumber, seriesNameFrom } from './series.ts'
import { openZip, type ZipEntry, type ZipOptions } from './zip.ts'

export interface MarkdownBook extends DraftBook {
  chapterLevel: ChapterLevel | null
}

export class MarkdownError extends Error {
  name = 'MarkdownError'
}

export interface MarkdownOptions {
  /** Loads the TeX converter, called only once a file with maths in it is read. */
  maths?: MathsLoader
  zip?: ZipOptions
}

const marked = new Marked({ gfm: true, async: false })
const utf8 = new TextDecoder('utf-8')

type ParseMarkdown = (markdown: string) => Promise<ReturnType<typeof parseHtml>>

/** Parses a book's Markdown, loading the maths converter at the first file that could hold maths. */
function markdownParser(maths: MathsLoader | undefined): ParseMarkdown {
  let withMaths: Marked | null = null
  return async (markdown) => {
    if (maths && !withMaths && needsMaths(markdown))
      withMaths = new Marked({ gfm: true, async: false }, mathsExtension(await maths()))
    return parseHtml((withMaths ?? marked).parse(markdown) as string)
  }
}

async function zipItems(
  parseMarkdown: ParseMarkdown,
  markdown: string,
  items: HtmlItem[],
  pool: PicturePool,
  base: string,
  entry: ReadEntry,
  chapterFiles: ReadonlySet<string>,
) {
  const root = await parseMarkdown(markdown)
  await pool.load(pictureSources(root), base, entry)
  const links = (href: string) => linkedPath(href, base, chapterFiles)
  walkHtml(root, items, { pictures: pool.lookup(base), titleAsCaption: true, links })
}

/** The file of `available` that a relative link from the folder `base` leads to, ignoring any #fragment. */
function linkedPath(href: string, base: string, available: ReadonlySet<string>): string | null {
  const target = decodePath(href.split('#')[0] ?? '')
  if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target)) return null
  const path = joinPath(base, target)
  return available.has(path) ? path : null
}

function onlyH1(items: readonly HtmlItem[]): string | null {
  const h1 = items.filter((i) => i.kind === 'heading' && i.level === 1)
  return h1.length === 1 && h1[0]?.kind === 'heading' && h1[0].title ? h1[0].title : null
}

function detailsFrom(fields: Record<string, string>): BookDetails {
  const series = seriesNameFrom(fields.series)
  return {
    description: cleanDescription(fields.description),
    isbn: fields.isbn ? normalizeIsbn(fields.isbn) : null,
    publisher: fields.publisher?.trim().slice(0, PUBLISHER_MAX) || null,
    publishedYear: yearFrom(fields.year ?? fields.date),
    series,
    seriesNumber: series && fields.series_index ? parseSeriesNumber(fields.series_index) : null,
  }
}

function book(
  items: HtmlItem[],
  pool: PicturePool,
  fields: Record<string, string>,
  fallbackTitle: string,
  cover: SourceCover | null = null,
  starts: readonly FileStart[] = [],
): MarkdownBook {
  const title = fields.title?.trim() || onlyH1(items) || fallbackTitle
  const { chapters, level } = chaptersOf(items, title, undefined, starts)
  return {
    title,
    author: (fields.author ?? fields.authors ?? '').trim(),
    language: languageTag(fields.language ?? fields.lang) ?? 'en',
    details: detailsFrom(fields),
    cover,
    chapters,
    pictures: pool.pictures,
    chapterLevel: level,
  }
}

export async function readMarkdownFile(
  text: string,
  fileName: string,
  options: MarkdownOptions = {},
): Promise<MarkdownBook> {
  const { fields, body } = frontMatter(text)
  const items: HtmlItem[] = []
  const pool = new PicturePool()
  const root = await markdownParser(options.maths)(body)
  walkHtml(root, items, { pictures: pool.lookup(''), titleAsCaption: true })
  return book(items, pool, fields, titleFromFileName(fileName))
}

const isMarkdown = (path: string) => /\.(md|markdown)$/i.test(path)
const COVER_NAMES = ['cover.jpg', 'cover.jpeg', 'cover.png']
const MAX_ZIP_COVER_BYTES = 10 * MB
const isHidden = (path: string) => path.split('/').some((part) => part.startsWith('.') || part === '__MACOSX')
const shallowFirst = (a: string, b: string) => a.split('/').length - b.split('/').length || naturalOrder.compare(a, b)

export function summaryOrder(summary: string, summaryPath: string, available: ReadonlySet<string>): string[] {
  const base = dirname(summaryPath)
  const order: string[] = []
  for (const match of summary.matchAll(/\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^"']*["'])?\s*\)/g)) {
    const path = linkedPath(match[1] ?? '', base, available)
    if (path && !order.includes(path)) order.push(path)
  }
  return order
}

export async function readMarkdownZip(
  file: Uint8Array,
  fileName: string,
  options: MarkdownOptions = {},
): Promise<MarkdownBook> {
  const zip = openZip(file, options.zip)
  const parseMarkdown = markdownParser(options.maths)
  const paths = [...zip.keys()].filter((p) => !isHidden(p))
  const shallowest = (name: string) =>
    paths.filter((p) => p.split('/').pop()?.toLowerCase() === name).sort(shallowFirst)[0]
  const read = async (path: string) => utf8.decode((await zip.get(path)?.read()) ?? new Uint8Array())

  const summaryPath = shallowest('summary.md')
  const markdown = new Set(paths.filter((p) => isMarkdown(p) && p !== summaryPath))
  const order = summaryPath
    ? summaryOrder(await read(summaryPath), summaryPath, markdown)
    : [...markdown].sort(naturalOrder.compare)
  if (!order.length) throw new MarkdownError('The ZIP has no Markdown chapters')

  const tomlPath = shallowest('book.toml')
  let fields = tomlPath ? bookToml(await read(tomlPath)) : {}
  const items: HtmlItem[] = []
  const pool = new PicturePool()
  const entry: ReadEntry = async (path) => (isHidden(path) ? null : (zip.get(path) ?? null))
  const chapterFiles = new Set(order)
  const starts: FileStart[] = []
  for (const [i, path] of order.entries()) {
    const parsed = frontMatter(await read(path))
    if (i === 0 && !Object.keys(fields).length) fields = parsed.fields
    starts.push({ at: items.length, key: path })
    await zipItems(parseMarkdown, parsed.body, items, pool, dirname(path), entry, chapterFiles)
  }

  const cover = await zipCover(zip, paths, [summaryPath, tomlPath])
  return book(items, pool, fields, titleFromFileName(fileName), cover, starts)
}

async function zipCover(
  zip: Map<string, ZipEntry>,
  paths: readonly string[],
  beside: readonly (string | undefined)[],
): Promise<SourceCover | null> {
  const folders = new Set([''])
  for (const path of beside) if (path) folders.add(dirname(path))
  const covers = paths
    .filter((p) => COVER_NAMES.includes(p.split('/').pop()?.toLowerCase() ?? '') && folders.has(dirname(p)))
    .sort(shallowFirst)
  for (const path of covers) {
    const entry = zip.get(path)
    if (!entry || entry.size > MAX_ZIP_COVER_BYTES) continue
    const bytes = await entry.read().catch(() => null)
    const info = bytes && sniffImage(bytes)
    if (bytes && info && (info.type === 'image/jpeg' || info.type === 'image/png')) return { bytes, info, from: 'zip' }
  }
  return null
}
