import { privateBookSlug } from '../content/book-slug'
import type { BookContent } from '../content/schema'
import { isUuid } from '../uuid'
import { isOfflineSlug } from './book'

const IMG_SRC = /<img\b[^>]*?\ssrc="([^"]*)"/g
const CATALOGUE_PICTURE = /^\/images\/[a-z0-9-]+\/[^/?#]+$/
const PRIVATE_PICTURE = /^\/account\/books\/[0-9a-f-]{36}\/images\/\d+$/

const unescapeAttribute = (value: string) =>
  value
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&')

const isBookPicture = (src: string) => CATALOGUE_PICTURE.test(src) || PRIVATE_PICTURE.test(src)

function pagePictureUrls(html: string): string[] {
  return [...html.matchAll(IMG_SRC)].map((match) => unescapeAttribute(match[1] ?? '')).filter(isBookPicture)
}

export function pictureUrls(content: BookContent): string[] {
  if (content.kind !== 'chapter') return []
  const pages = content.chapters.flatMap((chapter) => chapter.pages)
  return [...new Set(pages.flatMap(pagePictureUrls))]
}

export function bookOfUrl(pathname: string): string | null {
  const own = (slug: string | undefined) => (slug && isOfflineSlug(slug) ? slug : null)
  let match = /^\/offline\/([^/]+)\.json$/.exec(pathname)
  if (match) return own(match[1])
  match = /^\/images\/([^/]+)\/[^/]+$/.exec(pathname)
  if (match) return own(match[1])
  match = /^\/covers\/(.+)\.svg$/.exec(pathname) ?? /^\/covers\/(.+)-[0-9a-f]{8}\.[a-z]+$/.exec(pathname)
  if (match) return own(match[1])
  const id = /^\/account\/books\/([0-9a-f-]{36})\//.exec(pathname)?.[1]
  return id && isUuid(id) ? privateBookSlug(id) : null
}
