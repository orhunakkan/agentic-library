import { NodeType } from 'node-html-parser'
import { isClipEnd, isClipText } from '../audiobooks/overlay.ts'
import { type TextDirection, textDirectionOrNull, turnsForVerticalLines } from '../content/direction.ts'
import { type BookMetadata, type DraftBook, NOTE_PARAGRAPHS_MAX, NOTE_TEXT_MAX, type Run } from './blocks.ts'
import { type BookDetails, cleanDescription, oneLine, yearFrom } from './details.ts'
import { type ChapterLevel, chaptersOf, type FileStart, languageTag, titleFromFileName } from './detect.ts'
import {
  epubTypes,
  type HtmlItem,
  isNoteElement,
  isNoteReference,
  noteParagraphs,
  parseHtml,
  READING_TAGS,
  walkHtml,
} from './html.ts'
import { normalizeIsbn } from './isbn.ts'
import { PUBLISHER_MAX } from './limits.ts'
import { decodePath, dirname, joinPath } from './path.ts'
import { PicturePool, pictureSources, type ReadEntry, readCoverEntry } from './pictures.ts'
import { parseSeriesNumber, seriesNameFrom } from './series.ts'
import { parseClock, readSmil } from './smil.ts'
import { openZip, openZipBlob, type ZipEntry, type ZipOptions } from './zip.ts'

export interface EpubOptions {
  chapterHeading?: 'h1' | 'h2' | 'h3'
  skipChapters?: string[]
  numberedChapters?: boolean
  fileName?: string
  zip?: ZipOptions
}

/** A narrated EPUB's media overlays: which stretch of which audio file reads each sentence. */
export interface EpubOverlay {
  /** The audio files, in the order the clips first use them. */
  audio: { path: string; entry: ZipEntry; bytes: number }[]
  /** One per SMIL `par` whose text element was found, in reading order. */
  clips: { text: string; audio: number; beginMs: number; endMs: number }[]
  /** From `<meta property="media:narrator">`, if any. */
  narrator: string | null
  durationMs: number
}

export interface EpubBook extends DraftBook {
  chapterLevel: ChapterLevel | null
  overlay: EpubOverlay | null
}

export class EpubError extends Error {
  name = 'EpubError'
}

function must<T>(value: T | undefined | null, what: string): T {
  if (value === undefined || value === null) throw new EpubError(`missing ${what}`)
  return value
}

const utf8 = new TextDecoder('utf-8')

type Opf = ReturnType<typeof parseHtml>

function coverHref(opf: Opf): string | null {
  const items = opf.querySelectorAll('manifest item')
  const byProperty = items.find((i) => (i.getAttribute('properties') ?? '').split(/\s+/).includes('cover-image'))
  if (byProperty) return byProperty.getAttribute('href') ?? null
  const id = opf.querySelectorAll('metadata meta').find((m) => m.getAttribute('name') === 'cover')
  const named = id && items.find((i) => i.getAttribute('id') === id.getAttribute('content'))
  return named?.getAttribute('href') ?? null
}

/**
 * `<meta>` is a void element to an HTML parser, so the text of an EPUB 3 `<meta property="…">text</meta>` is the text
 * after it, up to the next element, not the meta's own.
 */
function metaText(meta: Opf): string {
  const siblings = meta.parentNode?.childNodes ?? []
  let text = ''
  for (let i = siblings.indexOf(meta) + 1; siblings[i]?.nodeType === NodeType.TEXT_NODE; i++) text += siblings[i]?.text
  return text.trim()
}

/**
 * The book's series and its number in it: EPUB 3's `belongs-to-collection` first, typed `series` or not typed at all
 * (a `set` isn't a series), with its `group-position`; then Calibre's `calibre:series` and `calibre:series_index`.
 */
function seriesOf(opf: Opf): Pick<BookDetails, 'series' | 'seriesNumber'> {
  const metas = opf.querySelectorAll('metadata meta')
  const refinement = (id: string | undefined, property: string) => {
    const meta =
      id && metas.find((m) => m.getAttribute('refines') === `#${id}` && m.getAttribute('property') === property)
    return meta ? metaText(meta) : null
  }
  const numberOf = (text: string | null | undefined) => (text ? parseSeriesNumber(text) : null)
  for (const meta of metas) {
    if (meta.getAttribute('property') !== 'belongs-to-collection') continue
    const id = meta.getAttribute('id')
    const type = refinement(id, 'collection-type')
    const name = seriesNameFrom(metaText(meta))
    if ((type && type !== 'series') || !name) continue
    return { series: name, seriesNumber: numberOf(refinement(id, 'group-position')) }
  }
  const named = (name: string) => metas.find((m) => m.getAttribute('name') === name)?.getAttribute('content')
  const series = seriesNameFrom(named('calibre:series'))
  return { series, seriesNumber: series ? numberOf(named('calibre:series_index')) : null }
}

