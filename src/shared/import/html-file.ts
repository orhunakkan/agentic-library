import type { HTMLElement } from 'node-html-parser'
import type { DraftBook } from './blocks.ts'
import { cleanDescription, NO_DETAILS } from './details.ts'
import { chaptersOf, languageTag, onlyH1, titleFromFileName } from './detect.ts'
import { type HtmlItem, parseHtml, walkHtml } from './html.ts'
import { PicturePool } from './pictures.ts'
import { bomEncoding } from './text.ts'

const SNIFF_BYTES = 1024
const CHARSET = /<meta\b[^>]*?\bcharset\s*=\s*["']?\s*([\w.:-]+)/i

/**
 * A saved page's text: in the encoding its byte-order mark names, else the charset a `<meta>` in its first 1,024
 * bytes declares, as `<meta charset>` or in an http-equiv content type, else UTF-8.
 */
function decodePage(bytes: Uint8Array): string {
  const declared = CHARSET.exec(new TextDecoder('latin1').decode(bytes.subarray(0, SNIFF_BYTES)))?.[1]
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

const tidy = (text: string | null | undefined) => text?.replace(/\s+/g, ' ').trim() || null

function metaContent(root: HTMLElement, ...names: string[]): string | null {
  for (const name of names) {
    const meta = root.querySelectorAll('meta').find((m) => m.getAttribute('name')?.toLowerCase() === name)
    const content = tidy(meta?.getAttribute('content'))
    if (content) return content
  }
  return null
}

/**
 * Reads one saved web page. It has no files beside it, so its pictures are listed as left out: a relative one as
 * missing, a web one as remote and a `data:` one as unreadable.
 */
export function readHtmlFile(bytes: Uint8Array, fileName: string): DraftBook {
  const root = parseHtml(decodePage(bytes))
  const items: HtmlItem[] = []
  const pool = new PicturePool()
  walkHtml(root.querySelector('body') ?? root, items, { pictures: pool.lookup(''), titleAsCaption: true })
  const title =
    tidy(root.querySelector('title')?.text) ??
    metaContent(root, 'dc.title') ??
    onlyH1(items) ??
    titleFromFileName(fileName)
  return {
    title,
    author: metaContent(root, 'author', 'dc.creator') ?? '',
    language: languageTag(root.querySelector('html')?.getAttribute('lang')) ?? 'en',
    details: { ...NO_DETAILS, description: cleanDescription(metaContent(root, 'description')) },
    cover: null,
    chapters: chaptersOf(items, title).chapters,
    pictures: pool.pictures,
  }
}
