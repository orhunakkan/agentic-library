import type { MOBI, MobiBook, MobiSection } from 'foliate-js/mobi.js'
import type { HTMLElement } from 'node-html-parser'
import type { DraftBook } from '~/shared/import/blocks'
import { finishDraft, ImportError, unreadable } from '~/shared/import/draft'
import { parseHtml } from '~/shared/import/html'
import { type MobiParts, readMobiParts } from '~/shared/import/mobi'

/** Loads foliate-js's MOBI reader, which only a Kindle book needs. */
export type FoliateMobiLoader = () => Promise<Pick<typeof import('foliate-js/mobi.js'), 'isMOBI' | 'MOBI'>>

/** A dynamic import, so the reader is its own chunk, downloaded only when a reader picks a Kindle book. */
export const loadFoliateMobi: FoliateMobiLoader = () => import('foliate-js/mobi.js')

/** The fonts in the file aren't kept, as Folio sets its own, so foliate is never given a way to decompress them. */
const unzlib = () => Promise.reject(new Error('Folio keeps no fonts'))

/** How a file in Amazon's newer container starts when it is locked: `DRMION` between two control bytes. */
const LOCKED_CONTAINER = [0xea, 0x44, 0x52, 0x4d, 0x49, 0x4f, 0x4e, 0xee]

async function isLockedContainer(file: File): Promise<boolean> {
  const start = new Uint8Array(await file.slice(0, LOCKED_CONTAINER.length).arrayBuffer())
  return LOCKED_CONTAINER.every((byte, i) => start[i] === byte)
}

const locked = () => new ImportError('This Kindle book is locked with DRM.', { code: 'drm' })

/**
 * A section's body as HTML. foliate parses a KF8 section as XHTML, and one that isn't valid comes back as a parser's
 * error; rendering that section makes foliate read it, and those after it, as HTML instead.
 */
async function sectionHtml(section: MobiSection): Promise<string | null> {
  let parsed = await section.createDocument?.()
  if (parsed && section.load && (!parsed.body || parsed.querySelector('parsererror'))) {
    await section.load()
    parsed = await section.createDocument?.()
  }
  return parsed ? (parsed.body?.innerHTML ?? '') : null
}

const EMBED = /^kindle:embed:([0-9a-v]+)/i
const ADDRESSES = ['src', 'href', 'xlink:href']
const FLOW = /^kindle:flow:([0-9a-v]+)/i

/**
 * Puts each SVG picture KF8 keeps apart from the sections, at a `kindle:flow:` address, back in its place, where the
 * walker reads its title and any picture it frames, as it does an EPUB's. The `alt` it was shown with, if any, stays.
 * One that won't load is left as it is, so the review counts it as missing.
 */
async function placeDrawings(root: HTMLElement, book: MobiBook): Promise<void> {
  for (const img of root.querySelectorAll('img')) {
    const flow = FLOW.exec(img.getAttribute('src') ?? '')?.[1]
    if (!flow) continue
    let bytes: Uint8Array | undefined
    try {
      bytes = await book.loadFlow?.(Number.parseInt(flow, 32))
    } catch {
      continue
    }
    const svg = bytes && parseHtml(new TextDecoder().decode(bytes)).querySelector('svg')
    if (!svg) continue
    const alt = img.getAttribute('alt')
    if (alt) svg.setAttribute('aria-label', alt)
    img.replaceWith(svg)
  }
}

/**
 * Renames each picture in a section to `mobi/<n>`, its number in the file, and adds its bytes to `pictures`. MOBI 6
 * numbers a picture from 1 in `recindex`, and KF8 in base 32 in a `kindle:embed:` address. One that won't load keeps
 * its name, so the review counts it as missing.
 */
async function namePictures(root: HTMLElement, mobi: MOBI, pictures: Map<string, Uint8Array | null>): Promise<void> {
  for (const el of root.querySelectorAll('img, image')) {
    const address = ADDRESSES.find((name) => EMBED.test(el.getAttribute(name) ?? ''))
    const embedded = address && EMBED.exec(el.getAttribute(address) ?? '')?.[1]
    const number = embedded ? Number.parseInt(embedded, 32) : Number(el.getAttribute('recindex'))
    if (!Number.isInteger(number) || number < 1) continue
    const name = `mobi/${number}`
    el.setAttribute(address ?? 'src', name)
    if (pictures.has(name)) continue
    const bytes = await mobi.loadResource(number - 1).catch(() => null)
    pictures.set(name, bytes && new Uint8Array(bytes))
  }
}

/** The most text, in characters, a contents page has outside its links when they hold less than that: its heading. */
const CONTENTS_HEADING_MAX = 30