/**
 * Which way the book's pages follow one another: by its spine, or where that says nothing by `primary-writing-mode`, as
 * some EPUBs made for Kindle do. Its values end in `-rl` or `-lr`. `horizontal-rl` is for languages such as Arabic: in
 * one whose pages turn right to left only for vertical lines, it says nothing, as `rtl` would make the book vertical.
 */
function progressionOf(opf: Opf, language: string): TextDirection | null {
  const spine = textDirectionOrNull(opf.querySelector('spine')?.getAttribute('page-progression-direction'))
  if (spine) return spine
  const metas = opf.querySelectorAll('metadata meta')
  const mode = metas.find((m) => m.getAttribute('name') === 'primary-writing-mode')?.getAttribute('content') ?? ''
  if (/^\s*horizontal-rl/i.test(mode) && turnsForVerticalLines(language)) return null
  if (/-rl\s*$/i.test(mode)) return 'rtl'
  return /-lr\s*$/i.test(mode) ? 'ltr' : null
}

async function opfMetadata(
  opf: Opf,
  opfPath: string,
  fileName: string | undefined,
  find: (path: string) => ZipEntry | undefined,
): Promise<BookMetadata> {
  const dc = (name: string) => oneLine(opf.getElementsByTagName(`dc:${name}`)[0]?.text)
  const title = dc('title') ?? titleFromFileName(fileName ?? 'Untitled')
  const language = languageTag(dc('language')) ?? 'en'
  const isbn =
    opf
      .getElementsByTagName('dc:identifier')
      .map((identifier) => normalizeIsbn(identifier.text))
      .find(Boolean) ?? null
  const details: BookDetails = {
    description: cleanDescription(opf.getElementsByTagName('dc:description')[0]?.innerHTML),
    isbn,
    publisher: dc('publisher')?.slice(0, PUBLISHER_MAX) ?? null,
    publishedYear: yearFrom(dc('date')),
    ...seriesOf(opf),
  }
  const href = coverHref(opf)
  const cover = await readCoverEntry(href ? find(joinPath(dirname(opfPath), href)) : undefined, 'epub')
  return { title, author: dc('creator') ?? '', language, details, cover }
}

async function readSpineFiles(
  opf: Opf,
  opfPath: string,
  readText: (path: string) => Promise<string>,
): Promise<{ spineIds: (string | undefined)[]; files: SpineFile[] }> {
  const hrefs = new Map(
    opf.querySelectorAll('manifest item').map((i) => [i.getAttribute('id'), i.getAttribute('href')]),
  )
  const spineIds = opf.querySelectorAll('spine itemref').map((ref) => ref.getAttribute('idref'))
  const spine = spineIds.map((id) => must(hrefs.get(id), `spine item ${id}`))
  const files: SpineFile[] = []
  for (const href of spine) {
    const path = joinPath(dirname(opfPath), href)
    files.push({ path, body: must(parseHtml(await readText(path)).querySelector('body'), `<body> in ${href}`) })
  }
  return { spineIds, files }
}

async function walkSpineFiles(
  files: readonly SpineFile[],
  find: (path: string) => ZipEntry | undefined,
  notes: (target: string) => Run[][] | null,
): Promise<{ items: HtmlItem[]; starts: FileStart[]; pool: PicturePool }> {
  const items: HtmlItem[] = []
  const starts: FileStart[] = []
  const pool = new PicturePool()
  const readEntry: ReadEntry = async (path) => find(path) ?? null
  for (const { path, body } of files) {
    starts.push({ at: items.length, key: path })
    await pool.load(pictureSources(body), dirname(path), readEntry)
    walkHtml(body, items, { pictures: pool.lookup(dirname(path)), notes: (href) => notes(targetOf(href, path)) })
  }
  return { items, starts, pool }
}

