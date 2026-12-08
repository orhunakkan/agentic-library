import '@tanstack/react-start/server-only'
import { privateBookHref, privateBookSlug } from '../../shared/content/book-slug.ts'
import { myArticles, myShelf } from '../../shared/content/private-book.ts'
import {
  acquisitionFeed,
  type BookEntry,
  navigationFeed,
  OPDS_ACQUISITION,
  OPDS_NAVIGATION,
  pageOf,
} from '../../shared/opds/atom.ts'
import { matchesRules, type SmartRules } from '../../shared/shelves/smart-rules.ts'
import { isUuid } from '../../shared/uuid.ts'
import { coverTypes } from '../book-details/store.ts'
import { getConfig } from '../config.ts'
import type { Db } from '../db.ts'
import { ratingsByBook } from '../ratings/store.ts'
import { libraryStatuses } from '../reading-status/read.ts'
import { listShelves, type ShelfRow } from '../shelves/store.ts'
import { listArticles, listBooks } from '../user-books.ts'
import { type OpdsContext, opdsNotFound, opdsRequest } from './gate.ts'

const absolute = (path: string) => `${getConfig().appOrigin}${path}`

const START = '/opds'

const xml = (body: string, type: string) =>
  new Response(body, { headers: { 'content-type': type, 'x-content-type-options': 'nosniff' } })

/** "1 book", "12 books". */
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** The reader's own text books and articles as feed entries, newest first, each kind on its own. */
async function ownEntries(db: Db, userId: number): Promise<{ books: BookEntry[]; articles: BookEntry[] }> {
  const [books, articles, covers] = await Promise.all([
    listBooks(db, userId),
    listArticles(db, userId),
    coverTypes(db, userId),
  ])
  const entry = (id: string, fields: Omit<BookEntry, 'id' | 'cover' | 'download' | 'alternate'>): BookEntry => {
    const type = covers.get(id) ?? 'image/png'
    return {
      id,
      ...fields,
      cover: { href: absolute(`/opds/covers/${id}.${type === 'image/jpeg' ? 'jpg' : 'png'}`), type },
      download: absolute(`/opds/books/${id}.epub`),
      alternate: absolute(privateBookHref(id)),
    }
  }
  return {
    books: books
      .filter((book) => book.format === null)
      .map((book) =>
        entry(book.id, {
          title: book.title,
          author: book.author,
          updated: book.readyAt,
          language: book.language,
          publisher: book.details.publisher,
          issued: book.details.publishedYear,
          summary: book.details.description,
        }),
      ),
    articles: articles.map((article) =>
      entry(article.id, {
        title: article.title,
        author: article.author,
        updated: article.savedAt,
        language: article.language,
      }),
    ),
  }
}

/** The newest entry's date, or now for an empty feed. */
const newest = (entries: readonly BookEntry[]) =>
  new Date(Math.max(...entries.map((e) => e.updated.getTime()), entries.length ? 0 : Date.now()))

function bookFeed(
  { url }: OpdsContext,
  head: { path: string; title: string; up: string },
  entries: readonly BookEntry[],
): Response {
  const page = pageOf(url.searchParams.get('page'), entries.length)
  if (page === null) return opdsNotFound()
  const self = absolute(head.path)
  return xml(
    acquisitionFeed({
      id: self,
      title: head.title,
      self,
      start: absolute(START),
      up: absolute(head.up),
      updated: newest(entries),
      entries,
      page,
    }),
    OPDS_ACQUISITION,
  )
}

/**
 * The reader's own books on a shelf, in its order: a manual shelf's books as they were added, newest first, or the
 * books a smart shelf's rules pick, as the library page picks them. Catalogue books and audiobooks are left out.
 */
