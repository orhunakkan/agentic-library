import '@tanstack/react-start/server-only'
import type { ApiArticleSaved, ApiRefusal } from '../../../shared/api/v1.ts'
import { MAX_PAGE_BYTES } from '../../../shared/articles/contract.ts'
import { isBookSlug, privateBookSlug, refFor } from '../../../shared/content/book-slug.ts'
import { isObject, isString, only } from '../../../shared/lib/json-shape.ts'
import { changeArticle, fetchOptions, removeArticle } from '../../articles/actions.ts'
import { type ArticleInput, type SavedArticle, saveArticleFor } from '../../articles/save.ts'
import type { WebFetchOptions } from '../../articles/web-fetch.ts'
import { requestIp } from '../../auth.ts'
import type { Pool } from '../../db.ts'
import { listedBook } from './books.ts'
import { apiWrite, fail, reply } from './gate.ts'

/** The most an article's body may be: a page of `MAX_PAGE_BYTES`, with room for JSON's escapes and the other fields. */
export const MAX_ARTICLE_BODY_BYTES = 6 * 1024 * 1024
/** The most a change to an article may be: two booleans. */
export const MAX_ARTICLE_CHANGE_BYTES = 1024

const NOT_FOUND: ApiRefusal = { error: 'not_found' }

function parseArticleSave(value: unknown): ArticleInput | null | Response {
  if (!isObject(value) || !only(value, ['url', 'html', 'title'])) return null
  const { url, html, title } = value
  if (!isString(url) || !(html === undefined || isString(html)) || !(title === undefined || isString(title)))
    return null
  if (html !== undefined && Buffer.byteLength(html, 'utf8') > MAX_PAGE_BYTES) return fail(413, 'invalid')
  return { url, html, title }
}

/** An article just saved, or saved already, as the API answers it; null when it was deleted meanwhile. */
export async function savedArticleData(
  db: Pool,
  userId: number,
  { id, picturesLeftOut }: SavedArticle,
): Promise<ApiArticleSaved | null> {
  const article = await listedBook(db, userId, privateBookSlug(id))
  return article && { article, picturesLeftOut }
}

/** `extra` stands in for the web in tests. */
export const handleArticleSave = (request: Request, extra: WebFetchOptions = {}) =>
  apiWrite(
    request,
    { log: 'api article save', body: MAX_ARTICLE_BODY_BYTES, parse: parseArticleSave },
    async ({ session: { userId }, db, input }) => {
      const context = { ip: requestIp(request), via: 'api' as const, web: fetchOptions(extra) }
      const saved = await saveArticleFor(db, userId, input, context)
      if ('error' in saved) return saved
      return reply(saved.created ? 201 : 200, (await savedArticleData(db, userId, saved)) ?? NOT_FOUND)
    },
  )

interface ArticleEdit {
  archived?: boolean
  read?: boolean
}

const isFlag = (value: unknown): value is boolean | undefined => value === undefined || typeof value === 'boolean'

function parseArticleEdit(value: unknown): ArticleEdit | null {
  if (!isObject(value) || !only(value, ['archived', 'read'])) return null
  const { archived, read } = value
  if (!isFlag(archived) || !isFlag(read) || (archived === undefined && read === undefined)) return null
  return { archived, read }
}

/** The id of the book of the reader's own a slug names, or null for any other slug: no catalogue book is an article. */
const ownId = (slug: string): string | null => (isBookSlug(slug) ? refFor(slug).userBookId : null)

/** Files an article and marks it read, as the Articles page's buttons do; false when it isn't the reader's article. */
async function editArticle(db: Pool, userId: number, id: string, { archived, read }: ArticleEdit): Promise<boolean> {
  if (archived !== undefined && !(await changeArticle(db, userId, id, archived ? 'archive' : 'unarchive'))) return false
  return read === undefined || changeArticle(db, userId, id, read ? 'read' : 'unread')
}

export const handleArticleChange = (request: Request, slug: string) =>
  apiWrite(
    request,
    { log: 'api article change', body: MAX_ARTICLE_CHANGE_BYTES, parse: parseArticleEdit },
    async ({ session: { userId }, db, input }) => {
      const id = ownId(slug)
      if (!id || !(await editArticle(db, userId, id, input))) return NOT_FOUND
      return (await listedBook(db, userId, slug)) ?? NOT_FOUND
    },
  )

export const handleArticleDelete = (request: Request, slug: string) =>
  apiWrite(request, { log: 'api article delete', body: 'none' }, async ({ session: { userId }, db }) => {
    const id = ownId(slug)
    const removed = id !== null && (await removeArticle(db, userId, id, requestIp(request), { via: 'api' }))
    return removed ? { deleted: true } : NOT_FOUND
  })