/**
 * Reads an EPUB from its bytes, or from a `Blob` (a `File`) by slices, so a narrated EPUB's audio is never read into
 * memory: its overlay's audio entries answer slices of the file.
 */
export async function readEpub(file: Uint8Array | Blob, options: EpubOptions = {}): Promise<EpubBook> {
  const zip = file instanceof Uint8Array ? openZip(file, options.zip) : await openZipBlob(file, options.zip)
  const find = (path: string): ZipEntry | undefined => zip.get(path) ?? zip.get(decodePath(path))
  const entry = (path: string): ZipEntry => must(find(path), `${path} in the EPUB`)
  const readText = async (path: string) => utf8.decode(await entry(path).read())

  const container = parseHtml(await readText('META-INF/container.xml'))
  const opfPath = must(container.querySelector('rootfile')?.getAttribute('full-path'), 'OPF path')
  const opf = parseHtml(await readText(opfPath))

  const { spineIds, files } = await readSpineFiles(opf, opfPath, readText)
  const notes = collectNotes(files)
  const { items, starts, pool } = await walkSpineFiles(files, find, notes)
  const metadata = await opfMetadata(opf, opfPath, options.fileName, find)

  const level = options.chapterHeading ? (Number(options.chapterHeading.slice(1)) as ChapterLevel) : undefined
  const { chapters, level: chapterLevel } = chaptersOf(items, metadata.title, level, starts, 'text')
  const skip = new Set(options.skipChapters ?? [])
  const kept = chapters.filter((c) => !skip.has(c.title))
  return {
    ...metadata,
    chapters: options.numberedChapters ? kept.map((c) => ({ ...c, title: numberedTitle(c.title) })) : kept,
    pictures: pool.pictures,
    pageProgression: progressionOf(opf, metadata.language),
    spine: files.map((f) => f.path),
    chapterLevel,
    overlay: await readOverlay(opf, opfPath, spineIds, files, find),
  }
}

function overlaySmilPaths(opf: Opf, opfPath: string, spineIds: readonly (string | undefined)[]): Set<string> {
  const items = new Map(opf.querySelectorAll('manifest item').map((item) => [item.getAttribute('id'), item]))
  const smilPaths = new Set<string>()
  for (const id of spineIds) {
    const href = items.get(items.get(id)?.getAttribute('media-overlay'))?.getAttribute('href')
    if (href) smilPaths.add(joinPath(dirname(opfPath), href))
  }
  return smilPaths
}

function createElementLookup(files: readonly SpineFile[]): (textSrc: string) => Element | undefined {
  const bodies = new Map(files.map((file) => [decodePath(file.path), file.body]))
  const idMaps = new Map<string, Map<string, Element>>()
  return (textSrc) => {
    const hash = textSrc.indexOf('#')
    if (hash < 0) return undefined
    const path = textSrc.slice(0, hash)
    let ids = idMaps.get(path)
    if (!ids) {
      ids = new Map(
        bodies
          .get(path)
          ?.querySelectorAll('[id]')
          .map((el) => [el.getAttribute('id') ?? '', el]),
      )
      idMaps.set(path, ids)
    }
    return ids.get(textSrc.slice(hash + 1))
  }
}

function unrefinedMeta(opf: Opf, property: string): string {
  const meta = opf
    .querySelectorAll('metadata meta')
    .find((m) => m.getAttribute('property') === property && !m.getAttribute('refines'))
  return meta ? metaText(meta) : ''
}

function overlayDurationMs(opf: Opf, clips: readonly EpubOverlay['clips'][number][]): number {
  const declared = parseClock(unrefinedMeta(opf, 'media:duration'))
  if (declared !== null) return declared
  const fileEnds = new Map<number, number>()
  for (const clip of clips) fileEnds.set(clip.audio, Math.max(fileEnds.get(clip.audio) ?? 0, clip.endMs))
  return [...fileEnds.values()].reduce((sum, ms) => sum + ms, 0)
}

function createAudioRegistry(find: (path: string) => ZipEntry | undefined): {
  audio: EpubOverlay['audio']
  slotFor: (audioSrc: string) => number | null
} {
  const audio: EpubOverlay['audio'] = []
  const audioIndex = new Map<string, number>()
  const slotFor = (audioSrc: string): number | null => {
    const existing = audioIndex.get(audioSrc)
    if (existing !== undefined) return existing
    const entry = find(audioSrc)
    if (!entry) return null
    const slot = audio.push({ path: audioSrc, entry, bytes: entry.size }) - 1
    audioIndex.set(audioSrc, slot)
    return slot
  }
  return { audio, slotFor }
}

