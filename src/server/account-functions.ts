import { notFound, redirect } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { parseActivityFilter } from '~/shared/activity/filter'
import type { ArticlesState } from '~/shared/articles/contract'
import type { AskPromptsState } from '~/shared/ask-prompts/prompts'
import type { ListeningAskState } from '~/shared/audiobooks/listening-place'
import type { OverlayState } from '~/shared/audiobooks/overlay'
import type { JournalSummaryState } from '~/shared/book-journal/contract'
import { isBookSlug, privateBookSlug, refFor } from '~/shared/content/book-slug'
import type { DetailsOffer } from '~/shared/content/details-offer'
import { chapterPageHref } from '~/shared/content/navigation'
import {
  myShelf,
  type PrivateAudiobookPage,
  type PrivateBookPage,
  privateBookHref,
  privateCover,
  privateCoverImage,
} from '~/shared/content/private-book'
import type { SearchEntry } from '~/shared/content/search-index'
import type { DailyReviewState, DailyReviewSummary } from '~/shared/daily-review/contract'
import type { FeedState } from '~/shared/feeds/contract'
import type { RepoFolderState, ReposState, RepoViewState } from '~/shared/github-repos/contract'
import { parseHighlightFilter } from '~/shared/highlights/filter'
import { localeName } from '~/shared/i18n/locales'
import type { KoreaderState } from '~/shared/koreader/source'
import { isInt, isObject } from '~/shared/lib/json-shape'
import { costOf } from '~/shared/lib/speech-models'
import { type LibraryHit, MAX_LIBRARY_QUERY } from '~/shared/library-search/query'
import type { QueueState } from '~/shared/listen-queue/contract'
import { notesListInput } from '~/shared/notes/search'
import { MAX_PASSKEYS } from '~/shared/passkeys/passkeys'
import type { RatingState, Stars } from '~/shared/ratings/ratings'
import type { KeyVoicesState, SpeechVoicesState } from '~/shared/read-aloud/cloud'
import type { ReadingStatsState, ReadingSummaryState } from '~/shared/reading-stats/contract'
import { isReviewYear, type YearReviewState } from '~/shared/reading-stats/year-review'
import type { BookStatusState, ReadingStatus } from '~/shared/reading-status/status'
import type { ShelvesState } from '~/shared/shelves/contract'
import type { SyncState } from '~/shared/sync/sync'
import { isUuid } from '../shared/uuid.ts'
import { listAccessTokens } from './access-tokens/store.ts'
import { toAccessTokenView } from './access-tokens/view.ts'
import { accountStorage } from './account-storage.ts'
import { activityPage } from './activity/page.ts'
import { usersPage } from './admin/actions.ts'
import { getEndpoint } from './ai-endpoint/store.ts'
import { getKeyStatuses, PROVIDERS } from './api-keys.ts'
import { articlesState, myArticlesState } from './articles/actions.ts'
import { listeningAskState } from './ask/listening.ts'
import { type AskSetup, askSetup } from './ask/setup.ts'
import { askPromptsState } from './ask-prompts/actions.ts'
import { audiobooksOn } from './audiobooks/files.ts'
import { type ClipsOf, overlayClipsState } from './audiobooks/overlay-read.ts'
import { audioBytesUsed } from './audiobooks/store.ts'
import { transcriptView } from './audiobooks/transcripts.ts'
import { loginHref, readSessionToken, sessionForRequest } from './auth.ts'
import { listOffers, offerFor, titleLookupOn } from './book-details/offers.ts'
import { loadPrivateBookPage } from './book-details/page.ts'
import { imageBytesUsed } from './book-images/store.ts'
import { journalPageState, journalSummaryState } from './book-journal/page.ts'
import { type AudioBookmarksState, audioBookmarksState } from './bookmarks/audio-actions.ts'
import { bookBookmarksState } from './bookmarks/read.ts'
import { getConfig } from './config.ts'
import { dailyReviewState, dailyReviewSummary } from './daily-review/page.ts'
import { getDb, isDatabaseConfigured } from './db.ts'
import { deviceParts } from './device.ts'
import { type ConfirmPage, confirmPage, emailSection, type ResetPage, resetPage } from './email/actions.ts'
import { feedState } from './feeds/actions.ts'
import { bookFlashcardsState, flashcardBooksState } from './flashcards/page.ts'
import { repoFolderState, reposState, repoViewState } from './github-repos/actions.ts'
import { parseView } from './github-repos/input.ts'
import { highlightsPageState } from './highlights/page.ts'
import { bookHighlightsState } from './highlights/read.ts'
import { choosableLocales, reportHref, rootContextFor } from './i18n/locale.ts'
import { koreaderState } from './koreader/link.ts'
import { libraryHits } from './library-search/search.ts'
import { listenQueueState } from './listen-queue/read.ts'
import { mailAvailable } from './mail/mail.ts'
import { myBooksMail } from './mail-in/actions.ts'
import { loadNewNote, loadNoteEditor, loadNotesList, newNoteInput, noteIdInput } from './notes/page.ts'
import { bookNoteLinksState } from './notes/read-links.ts'
import { clientHost, listApps } from './oauth/store.ts'
import { mcpResource } from './oauth/token.ts'
import { identitiesOf } from './oidc/store.ts'
import { signInSso, ssoView } from './oidc/view.ts'
import { listOpdsKeys } from './opds/keys.ts'
import { organisePage, organiseProgress } from './organise/actions.ts'
import { listPasskeys } from './passkeys/store.ts'
import { toPasskeyView } from './passkeys/view.ts'
import { getRating, ratingsByBook } from './ratings/store.ts'
import { statsState, summaryState } from './reading-stats/read.ts'
import { yearReviewState } from './reading-stats/year.ts'
import { libraryStatuses, statusState } from './reading-status/read.ts'
import { readwiseStatus } from './readwise/sync.ts'
import { type RepoHighlightsState, repoHighlightsState } from './repo-highlights/actions.ts'
import { hashToken } from './security.ts'
import { isReauthenticated, listSessions } from './sessions.ts'
import { shelvesState } from './shelves/actions.ts'
import { signedInRead } from './signed-in.ts'
import { type SignupPage, signupPage } from './signup/actions.ts'
import { keyVoicesState, speechVoicesState } from './speech/actions.ts'
import { speechReplacementsState } from './speech/replacement-actions.ts'
import { usageLast30Days } from './speech/store.ts'
import { type ReadingPlaceState, readingPlaceState, syncState } from './sync/read.ts'
import { systemPage } from './tasks/status.ts'
import { twoStepView } from './totp/view.ts'
import { countedBooks, listArticles, listBooks, listSearchEntries } from './user-books.ts'
import { findUserById, getAiModel, getSpeechModel, getUserLocale } from './users.ts'
import { bookVocabularyState, vocabularyBooksState } from './vocabulary/page.ts'
import { webhooksPage } from './webhooks/actions.ts'