/** Whether a section is little but links, as a contents page is, and not one with text of the book's in it too. */
function isMostlyLinks(root: HTMLElement): boolean {
  const lengthOf = (text: string) => text.replace(/\s+/g, '').length
  const inLinks = root.querySelectorAll('a').reduce((n, link) => n + lengthOf(link.text), 0)
  return lengthOf(root.text) - inLinks <= Math.max(inLinks, CONTENTS_HEADING_MAX)
}

/** The index of the section a link lands on, or null when it leads nowhere. */
async function sectionAt(book: MobiBook, href: string): Promise<number | null> {
  try {
    return (await book.resolveHref(href))?.index ?? null
  } catch {
    return null
  }
}

/** The label of the first entry of the table of contents that lands on each section. */
async function tocTitles(book: MobiBook): Promise<Map<number, string>> {
  const titles = new Map<number, string>()
  for (const { label, href } of book.toc ?? []) {
    const at = await sectionAt(book, href)
    if (label?.trim() && at !== null && book.sections[at] && !titles.has(at)) titles.set(at, label)
  }
  return titles
}

/**
 * The section holding the book's own contents page, which Folio leaves out as it lists the chapters itself; MOBI 6
 * files often end with one, where it would join the last chapter. Null unless the entries land on other sections, as a
 * book whose guide points at its text would lose it.
 */
async function contentsPage(book: MobiBook, titles: ReadonlyMap<number, string>): Promise<number | null> {
  const contents = book.landmarks?.find(({ type }) => type?.includes('toc'))
  const at = contents && titles.size >= 2 ? await sectionAt(book, contents.href) : null
  return at === null || titles.has(at) ? null : at
}

/** An empty element written `<title/>`, of those whose text HTML reads as it stands, up to a closing tag. */
const EMPTY_RAW_TEXT = /<(title|style|script|textarea|iframe|noscript)(\s[^<>]*)?\/>/gi

async function partsOf(mobi: MOBI, book: MobiBook): Promise<MobiParts> {
  /** Rendering a section would make a `blob:` URL of all it shows, and stop at one that won't load; none is used. */
  book.loadResource = async () => ''
  /** Once foliate turns to HTML, an empty element written `<title/>` would swallow the rest of its section. */
  const loadText = book.loadText.bind(book)
  book.loadText = async (section) => (await loadText(section)).replace(EMPTY_RAW_TEXT, '<$1$2></$1>')
  const titles = await tocTitles(book)
  const contents = await contentsPage(book, titles)
  const loaded = new Map<string, Uint8Array | null>()
  const sections: MobiParts['sections'] = []
  for (const [i, section] of book.sections.entries()) {
    const html = await sectionHtml(section)
    if (html === null) continue
    const root = parseHtml(html)
    if (i === contents && isMostlyLinks(root)) continue
    await placeDrawings(root, book)
    await namePictures(root, mobi, loaded)
    sections.push({ html: root.toString(), tocTitle: titles.get(i) ?? null })
  }
  const cover = await book.getCover().catch(() => undefined)
  const { title, author, language, description, publisher, published } = book.metadata
  const { isbn, pageProgressionDirection: direction } = mobi.headers?.exth ?? {}
  return {
    title: title ?? null,
    authors: [...(author ?? [])],
    language: (typeof language === 'string' ? language : language?.[0]) ?? null,
    description: description ?? null,
    publisher: publisher ?? null,
    published: published ?? null,
    isbn: isbn ?? null,
    pageProgression: direction === 'rtl' || direction === 'ltr' ? direction : null,
    sections,
    pictures: new Map([...loaded].flatMap(([name, bytes]) => (bytes ? [[name, bytes] as const] : []))),
    cover: cover ? new Uint8Array(await cover.arrayBuffer()) : null,
  }
}

/** Reads a MOBI or KF8 file with foliate-js, then hands its parts to readMobiParts. */
export async function openMobi(
  file: File,
  { load = loadFoliateMobi }: { load?: FoliateMobiLoader } = {},
): Promise<DraftBook> {
  /** Outside the `try`, so a failed download isn't told as the file's fault. */
  const { isMOBI, MOBI } = await load()
  let book: MobiBook | undefined
  try {
    if (!(await isMOBI(file))) {
      if (await isLockedContainer(file)) throw locked()
      throw unreadable('This isn’t a Kindle book file')
    }
    const mobi = new MOBI({ unzlib })
    const [opened] = await Promise.allSettled([mobi.open(file)])
    if (opened.status === 'fulfilled') book = opened.value
    /** A locked file may open, as its text isn't checked, or fail at any step; either way the lock is the reason. */
    if (mobi.headers?.palmdoc.encryption) throw locked()
    if (opened.status === 'rejected') throw opened.reason
    return finishDraft(await readMobiParts(await partsOf(mobi, opened.value), file.name))
  } catch (error) {
    if (error instanceof ImportError) throw error
    throw unreadable(error instanceof Error ? error.message : String(error))
  } finally {
    book?.destroy()
  }
}