/**
 * The narration, from each spine item's `media-overlay` SMIL file, in spine order. A clip's text is its element's,
 * whitespace collapsed, read after the walk took back links out of notes, and without readings, as the page's text is. A clip is dropped when its element is
 * missing or empty, it couldn't be stored (`isClipText`, `isClipEnd`), or its audio file isn't in the EPUB; a SMIL
 * file that is missing or can't be read is passed over, as the narration is extra to the book. Null when no clip is
 * left.
 */
async function readOverlay(
  opf: Opf,
  opfPath: string,
  spineIds: readonly (string | undefined)[],
  files: readonly SpineFile[],
  find: (path: string) => ZipEntry | undefined,
): Promise<EpubOverlay | null> {
  const smilPaths = overlaySmilPaths(opf, opfPath, spineIds)
  if (!smilPaths.size) return null

  for (const { body } of files) for (const reading of body.querySelectorAll(READING_TAGS.join())) reading.remove()
  const elementAt = createElementLookup(files)
  const { audio, slotFor } = createAudioRegistry(find)

  const pars = []
  for (const smilPath of smilPaths) {
    const smil = await find(smilPath)
      ?.read()
      .catch(() => null)
    if (smil) pars.push(...readSmil(utf8.decode(smil), smilPath))
  }

  const clips: EpubOverlay['clips'] = []
  for (const par of pars) {
    const element = elementAt(par.textSrc)
    const text = element ? element.structuredText.replace(/\s+/g, ' ').trim() : ''
    if (!isClipText(text) || !isClipEnd(par.endMs)) continue
    const audioSlot = slotFor(par.audioSrc)
    if (audioSlot === null) continue
    clips.push({ text, audio: audioSlot, beginMs: par.beginMs, endMs: par.endMs })
  }
  if (!clips.length) return null

  return {
    audio,
    clips,
    narrator: unrefinedMeta(opf, 'media:narrator') || null,
    durationMs: overlayDurationMs(opf, clips),
  }
}

type Element = ReturnType<typeof parseHtml>

interface SpineFile {
  path: string
  body: Element
}

/** Where a link's address leads, as `<spine file path>#<id>`, resolved against the file it is in. */
function targetOf(href: string, from: string): string {
  const hash = href.indexOf('#')
  if (hash < 0 || /^[a-z][a-z0-9+.-]*:/i.test(href)) return ''
  const file = decodePath(href.slice(0, hash))
  return `${file ? joinPath(dirname(from), file) : from}#${decodePath(href.slice(hash + 1))}`
}

const NOTE_LISTS = ['endnotes', 'footnotes', 'rearnotes']

/** Whether an element is a note: typed as one, or an item with an id in a list of notes. */
function typedNote(el: Element): boolean {
  if (isNoteElement(el)) return true
  if (el.rawTagName?.toLowerCase() !== 'li') return false
  for (let up = el.parentNode; up; up = up.parentNode) {
    if (epubTypes(up).some((t) => NOTE_LISTS.includes(t)) || up.getAttribute?.('role') === 'doc-endnotes') return true
  }
  return false
}

const isBacklink = (anchor: Element) =>
  epubTypes(anchor).includes('backlink') || anchor.getAttribute('role') === 'doc-backlink'

interface SpineAnchor {
  anchor: Element
  target: string
  path: string
}

function referenceIds(notes: ReadonlyMap<string, Element>, anchors: readonly SpineAnchor[]): Set<string> {
  const references = new Set<string>()
  for (const { anchor, target, path } of anchors) {
    if (!notes.has(target)) continue
    const anchorId = anchor.getAttribute('id')
    if (anchorId) references.add(`${path}#${anchorId}`)
    const parentId = anchor.parentNode?.getAttribute?.('id')
    if (parentId) references.add(`${path}#${parentId}`)
  }
  return references
}

function stripNoteBacklinks(notes: ReadonlyMap<string, Element>, anchors: readonly SpineAnchor[]): void {
  const references = referenceIds(notes, anchors)
  const noteFiles = new Map<Element, string>()
  for (const [key, el] of notes) noteFiles.set(el, key.slice(0, key.lastIndexOf('#')))
  for (const [el, path] of noteFiles) {
    const backlinks = el
      .querySelectorAll('a[href]')
      .filter((anchor) => isBacklink(anchor) || references.has(targetOf(anchor.getAttribute('href') ?? '', path)))
    for (const anchor of backlinks) anchor.remove()
  }
}