/** Who is signed in and the page's locale, for the root route: on the server first, then on each navigation. */
export const getRootContext = createServerFn({ method: 'GET' }).handler(() => rootContextFor(getRequest()))

export const getSignInAvailable = createServerFn({ method: 'GET' }).handler(() => ({
  signIn: isDatabaseConfigured(),
  mail: mailAvailable(),
  signup: isDatabaseConfigured() ? getConfig().signup : ('off' as const),
  sso: isDatabaseConfigured() ? signInSso(getConfig().oidc) : null,
}))

async function requireSession(next: string) {
  const request = getRequest()
  const session = await sessionForRequest(request)
  const token = readSessionToken(request.headers)
  if (!session || !token) throw redirect({ href: loginHref(next) })
  return { session, tokenHash: hashToken(token) }
}

export const getAccountPage = createServerFn({ method: 'GET' }).handler(async () => {
  const { session, tokenHash } = await requireSession('/account')
  const [user, confirmed, sessions, email, passkeys, accessTokens, identities, opdsKeys, apps, locale] =
    await Promise.all([
      findUserById(getDb(), session.userId),
      isReauthenticated(getDb(), tokenHash),
      listSessions(getDb(), session.userId, tokenHash),
      emailSection(session.userId),
      listPasskeys(getDb(), session.userId),
      listAccessTokens(getDb(), session.userId),
      identitiesOf(getDb(), session.userId),
      listOpdsKeys(getDb(), session.userId),
      listApps(getDb(), session.userId),
      getUserLocale(getDb(), session.userId),
    ])
  return {
    username: session.username,
    role: session.role,
    hasPassword: Boolean(user?.passwordHash),
    /**
     * The language the reader chose for Folio's pages, or null for the browser's, what they may choose, and where to
     * report a mistake in a translation, if anywhere.
     */
    language: {
      locale,
      choices: choosableLocales(session.role).map((choice) => ({ locale: choice, name: localeName(choice) })),
      report: reportHref(getConfig().sourceUrl, getConfig().siteContact),
    },
    /** Whether this session confirmed at the single sign-on provider in the last 5 minutes, for an account with no password. */
    confirmed,
    email: email && {
      confirmed: email.confirmed && {
        email: email.confirmed.email,
        verifiedAt: email.confirmed.verifiedAt.toISOString(),
      },
      bounced: email.bounced,
      pending: email.pending && { email: email.pending.email, bounced: email.pending.bounced },
    },
    twoStep: await twoStepView(getDb(), session.userId, Boolean(user?.passwordHash)),
    passkeys: passkeys.map(toPasskeyView),
    passkeyMax: MAX_PASSKEYS,
    sso: ssoView(getConfig().oidc, identities),
    sessions: sessions.map((sessionInfo) => ({
      current: sessionInfo.current,
      /** The browser and system apart, for the page to name the device in its own language. */
      ...deviceParts(sessionInfo.userAgent),
      ip: sessionInfo.ip,
      createdAt: sessionInfo.createdAt.toISOString(),
      lastSeenAt: sessionInfo.lastSeenAt.toISOString(),
    })),
    accessTokens: accessTokens.map((t) => toAccessTokenView(t)),
    /** The MCP server's address, to add to an app, and the apps the reader let in to it by signing in. */
    apps: {
      url: mcpResource(),
      connected: apps.map(({ id, name, clientId, scope, connectedAt, lastUsedAt }) => ({
        id,
        name,
        host: clientHost(clientId),
        scope,
        connectedAt: connectedAt.toISOString(),
        lastUsedAt: lastUsedAt?.toISOString() ?? null,
      })),
    },
    /**
     * The OPDS catalogue's address, KOReader's progress sync server, and the reader's e-reader keys by name and dates,
     * each saying whether progress sync takes it.
     */
    opds: {
      url: `${getConfig().appOrigin}/opds`,
      syncUrl: `${getConfig().appOrigin}/koreader`,
      keys: opdsKeys.map((key) => ({
        id: key.id,
        name: key.name,
        createdAt: key.createdAt.toISOString(),
        lastUsedAt: key.lastUsedAt?.toISOString() ?? null,
        sync: key.sync,
      })),
    },
    storage: await accountStorage(getDb(), session.userId),
  }
})