async function shelfEntries(db: Db, userId: number) {
  const [own, statuses, stars] = await Promise.all([
    ownEntries(db, userId),
    libraryStatuses(db, userId),
    ratingsByBook(db, userId),
  ])
  const byId = new Map([...own.books, ...own.articles].map((entry) => [entry.id, entry]))
  const bySlug = new Map([...byId.values()].map((entry) => [privateBookSlug(entry.id), entry]))
  const articleSlugs = new Set(own.articles.map((a) => privateBookSlug(a.id)))
  const card = ({ id, title, author }: BookEntry) => ({ id, title, author, cover: null })
  const shelfBooks = [...myShelf(own.books.map(card)).books, ...myArticles(own.articles.map(card)).books]
  const marks = {
    status: (slug: string) => statuses[slug] ?? null,
    stars: (slug: string) => stars[slug] ?? null,
    isArticle: (slug: string) => articleSlugs.has(slug),
  }
  const smart = (rules: SmartRules) =>
    shelfBooks.filter((book) => matchesRules(book, rules, marks)).flatMap((book) => bySlug.get(book.slug) ?? [])
  return (shelf: ShelfRow): BookEntry[] => {
    if (shelf.rules) return smart(shelf.rules)
    return shelf.books.flatMap((ref) => (ref.userBookId === null ? [] : (byId.get(ref.userBookId) ?? [])))
  }
}

const byName = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })

/** `GET /opds`: the catalogue's start, leading to the reader's books, articles and shelves. */
export const handleOpdsRoot = (request: Request) =>
  opdsRequest(request, 'opds root', async ({ db, owner }) => {
    const [own, shelves] = await Promise.all([ownEntries(db, owner.userId), listShelves(db, owner.userId)])
    const now = new Date()
    const section = (path: string, title: string, kind: 'navigation' | 'acquisition', content: string) => ({
      id: absolute(path),
      title,
      href: absolute(path),
      kind,
      content,
      updated: now,
    })
    const self = absolute(START)
    return xml(
      navigationFeed({
        id: self,
        title: 'Folio',
        self,
        start: self,
        updated: now,
        entries: [
          section('/opds/books', 'Books', 'acquisition', count(own.books.length, 'book', 'books')),
          section('/opds/articles', 'Articles', 'acquisition', count(own.articles.length, 'article', 'articles')),
          section('/opds/shelves', 'Shelves', 'navigation', count(shelves.length, 'shelf', 'shelves')),
        ],
      }),
      OPDS_NAVIGATION,
    )
  })

/** `GET /opds/books`: the reader's ready text books, newest first. */
export const handleOpdsBooks = (request: Request) =>
  opdsRequest(request, 'opds books', async (ctx) => {
    const { books } = await ownEntries(ctx.db, ctx.owner.userId)
    return bookFeed(ctx, { path: '/opds/books', title: 'Books', up: START }, books)
  })

/** `GET /opds/articles`: the reader's saved articles, archived ones too, newest first. */
export const handleOpdsArticles = (request: Request) =>
  opdsRequest(request, 'opds articles', async (ctx) => {
    const { articles } = await ownEntries(ctx.db, ctx.owner.userId)
    return bookFeed(ctx, { path: '/opds/articles', title: 'Articles', up: START }, articles)
  })

/** `GET /opds/shelves`: one entry per shelf, by name, with how many of its books are the reader's own. */
export const handleOpdsShelves = (request: Request) =>
  opdsRequest(request, 'opds shelves', async ({ db, owner }) => {
    const [shelves, entriesOf] = await Promise.all([listShelves(db, owner.userId), shelfEntries(db, owner.userId)])
    const now = new Date()
    const self = absolute('/opds/shelves')
    return xml(
      navigationFeed({
        id: self,
        title: 'Shelves',
        self,
        start: absolute(START),
        up: absolute(START),
        updated: now,
        entries: shelves
          .toSorted((a, b) => byName.compare(a.name, b.name))
          .map((shelf) => ({
            id: `urn:uuid:${shelf.id}`,
            title: shelf.name,
            href: absolute(`/opds/shelves/${shelf.id}`),
            kind: 'acquisition' as const,
            content: count(entriesOf(shelf).length, 'book', 'books'),
            updated: now,
          })),
      }),
      OPDS_NAVIGATION,
    )
  })

/** `GET /opds/shelves/<id>`: the reader's own books on one of their shelves; 404 for any other id. */
export const handleOpdsShelf = (request: Request, id: string) =>
  opdsRequest(request, 'opds shelf', async (ctx) => {
    if (!isUuid(id)) return opdsNotFound()
    const shelves = await listShelves(ctx.db, ctx.owner.userId)
    const shelf = shelves.find((s) => s.id === id)
    if (!shelf) return opdsNotFound()
    const entriesOf = await shelfEntries(ctx.db, ctx.owner.userId)
    return bookFeed(ctx, { path: `/opds/shelves/${id}`, title: shelf.name, up: '/opds/shelves' }, entriesOf(shelf))
  })