function indexElementsById(files: readonly SpineFile[]): Map<string, Element> {
  const byId = new Map<string, Element>()
  for (const { path, body } of files)
    for (const el of body.querySelectorAll('[id]')) byId.set(`${path}#${el.getAttribute('id')}`, el)
  return byId
}

function addReferencedNotes(
  byId: ReadonlyMap<string, Element>,
  notes: Map<string, Element>,
  anchors: readonly SpineAnchor[],
): void {
  const noteElements = new Set(notes.values())
  const inNote = (el: Element) => {
    for (let up: Element | null = el; up; up = up.parentNode) if (noteElements.has(up)) return true
    return false
  }
  for (const { anchor, target } of anchors) {
    const el = isNoteReference(anchor) && !notes.has(target) && !inNote(anchor) ? byId.get(target) : undefined
    if (!el) continue
    const tag = el.rawTagName?.toLowerCase()
    const block = (tag === 'a' || tag === 'span' || tag === 'sup') && el.parentNode ? el.parentNode : el
    notes.set(target, block)
    noteElements.add(block)
  }
}

/**
 * Finds every note of the book: elements typed as notes, and whatever element a typed reference names. A note is an
 * id's element, or the block around an id on an inline element, as in `<p><a id="n1">1</a> Text</p>`. Back links
 * inside notes, to a reference or typed as one, are taken out of the page, so a "Notes" chapter reads without them.
 * Gives, for a link's target, the note's paragraphs, cut to the caps the server takes.
 */
function collectNotes(files: readonly SpineFile[]): (target: string) => Run[][] | null {
  const byId = indexElementsById(files)
  const notes = new Map<string, Element>()
  for (const [key, el] of byId) if (typedNote(el)) notes.set(key, el)
  const anchors: SpineAnchor[] = files.flatMap(({ path, body }) =>
    body
      .querySelectorAll('a[href]')
      .map((anchor) => ({ anchor, target: targetOf(anchor.getAttribute('href') ?? '', path), path })),
  )
  addReferencedNotes(byId, notes, anchors)
  stripNoteBacklinks(notes, anchors)

  const bodies = new Map<Element, Run[][]>()
  return (target) => {
    const el = notes.get(target)
    if (!el) return null
    let body = bodies.get(el)
    if (!body) {
      body = capped(noteParagraphs(el))
      bodies.set(el, body)
    }
    return body.length ? body : null
  }
}

function capParagraph(paragraph: readonly Run[], budget: number): { runs: Run[]; left: number } {
  let left = budget
  const runs: Run[] = []
  for (const run of paragraph) {
    if (!('text' in run)) {
      runs.push(run)
      continue
    }
    if (left <= 0) continue
    if (run.text.length > left) {
      const { ruby: _, ...cut } = run
      runs.push({ ...cut, text: run.text.slice(0, left) })
      left = 0
    } else {
      runs.push(run)
      left -= run.text.length
    }
  }
  return { runs, left }
}

/**
 * A note's paragraphs, cut to the most paragraphs and text the server takes in one note. A run that is cut loses its
 * reading, which is of the whole of it.
 */
export function capped(paragraphs: readonly Run[][]): Run[][] {
  let left = NOTE_TEXT_MAX
  const out: Run[][] = []
  for (const paragraph of paragraphs.slice(0, NOTE_PARAGRAPHS_MAX)) {
    if (left <= 0) break
    const result = capParagraph(paragraph, left)
    out.push(result.runs)
    left = result.left
  }
  return out
}

const ROMAN: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 }

export function chapterNumber(title: string): number | null {
  const bare = title.trim().replace(/\.$/, '')
  if (/^\d{1,4}$/.test(bare)) return Number(bare) || null
  if (!bare || !/^M{0,3}(CM|CD|D?C{0,3})(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})$/.test(bare)) return null
  const digits = [...bare].map((c) => ROMAN[c] as number)
  return digits.reduce((sum, d, i) => sum + (d < (digits[i + 1] ?? 0) ? -d : d), 0)
}

function numberedTitle(title: string): string {
  const n = chapterNumber(title)
  return n === null ? title : `Chapter ${n}`
}