const tokenInput = (data: { token?: unknown }) => ({
  token: typeof data?.token === 'string' && data.token.length <= 100 ? data.token : undefined,
})

export const getSignupPage = createServerFn({ method: 'POST' })
  .validator(tokenInput)
  .handler(({ data }): Promise<SignupPage> => signupPage(getRequest(), data.token))

export const getResetPage = createServerFn({ method: 'POST' })
  .validator(tokenInput)
  .handler(({ data }): Promise<ResetPage> => resetPage(data.token))

export const getConfirmPage = createServerFn({ method: 'POST' })
  .validator(tokenInput)
  .handler(({ data }): Promise<ConfirmPage> => confirmPage(getRequest(), data.token))

export const getUsersPage = createServerFn({ method: 'GET' }).handler(async () => {
  const { session } = await requireSession('/account/users')
  const page = await usersPage(session)
  if (!page) throw notFound()
  return page
})

export const getActivityPage = createServerFn({ method: 'GET' })
  .validator((data: unknown) => parseActivityFilter(isObject(data) ? data : {}))
  .handler(async ({ data }) => {
    const { session } = await requireSession('/account/activity')
    const page = await activityPage(session, data)
    if (!page) throw notFound()
    return page
  })

export const getSystemPage = createServerFn({ method: 'GET' }).handler(async () => {
  const { session } = await requireSession('/account/system')
  const page = await systemPage(session)
  if (!page) throw notFound()
  return page
})

