import type { DraftBook } from './blocks.ts'
import { cleanDescription, NO_DETAILS } from './details.ts'
import { chaptersOf, languageTag, titleFromFileName } from './detect.ts'
import { type HtmlItem, parseHtml, walkHtml } from './html.ts'
import { PicturePool, pictureSources, type ReadEntry } from './pictures.ts'
import { openZip, type ZipOptions } from './zip.ts'

type Mammoth = typeof import('mammoth')

/** Loads mammoth, the Word converter, which only a Word document needs. */
export type MammothLoader = () => Promise<Mammoth>

/** A dynamic import, so the converter is its own chunk, downloaded only when a reader picks a `.docx`. */
export const loadMammoth: MammothLoader = async () => (await import('mammoth')).default

export interface DocxOptions {
  mammoth?: MammothLoader
  zip?: ZipOptions
}

const utf8 = new TextDecoder('utf-8')

/** The title, author, language and description Word keeps in `docProps/core.xml`, which mammoth doesn't read. */
async function coreProperties(zip: ReturnType<typeof openZip>) {
  const entry = zip.get('docProps/core.xml')
  const core = entry ? parseHtml(utf8.decode(await entry.read())) : null
  const dc = (name: string) => core?.getElementsByTagName(`dc:${name}`)[0]?.text.replace(/\s+/g, ' ').trim() || null
  return { title: dc('title'), author: dc('creator'), language: dc('language'), description: dc('description') }
}

/**
 * Reads a Word document with mammoth and its default style map, so Word's Heading 1 to 6 become `h1` to `h6`. Each
 * picture is kept under `docx/<n>` and loaded through the picture pool, which checks its size and type as it does an
 * EPUB's. mammoth's warnings, about styles it has no mapping for, are left unread.
 */
export async function readDocx(
  bytes: Uint8Array,
  fileName: string,
  { mammoth = loadMammoth, zip: zipOptions }: DocxOptions = {},
): Promise<DraftBook> {
  /** Opening the ZIP first refuses one that unzips to more than the import takes, before mammoth unzips it all. */
  const zip = openZip(bytes, zipOptions)
  const converter = await mammoth()
  const media = new Map<string, Uint8Array>()
  let count = 0
  const convertImage = converter.images.imgElement(async (image) => {
    const src = `docx/${++count}`
    const data = await image.readAsArrayBuffer().catch(() => null)
    if (data) media.set(src, new Uint8Array(data))
    return { src }
  })
  /**
   * mammoth reads `buffer` in Node and `arrayBuffer` in a browser (README, "API"), so the shared reader gives both,
   * as the tests run in Node and readers' browsers run the browser build.
   */
  const arrayBuffer = bytes.slice().buffer
  const input = { arrayBuffer, buffer: arrayBuffer }
  const { value: html } = await converter.convertToHtml(input, { convertImage, externalFileAccess: false })

  const root = parseHtml(html)
  const pool = new PicturePool()
  const entry: ReadEntry = async (path) => {
    const data = media.get(path)
    return data ? { size: data.length, read: async () => data } : null
  }
  await pool.load(pictureSources(root), '', entry)
  const items: HtmlItem[] = []
  walkHtml(root, items, { pictures: pool.lookup('') })

  const core = await coreProperties(zip)
  const title = core.title ?? titleFromFileName(fileName)
  return {
    title,
    author: core.author ?? '',
    language: languageTag(core.language) ?? 'en',
    details: { ...NO_DETAILS, description: cleanDescription(core.description) },
    cover: null,
    chapters: chaptersOf(items, title).chapters,
    pictures: pool.pictures,
  }
}
