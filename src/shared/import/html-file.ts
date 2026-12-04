import type { HTMLElement } from 'node-html-parser'
import type { DraftBook } from './blocks.ts'
import { cleanDescription, NO_DETAILS } from './details.ts'
import { chaptersOf, languageTag, onlyH1, titleFromFileName } from './detect.ts'
import { type HtmlItem, parseHtml, walkHtml } from './html.ts'
import { PicturePool } from './pictures.ts'
import { decodeDeclared } from './text.ts'

/** The charset a saved page declares, as `<meta charset>` or in an http-equiv content type. */
const CHARSET = /<meta\b[^>]*?\bcharset\s*=\s*["']?\s*([\w.:-]+)/i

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
  const root = parseHtml(decodeDeclared(bytes, CHARSET))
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