export const getApiKeysPage = createServerFn({ method: 'GET' }).handler(async () => {
  const { session } = await requireSession('/account/api-keys')
  const [saved, endpoint, model, speechModel, speechCharacters, readwise] = await Promise.all([
    getKeyStatuses(getDb(), session.userId),
    getEndpoint(getDb(), session.userId),
    getAiModel(getDb(), session.userId),
    getSpeechModel(getDb(), session.userId),
    usageLast30Days(getDb(), session.userId),
    readwiseStatus(getDb(), session.userId),
  ])
  return {
    model,
    speechModel,
    readwise,
    speechUsage: { characters: speechCharacters, cost: costOf(speechModel, speechCharacters) },
    endpoint: endpoint && {
      baseUrl: endpoint.baseUrl,
      model: endpoint.model,
      contextTokens: endpoint.contextTokens,
      speechModel: endpoint.speechModel,
      speechVoices: endpoint.speechVoices,
      keyLast4: saved.find((k) => k.provider === 'compatible')?.last4 ?? null,
      savedAt: endpoint.updatedAt.toISOString(),
    },
    endpointPrivate: getConfig().aiEndpointPrivate,
    keys: PROVIDERS.filter((provider) => provider !== 'compatible').map((provider) => {
      const key = saved.find((k) => k.provider === provider)
      return {
        provider,
        saved: key
          ? {
              last4: key.last4,
              createdAt: key.createdAt.toISOString(),
              lastUsedAt: key.lastUsedAt?.toISOString() ?? null,
            }
          : null,
      }
    }),
  }
})

export const getAskSetup = createServerFn({ method: 'GET' }).handler((): Promise<AskSetup> => askSetup(getRequest()))

export const getMyBooksPage = createServerFn({ method: 'GET' }).handler(async () => {
  const { session } = await requireSession('/account/books')
  const books = await listBooks(getDb(), session.userId)
  return {
    imageBytesUsed: await imageBytesUsed(getDb(), session.userId),
    audiobooks: await audiobooksOn(),
    audioBytesUsed: await audioBytesUsed(getDb(), session.userId),
    titleLookup: await titleLookupOn(getDb(), session.userId),
    googleBooks: getConfig().googleBooksApiKey !== null,
    offers: await listOffers(getDb(), session.userId),
    bookCount: await countedBooks(getDb(), session.userId),
    limits: getConfig().limits,
    freeBooks: getConfig().gutenbergBase !== null,
    articleIds: (await listArticles(getDb(), session.userId)).map((a) => a.id),
    ...(await myBooksMail(getDb(), session.userId)),
    books: books.map((book) => ({
      id: book.id,
      title: book.title,
      author: book.author,
      chapterCount: book.chapterCount,
      htmlBytes: book.htmlBytes,
      audioMs: book.format === 'audio' ? (book.audioMs ?? 0) : null,
      importedAt: book.readyAt.toISOString(),
      href: privateBookHref(book.id),
      readHref:
        book.format === 'audio'
          ? privateBookHref(book.id)
          : chapterPageHref(privateBookSlug(book.id), book.firstChapter, 1),
      cover: privateCover(book.title),
      image: privateCoverImage(book.id, book.cover),
    })),
  }
})

export const getPrivateBookPage = createServerFn({ method: 'GET' })
  .validator((data: { id?: unknown }) => {
    if (typeof data?.id !== 'string' || data.id.length > 40) throw notFound()
    return { id: data.id }
  })
  .handler(
    async ({
      data,
    }): Promise<
      | {
          format: 'text'
          page: PrivateBookPage
          rating: RatingState
          status: BookStatusState
          journal: JournalSummaryState
          /** Whether the reader can sync with KOReader, and when this book was linked to its file. */
          koreader: KoreaderState
          /** A match found by its title and author, for the reader to confirm. */
          offer: DetailsOffer | null
        }
      | {
          format: 'audio'
          page: PrivateAudiobookPage
          rating: RatingState
          status: BookStatusState
          journal: JournalSummaryState
          offer: DetailsOffer | null
        }
    > => {
      const { session } = await requireSession(privateBookHref(data.id))
      if (!isUuid(data.id)) throw notFound()
      const slug = privateBookSlug(data.id)
      const [book, stars, status, journal, offer] = await Promise.all([
        loadPrivateBookPage(getDb(), session.userId, data.id),
        getRating(getDb(), session.userId, refFor(slug)),
        statusState(getRequest(), slug),
        journalSummaryState(getRequest(), slug),
        offerFor(getDb(), session.userId, data.id),
      ])
      if (!book) throw notFound()
      const common = { rating: { state: 'ready', stars } as const, status, journal, offer }
      if (book.format === 'audio') return { ...book, ...common }
      return { ...book, ...common, koreader: await koreaderState(getDb(), session.userId, data.id) }
    },
  )

/**
 * How far the transcript of one of the reader's audiobooks got, for its page to ask while it is open; null when there is
 * none to show, or the reader is signed out.
 */
export const getTranscript = createServerFn({ method: 'GET' })
  .validator((data: { id?: unknown }) => ({ id: typeof data?.id === 'string' ? data.id : '' }))
  .handler(({ data }) =>
    signedInRead(
      getRequest(),
      'audiobook transcript',
      async ({ session, db }) => (isUuid(data.id) ? transcriptView(db, session.userId, data.id) : null),
      { signedOut: null, unavailable: null },
    ),
  )

export const getMyShelf = createServerFn({ method: 'GET' }).handler(() =>
  signedInRead(
    getRequest(),
    'my shelf',
    async ({ session, db }) => {
      const books = await listBooks(db, session.userId)
      return books.length ? myShelf(books) : null
    },
    { signedOut: null, unavailable: null },
  ),
)

/**
 * The ⌘K palette's entries for the signed-in reader's own books, articles and chapters, read fresh each time the palette
 * opens; signed out, or with the database down, none.
 */
export const getMySearchIndex = createServerFn({ method: 'GET' }).handler(() =>
  signedInRead(getRequest(), 'my search index', ({ session, db }) => listSearchEntries(db, session.userId), {
    signedOut: [] as SearchEntry[],
    unavailable: [] as SearchEntry[],
  }),
)

/**
 * The ⌘K palette's text hits for `q`: pages of the signed-in reader's own books and articles holding every word, each
 * with a marked snippet; signed out, or with the database down, none.
 */
export const searchMyLibrary = createServerFn({ method: 'GET' })
  .validator((data: { q: string }) => ({ q: String(data?.q ?? '').slice(0, MAX_LIBRARY_QUERY) }))
  .handler(({ data }) =>
    signedInRead(getRequest(), 'library search', ({ session, db }) => libraryHits(db, session.userId, data.q), {
      signedOut: [] as LibraryHit[],
      unavailable: [] as LibraryHit[],
    }),
  )

export const getArticles = createServerFn({ method: 'GET' }).handler(
  (): Promise<ArticlesState> => articlesState(getRequest()),
)

export const getFeed = createServerFn({ method: 'GET' }).handler((): Promise<FeedState> => feedState(getRequest()))

export const getMyArticles = createServerFn({ method: 'GET' }).handler(() => myArticlesState(getRequest()))

export const getRepos = createServerFn({ method: 'GET' }).handler((): Promise<ReposState> => reposState(getRequest()))

const repoInput = (data: { id: string; path?: string; view?: string }) => ({
  id: typeof data?.id === 'string' ? data.id : '',
  path: typeof data?.path === 'string' ? data.path : '',
  view: parseView(data?.view),
})

export const getRepoView = createServerFn({ method: 'GET' })
  .validator(repoInput)
  .handler(({ data }): Promise<RepoViewState> => repoViewState(getRequest(), data.id, data.path, data.view))

export const getRepoFolder = createServerFn({ method: 'GET' })
  .validator(repoInput)
  .handler(({ data }): Promise<RepoFolderState> => repoFolderState(getRequest(), data.id, data.path))

export const getRepoHighlights = createServerFn({ method: 'GET' })
  .validator((data: { repo: string }) => ({ repo: typeof data?.repo === 'string' ? data.repo : '' }))
  .handler(({ data }): Promise<RepoHighlightsState> => repoHighlightsState(getRequest(), data.repo))

export const getShelves = createServerFn({ method: 'GET' }).handler(
  (): Promise<ShelvesState> => shelvesState(getRequest()),
)

/** Each book's reading status by slug, for the library's Status menu: only books with one, and none signed out. */
export const getReadingStatuses = createServerFn({ method: 'GET' }).handler(
  (): Promise<Record<string, ReadingStatus>> =>
    signedInRead(getRequest(), 'library statuses', ({ session, db }) => libraryStatuses(db, session.userId), {
      signedOut: {},
      unavailable: {},
    }),
)

/** Each rated book's stars by slug, for the library's smart shelves: none signed out or when they can't be read. */
export const getMyRatings = createServerFn({ method: 'GET' }).handler(
  (): Promise<Record<string, Stars>> =>
    signedInRead(getRequest(), 'library ratings', ({ session, db }) => ratingsByBook(db, session.userId), {
      signedOut: {},
      unavailable: {},
    }),
)

export const getAskPrompts = createServerFn({ method: 'GET' }).handler(
  (): Promise<AskPromptsState> => askPromptsState(getRequest()),
)

const bookInput = (data: { book: string }) => {
  if (!isBookSlug(data?.book)) throw new Error('Invalid book')
  return { book: data.book }
}

/** Like `bookInput`, for a page: a value that isn't a book slug is not found. */
const bookPageInput = (data: { book: string }) => {
  if (!isBookSlug(data?.book)) throw notFound()
  return { book: data.book }
}

export const getBookHighlights = createServerFn({ method: 'GET' })
  .validator(bookInput)
  .handler(({ data }) => bookHighlightsState(getRequest(), data.book))

export const getBookBookmarks = createServerFn({ method: 'GET' })
  .validator(bookInput)
  .handler(({ data }) => bookBookmarksState(getRequest(), data.book))

export const getBookNoteLinks = createServerFn({ method: 'GET' })
  .validator(bookInput)
  .handler(({ data }) => bookNoteLinksState(getRequest(), data.book))

/** The reader's listening queue, first to play first, for Up next and the Add to queue buttons. */
export const getListenQueue = createServerFn({ method: 'GET' }).handler(
  (): Promise<QueueState> => listenQueueState(getRequest()),
)

export const getAudioBookmarks = createServerFn({ method: 'GET' })
  .validator(bookInput)
  .handler(({ data }): Promise<AudioBookmarksState> => audioBookmarksState(getRequest(), data.book))

export const getSpeechVoices = createServerFn({ method: 'GET' })
  .validator(bookInput)
  .handler(({ data }): Promise<SpeechVoicesState> => speechVoicesState(getRequest(), data.book))

const overlayInput = (data: { book: string; chapter?: number; episode?: string }): { book: string; of: ClipsOf } => {
  if (!isBookSlug(data?.book)) throw new Error('Invalid book')
  if (typeof data.episode === 'string') return { book: data.book, of: { episode: data.episode } }
  if (typeof data.chapter === 'number' && Number.isInteger(data.chapter))
    return { book: data.book, of: { chapter: data.chapter } }
  throw new Error('Invalid place')
}

/** The read-along clips of one chapter of the reader's ebook, or of one audio chapter, through its paired audiobook. */
export const getOverlayClips = createServerFn({ method: 'GET' })
  .validator(overlayInput)
  .handler(({ data }): Promise<OverlayState> => overlayClipsState(getRequest(), data.book, data.of))

/** Whether Ask can answer at a place in the reader's audiobook, for the player. */
export const getListeningAsk = createServerFn({ method: 'GET' })
  .validator((data: { id: string; episode: string; positionMs: number }) => {
    if (typeof data?.id !== 'string' || typeof data.episode !== 'string' || !isInt(data.positionMs, 0, 2 ** 31))
      throw new Error('Invalid place')
    return { id: data.id, episode: data.episode, positionMs: data.positionMs }
  })
  .handler(({ data }): Promise<ListeningAskState> => listeningAskState(getRequest(), data))

export const getKeyVoices = createServerFn({ method: 'GET' })
  .validator(bookInput)
  .handler(({ data }): Promise<KeyVoicesState> => keyVoicesState(getRequest(), data.book))

export const getSyncState = createServerFn({ method: 'GET' }).handler((): Promise<SyncState> => syncState(getRequest()))

export const getReadingStats = createServerFn({ method: 'GET' }).handler(
  (): Promise<ReadingStatsState> => statsState(getRequest()),
)

export const getYearReview = createServerFn({ method: 'GET' })
  .validator((data: { year: number }) => {
    if (!isReviewYear(data?.year)) throw notFound()
    return { year: data.year }
  })
  .handler(({ data }): Promise<YearReviewState> => yearReviewState(getRequest(), data.year))

export const getReadingSummary = createServerFn({ method: 'GET' }).handler(
  (): Promise<ReadingSummaryState> => summaryState(getRequest()),
)

/** The Daily review page: today's highlights for the signed-in reader. */
export const getDailyReview = createServerFn({ method: 'GET' }).handler(
  (): Promise<DailyReviewState> => dailyReviewState(getRequest()),
)

/** The library's Daily review card: how many of today's highlights are left, or hidden. */
export const getDailyReviewSummary = createServerFn({ method: 'GET' }).handler(
  (): Promise<DailyReviewSummary> => dailyReviewSummary(getRequest()),
)

export const getReadingPlace = createServerFn({ method: 'GET' })
  .validator(bookInput)
  .handler(({ data }): Promise<ReadingPlaceState> => readingPlaceState(getRequest(), data.book))

/** The Journal page: every book with a journal, or one book's note and entries. */
export const getJournalPage = createServerFn({ method: 'GET' })
  .validator((data: { book?: string }) => {
    if (data?.book !== undefined && !isBookSlug(data.book)) throw notFound()
    return { book: data?.book }
  })
  .handler(async ({ data }) => {
    const state = await journalPageState(getRequest(), data.book)
    if (state.kind === 'signed_out') {
      throw redirect({ href: loginHref(data.book ? `/account/journal?book=${data.book}` : '/account/journal') })
    }
    if (state.kind === 'not_found') throw notFound()
    if (state.kind === 'unavailable') throw new Error('The journal couldn’t be read. Try again in a few minutes.')
    return state
  })

export const getHighlightsPage = createServerFn({ method: 'GET' })
  .validator((data: { book?: string; q?: string; color?: string; noted?: true; tag?: string }) => {
    if (data?.book !== undefined && !isBookSlug(data.book)) throw notFound()
    const { q, color, noted, tag } = data ?? {}
    return { book: data?.book, filter: parseHighlightFilter({ q, color, noted, tag }) }
  })
  .handler(async ({ data }) => {
    const state = await highlightsPageState(getRequest(), data.book, data.filter)
    if (state.kind === 'signed_out') {
      throw redirect({ href: loginHref(data.book ? `/account/highlights?book=${data.book}` : '/account/highlights') })
    }
    if (state.kind === 'not_found') throw notFound()
    return state
  })

export const getFlashcardBooks = createServerFn({ method: 'GET' }).handler(async () => {
  const state = await flashcardBooksState(getRequest())
  if (state.kind === 'signed_out') throw redirect({ href: loginHref('/account/flashcards') })
  return state
})

export const getBookFlashcards = createServerFn({ method: 'GET' })
  .validator(bookPageInput)
  .handler(async ({ data }) => {
    const state = await bookFlashcardsState(getRequest(), data.book)
    if (state.kind === 'signed_out') throw redirect({ href: loginHref(`/account/flashcards?book=${data.book}`) })
    if (state.kind === 'not_found') throw notFound()
    return state
  })

export const getVocabularyBooks = createServerFn({ method: 'GET' }).handler(async () => {
  const state = await vocabularyBooksState(getRequest())
  if (state.kind === 'signed_out') throw redirect({ href: loginHref('/account/vocabulary') })
  return state
})

export const getSpeechReplacements = createServerFn({ method: 'GET' }).handler(async () => {
  const replacements = await speechReplacementsState(getRequest())
  if (!replacements) throw redirect({ href: loginHref('/account/pronunciation') })
  return replacements
})

/** The Organise page, for one of the reader's books when it is opened for one. */
export const getOrganisePage = createServerFn({ method: 'GET' })
  .validator((data: { book?: string }) => ({
    book: data?.book !== undefined && isUuid(data.book) ? data.book : undefined,
  }))
  .handler(async ({ data }) => {
    const { session } = await requireSession('/account/organise')
    return organisePage(session, data.book)
  })

/** How far the reader's Organise run got, which the page asks every few seconds while one goes on. */
export const getOrganiseProgress = createServerFn({ method: 'GET' }).handler(async () => {
  const { session } = await requireSession('/account/organise')
  return organiseProgress(session)
})

export const getWebhooksPage = createServerFn({ method: 'GET' }).handler(async () => {
  const { session } = await requireSession('/account/webhooks')
  return webhooksPage(session)
})

export const getBookVocabulary = createServerFn({ method: 'GET' })
  .validator(bookPageInput)
  .handler(async ({ data }) => {
    const state = await bookVocabularyState(getRequest(), data.book)
    if (state.kind === 'signed_out') throw redirect({ href: loginHref(`/account/vocabulary?book=${data.book}`) })
    if (state.kind === 'not_found') throw notFound()
    return state
  })

export const getNewNote = createServerFn({ method: 'GET' })
  .validator((data: { book: string | null }) => newNoteInput(data))
  .handler(({ data }) => loadNewNote(getRequest(), data.book))

export const getNoteEditor = createServerFn({ method: 'GET' })
  .validator((data: { id: string }) => noteIdInput(data))
  .handler(({ data }) => loadNoteEditor(getRequest(), data.id))

export const getNotesList = createServerFn({ method: 'GET' })
  .validator((data: { q: string | null }) => notesListInput(data))
  .handler(({ data }) => loadNotesList(getRequest(), data.q))
