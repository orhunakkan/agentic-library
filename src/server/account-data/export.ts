import { withoutMarkers } from '../../shared/ask/events.ts'
import { privateBookSlug } from '../../shared/content/book-slug.ts'
import type { TextDirection } from '../../shared/content/direction.ts'
import { DEFAULT_DAILY_SIZE } from '../../shared/daily-review/pick.ts'
import { REVIEW_RESULTS } from '../../shared/flashcards/schedule.ts'
import { resolveAiChoice } from '../../shared/lib/ai-models.ts'
import { resolveSpeechModel } from '../../shared/lib/speech-models.ts'
import type { WebhookView } from '../../shared/webhooks/contract.ts'
import type { TokenScope } from '../access-tokens/input.ts'
import { describeDevice } from '../device.ts'
import type { ConnectedAppRow } from '../oauth/store.ts'
import type { TwoStepState } from '../totp/store.ts'

export const USER_TABLES: Record<string, string | null> = {
  email_tokens: null,
  signup_tokens: null,
  sessions: 'sessions',
  api_keys: 'apiKeys',
  ai_endpoints: 'aiEndpoint',
  passkeys: 'passkeys',
  totp_credentials: 'twoStep',
  totp_recovery_codes: 'twoStep',
  access_tokens: 'accessTokens',
  opds_keys: 'opdsKeys',
  connected_apps: 'connectedApps',
  github_repos: 'githubRepos',
  repo_highlights: 'repoHighlights',
  passkey_challenges: null,
  user_identities: 'identities',
  oidc_states: null,
  audit_events: 'activity',
  user_books: 'privateBooks',
  highlights: 'highlights',
  highlight_reviews: 'highlights',
  /** Today's picks for the daily review, replaced each day: short-lived, so not exported. */
  daily_review_picks: null,
  bookmarks: 'bookmarks',
  flashcards: 'flashcards',
  flashcard_reviews: 'flashcardReviews',
  vocabulary_words: 'vocabulary',
  xray_chapters: 'xray',
  audio_bookmarks: 'audioBookmarks',
  reading_places: 'readingPlaces',
  koreader_files: 'koreaderFiles',
  listening_places: 'listeningPlaces',
  listen_queue: 'listenQueue',
  reader_settings: 'readerSettings',
  shelves: 'shelves',
  shelf_books: 'shelves',
  removed_books: 'removedBooks',
  book_ratings: 'ratings',
  book_notes: 'bookNotes',
  journal_entries: 'journal',
  ask_threads: 'askThreads',
  quiz_results: 'quizResults',
  study_guides: 'studyGuides',
  ask_prompts: 'askPrompts',
  notes: 'notes',
  note_links: 'notes',
  organise_items: 'organiseSuggestions',
  /** How far the last run got, and the model and address it named, which the account and endpoint carry: not exported. */
  organise_runs: null,
  speech_usage: 'speechUsage',
  speech_replacements: 'speechReplacements',
  webhooks: 'webhooks',
  reading_time: 'readingTime',
  book_reads: 'finishedBooks',
  book_status: 'readingStatus',
  /** Superseded by book_reads and book_status, and kept until a later migration drops it: not exported. */
  finished_books: null,
  reading_goals: 'readingGoals',
  reading_year_goals: 'readingYearGoals',
  readwise_sync: 'readwiseSync',
  /** Email to Folio: the address, and each waiting item without its body or file. */
  mail_addresses: 'mailAddress',
  mail_items: 'mailWaiting',
  /** Feeds followed, each with the posts Folio found in it. */
  feeds: 'feeds',
  feed_items: 'feeds',
  /** What one request hands to the reader's next, for an hour at most: short-lived, so not exported. */
  handoffs: null,
}

export const EXPORT_FORMAT = 'folio-account'
export const EXPORT_VERSION = 2

export interface BookKey {
  slug: string | null
  userBookId: string | null
}

export interface AccountRows {
  account: {
    username: string
    role: string
    createdAt: Date
    passwordChangedAt: Date
    aiModel: string | null
    speechModel: string | null
    notesPageColor: string | null
    email: string | null
    emailVerifiedAt: Date | null
    emailBouncedAt: Date | null
    timeZone: string | null
    /** The language chosen for Folio's pages; null follows the browser's. */
    locale: string | null
    /** Whether dictionary lookups are saved to the reader's words. */
    saveWords: boolean
    /** Whether Ask conversations are kept in the account. */
    keepAskHistory: boolean
    /** Whether each new article is sent to the reader's AI model for a summary. */
    summariseArticles: boolean
    /** Whether each new article goes on the suggested shelves the reader has. */
    fileArticles: boolean
    /** Whether new books are looked up by title and author. */
    lookUpTitles: boolean
    /** How many highlights a day the daily review shows; null for the default. */
    dailyReviewSize: number | null
  }
  sessions: { userAgent: string | null; ip: string | null; createdAt: Date; lastSeenAt: Date; expiresAt: Date }[]
  apiKeys: {
    provider: string
    last4: string
    createdAt: Date
    lastUsedAt: Date | null
    lastValidatedAt: Date | null
  }[]
  /** The reader's own endpoint, or null; its key is in apiKeys, under `compatible`, by its last four characters. */
  aiEndpoint: {
    baseUrl: string
    model: string
    contextTokens: number
    speechModel: string | null
    speechVoices: string[]
    createdAt: Date
    updatedAt: Date
  } | null
  /** Two-step sign-in, or null while it is off: never the secret or the recovery codes. */
  twoStep: TwoStepState | null
  passkeys: { name: string; createdAt: Date; lastUsedAt: Date | null; backedUp: boolean; transports: string[] }[]
  identities: { issuer: string; subject: string; email: string | null; createdAt: Date; lastUsedAt: Date | null }[]
  accessTokens: {
    name: string
    scope: TokenScope
    createdAt: Date
    lastUsedAt: Date | null
    expiresAt: Date
    ip: string | null
    userAgent: string | null
  }[]
  /** The reader's e-reader keys by name and dates, never the key or its hash. */
  opdsKeys: { name: string; createdAt: Date; lastUsedAt: Date | null }[]
  /** The apps the reader connected, never their tokens. */
  connectedApps: Omit<ConnectedAppRow, 'id'>[]
  githubRepos: {
    owner: string
    name: string
    ref: string | null
    addedAt: Date
    openedAt: Date | null
    goneAt: Date | null
  }[]
  repoHighlights: {
    owner: string
    name: string
    path: string
    commit: string
    text: string
    color: string
    note: string | null
    createdAt: Date
    updatedAt: Date
  }[]
  readerSettings: Record<string, unknown> | null
  privateBooks: {
    id: string
    title: string
    author: string
    language: string
    status: string
    chapters: string[]
    description: string | null
    isbn: string | null
    publisher: string | null
    publishedYear: number | null
    series: string | null
    seriesNumber: number | null
    /** Which way the file's pages follow one another, as found at import; null when it didn't say. */
    pageProgression: TextDirection | null
    /** The direction the import found or the reader chose; null to follow the language. */
    textDirection: TextDirection | null
    /** Whether the reader chose vertical text for the book. */
    vertical: boolean
    openLibraryWork: string | null
    cover: { source: string; width: number; height: number } | null
    imageCount: number
    articleUrl: string | null
    articleWords: number | null
    /** When the reader archived the article; null for a book and for an article in their inbox. */
    archivedAt: Date | null
    /** The summary the reader's AI model wrote of the article, and that model; null for a book, and without one. */
    summary: string | null
    summaryModel: string | null
    /** The shelves the model suggested for it, less those the reader added or dismissed. */
    suggestedShelves: string[]
    audio: {
      narrator: string | null
      lengthMs: number
      bytes: number
      files: number
      chapters: { title: string; durationMs: number }[]
      /** The reader's ebook this audiobook is paired with, or null. */
      ebookId: string | null
    } | null
    createdAt: Date
    readyAt: Date | null
  }[]
  highlights: (BookKey & {
    chapter: string | null
    page: number
    text: string
    color: string
    style: string
    note: string | null
    tags: string[]
    createdAt: Date
    updatedAt: Date
    /** Its place in the daily review, or null when it was never shown there. */
    review: { dueAt: Date; reviewedAt: Date; retiredAt: Date | null } | null
  })[]
  bookmarks: (BookKey & { chapter: string | null; page: number; text: string; createdAt: Date })[]
  flashcards: (BookKey & {
    front: string
    back: string
    chapter: string | null
    page: number | null
    box: number
    /** The card's FSRS state as stored, or null before its first review since the switch. */
    fsrs: unknown
    dueAt: Date
    createdAt: Date
  })[]
  flashcardReviews: (BookKey & { front: string; grade: number; reviewedAt: Date; revlog: unknown })[]
  vocabulary: (BookKey & {
    term: string
    lemma: string | null
    language: string
    sentence: string | null
    definition: string
    chapter: string | null
    page: number
    lookups: number
    createdAt: Date
    lastLookedUpAt: Date
  })[]
  /** Each X-Ray chapter built: its index from 0, the page index a partial build stopped at, and its entries. */
  xray: (BookKey & {
    chapter: number
    toPage: number | null
    model: string
    entries: unknown
    createdAt: Date
  })[]
  audioBookmarks: (BookKey & {
    kind: string
    episode: string | null
    positionMs: number | null
    chapter: string | null
    page: number | null
    text: string | null
    note: string | null
    createdAt: Date
  })[]
  readingPlaces: (BookKey & { chapter: string | null; page: number; at: Date; device: string })[]
  listeningPlaces: (BookKey & {
    kind: string
    episode: string | null
    positionMs: number | null
    chapter: string | null
    page: number | null
    at: Date
    device: string
  })[]
  /** The listening queue, first to play first. */
  listenQueue: (BookKey & { position: number; addedAt: Date })[]
  /** The file each imported book came from, as KOReader finds it, and the last place KOReader sent for it. */
  koreaderFiles: (BookKey & {
    partialMd5: string
    nameMd5: string
    format: string
    linkedAt: Date
    koreaderPlace: { progress: string; percentage: number; deviceId: string; at: Date } | null
  })[]
  /**
   * `rules` is a smart shelf's rules as stored, null for a manual shelf; `filedByModel` is true for an article that the
   * reader's model put on the shelf and not the reader.
   */
  shelves: {
    id: string
    name: string
    createdAt: Date
    rules: unknown
    books: (BookKey & { addedAt: Date; filedByModel: boolean })[]
  }[]
  removedBooks: (BookKey & { removedAt: Date })[]
  ratings: (BookKey & { stars: number; ratedAt: Date })[]
  /** The reader's note on each book as a whole. */
  bookNotes: (BookKey & { body: string; createdAt: Date; updatedAt: Date })[]
  /** The reader's dated journal entries, newest day first; `question` is kept with an answer saved from Ask. */
  journal: (BookKey & {
    day: string
    body: string
    source: string
    question: string | null
    createdAt: Date
    updatedAt: Date
  })[]
  /** The Ask conversations the reader chose to keep, each as the panel shows it; newest first. */
  askThreads: (BookKey & { title: string; thread: unknown; createdAt: Date; updatedAt: Date })[]
  /**
   * Each quiz the reader finished in Ask: where they asked for it (`chapter` and `page` as a reading place holds them,
   * and `chapterIndex` from 0), the score, every question with their answer, and the id of the quiz it followed up.
   */
  quizResults: (BookKey & {
    id: string
    chapter: string | null
    page: number
    chapterIndex: number
    span: string
    correct: number
    total: number
    questions: unknown
    followUpOf: string | null
    createdAt: Date
  })[]
  /** The study guide Ask wrote for each book, up to a place as `quizResults` holds one; newest first. */
  studyGuides: (BookKey & {
    chapter: string | null
    page: number
    text: string
    citations: unknown
    createdAt: Date
  })[]
  askPrompts: {
    name: string
    appliesTo: string
    instruction: string
    position: number
    createdAt: Date
    updatedAt: Date
  }[]
  /** Each note's pages in order, as stored, each already checked by the notes parser when it was saved. */
  notes: {
    title: string | null
    pages: unknown[]
    /**
     * One entry a page, in page order, or null for a page with none: its text, the model that last read it, if one has,
     * and what the reader last typed for it.
     */
    pageTexts: ({
      text: string
      model: string | null
      readAt: Date
      current: boolean
      ownText: string | null
      ownAt: Date | null
    } | null)[]
    createdAt: Date
    updatedAt: Date
    /** Where the note is attached in a book, or null when it isn't. */
    link:
      | (BookKey & {
          kind: 'page' | 'passage'
          chapter: string | null
          page: number
          passage: string
          highlightId: string | null
          /** Whether the note shows in the page's text, below the paragraph `passage` opens. */
          inText: boolean
        })
      | null
  }[]
  /**
   * What the Organise page asked the reader's model about in the last 30 days: a book or article with the shelves
   * suggested for it, or a highlight, by its passage, with the tags; `state` is where it stands.
   */
  organiseSuggestions: (BookKey & { passage: string | null; names: string[]; state: string; createdAt: Date })[]
  speechUsage: { minute: Date; characters: number; otherCharacters: number; requests: number }[]
  /** The words the reader wants read aloud differently. */
  speechReplacements: { phrase: string; say: string; createdAt: Date }[]
  /** The addresses Folio sends the reader's events to, and which events: never the signing secret. */
  webhooks: Omit<WebhookView, 'id' | 'deliveries'>[]
  readingTime: { day: string; readingSeconds: number; listeningSeconds: number }[]
  /** Each stretch of reading or listening, newest first; one from before sessions named a book has no book and no start. */
  readingSessions: (BookKey & {
    id: string
    kind: string
    day: string
    seconds: number
    startedAt: Date | null
    words: number
    wordSeconds: number
  })[]
  /** Each time the reader finished a book, so a book read twice is listed twice. */
  finishedBooks: (BookKey & { finishedAt: Date })[]
  readingStatus: (BookKey & {
    status: string
    stopped: { chapter: string | null; page: number } | null
    changedAt: Date
  })[]
  readingGoals: { fromDay: string; minutes: number; setAt: Date }[]
  /** Each calendar year's goal the reader set, oldest first; a past year keeps its own. */
  readingYearGoals: { year: number; books: number | null; hours: number | null; setAt: Date }[]
  /** How far Folio has sent the reader's highlights to Readwise; null when it never has. */
  readwiseSync: {
    sent: number
    sentThroughAt: Date | null
    lastSentAt: Date | null
    paused: string | null
    lastError: string | null
    nextAttemptAt: Date | null
  } | null
  /** The reader's Folio email address, or only its token while email to Folio is off; null when they have none. */
  mailAddress: { address: string; createdAt: Date } | null
  /** Mail waiting to be saved, oldest first: what it is and who sent it, never its body or file. */
  mailWaiting: {
    kind: string
    subject: string
    sender: { name: string; address: string }
    /** Whether the sender's domain passed DMARC when the message arrived. */
    senderVerified: boolean
    fileName: string | null
    size: number
    receivedAt: Date
  }[]
  /** Feeds followed, oldest first, each with its posts newest found first: what they are and what became of them. */
  feeds: {
    url: string
    siteUrl: string | null
    title: string
    followedAt: Date
    checkedAt: Date | null
    items: { title: string; url: string | null; state: string; publishedAt: Date | null; foundAt: Date }[]
  }[]
  activity: { event: string; at: Date; ip: string | null; detail: unknown }[]
}

export interface ExportBook {
  slug: string
  title: string | null
}

const iso = (d: Date) => d.toISOString()
const isoOrNull = (d: Date | null) => (d ? d.toISOString() : null)

/** The stored page colour as the reader chose it: Light, Dark, or Auto for none. */
const notesPageColorOf = (stored: string | null) => (stored === 'light' || stored === 'dark' ? stored : 'auto')

const SETTINGS_KEYS = ['theme', 'font', 'leading', 'measure'] as const

type BookRefFn = (key: BookKey) => ExportBook

function exportAccount(account: AccountRows['account']) {
  return {
    username: account.username,
    role: account.role,
    createdAt: iso(account.createdAt),
    passwordChangedAt: iso(account.passwordChangedAt),
    aiModel: resolveAiChoice(account.aiModel),
    speechModel: resolveSpeechModel(account.speechModel),
    notesPageColor: notesPageColorOf(account.notesPageColor),
    email: account.email,
    emailVerifiedAt: isoOrNull(account.emailVerifiedAt),
    emailBouncedAt: isoOrNull(account.emailBouncedAt),
    timeZone: account.timeZone,
    locale: account.locale,
    saveWords: account.saveWords,
    keepAskHistory: account.keepAskHistory,
    summariseArticles: account.summariseArticles,
    fileArticles: account.fileArticles,
    lookUpTitles: account.lookUpTitles,
    dailyReviewSize: account.dailyReviewSize ?? DEFAULT_DAILY_SIZE,
  }
}

function exportPrivateBook(privateBook: AccountRows['privateBooks'][number]) {
  return {
    slug: privateBookSlug(privateBook.id),
    title: privateBook.title,
    author: privateBook.author,
    language: privateBook.language,
    status: privateBook.status,
    chapters: privateBook.chapters,
    description: privateBook.description,
    isbn: privateBook.isbn,
    publisher: privateBook.publisher,
    publishedYear: privateBook.publishedYear,
    series: privateBook.series,
    seriesNumber: privateBook.seriesNumber,
    pageProgression: privateBook.pageProgression,
    textDirection: privateBook.textDirection,
    vertical: privateBook.vertical,
    openLibraryWork: privateBook.openLibraryWork,
    cover: privateBook.cover && {
      source: privateBook.cover.source,
      width: privateBook.cover.width,
      height: privateBook.cover.height,
    },
    imageCount: privateBook.imageCount,
    articleUrl: privateBook.articleUrl,
    articleWords: privateBook.articleWords,
    archivedAt: isoOrNull(privateBook.archivedAt),
    summary: privateBook.summary,
    summaryModel: privateBook.summaryModel,
    suggestedShelves: privateBook.suggestedShelves,
    audio: privateBook.audio && {
      narrator: privateBook.audio.narrator,
      lengthMs: privateBook.audio.lengthMs,
      size: privateBook.audio.bytes,
      files: privateBook.audio.files,
      chapters: privateBook.audio.chapters.map((c) => ({ title: c.title, durationMs: c.durationMs })),
      pairedWith: privateBook.audio.ebookId === null ? null : privateBookSlug(privateBook.audio.ebookId),
    },
    createdAt: iso(privateBook.createdAt),
    readyAt: isoOrNull(privateBook.readyAt),
  }
}

function exportHighlight(highlight: AccountRows['highlights'][number], book: BookRefFn) {
  return {
    book: book(highlight),
    chapter: highlight.chapter,
    page: highlight.page,
    text: highlight.text,
    color: highlight.color,
    style: highlight.style,
    note: highlight.note,
    tags: highlight.tags,
    createdAt: iso(highlight.createdAt),
    updatedAt: iso(highlight.updatedAt),
    review: highlight.review
      ? {
          dueAt: iso(highlight.review.dueAt),
          reviewedAt: iso(highlight.review.reviewedAt),
          retired: highlight.review.retiredAt !== null,
        }
      : null,
  }
}

function exportNote(note: AccountRows['notes'][number], book: BookRefFn) {
  return {
    title: note.title,
    createdAt: iso(note.createdAt),
    updatedAt: iso(note.updatedAt),
    pages: note.pages,
    pageTexts: note.pageTexts.map(
      (read) => read && { ...read, readAt: iso(read.readAt), ownAt: read.ownAt && iso(read.ownAt) },
    ),
    link: note.link && {
      book: book(note.link),
      kind: note.link.kind,
      chapter: note.link.chapter,
      page: note.link.page,
      passage: note.link.passage,
      highlight: note.link.highlightId,
      inText: note.link.inText,
    },
  }
}

function exportFeed(feed: AccountRows['feeds'][number]) {
  return {
    url: feed.url,
    siteUrl: feed.siteUrl,
    title: feed.title,
    followedAt: iso(feed.followedAt),
    checkedAt: isoOrNull(feed.checkedAt),
    items: feed.items.map((item) => ({
      title: item.title,
      url: item.url,
      state: item.state,
      publishedAt: isoOrNull(item.publishedAt),
      foundAt: iso(item.foundAt),
    })),
  }
}

function exportSecurityAndConnections(rows: AccountRows) {
  return {
    sessions: rows.sessions.map((session) => ({
      device: describeDevice(session.userAgent),
      ip: session.ip,
      createdAt: iso(session.createdAt),
      lastSeenAt: iso(session.lastSeenAt),
      expiresAt: iso(session.expiresAt),
    })),
    apiKeys: rows.apiKeys.map((apiKey) => ({
      provider: apiKey.provider,
      last4: apiKey.last4,
      createdAt: iso(apiKey.createdAt),
      lastUsedAt: isoOrNull(apiKey.lastUsedAt),
      lastValidatedAt: isoOrNull(apiKey.lastValidatedAt),
    })),
    aiEndpoint: rows.aiEndpoint && {
      baseUrl: rows.aiEndpoint.baseUrl,
      model: rows.aiEndpoint.model,
      contextSize: rows.aiEndpoint.contextTokens,
      speechModel: rows.aiEndpoint.speechModel,
      speechVoices: rows.aiEndpoint.speechVoices,
      createdAt: iso(rows.aiEndpoint.createdAt),
      updatedAt: iso(rows.aiEndpoint.updatedAt),
    },
    twoStep: {
      on: rows.twoStep !== null,
      since: isoOrNull(rows.twoStep?.since ?? null),
      recoveryCodesLeft: rows.twoStep?.recoveryCodesLeft ?? 0,
    },
    passkeys: rows.passkeys.map((passkey) => ({
      name: passkey.name,
      createdAt: iso(passkey.createdAt),
      lastUsedAt: isoOrNull(passkey.lastUsedAt),
      backedUp: passkey.backedUp,
      transports: passkey.transports,
    })),
    identities: rows.identities.map((identity) => ({
      issuer: identity.issuer,
      subject: identity.subject,
      email: identity.email,
      createdAt: iso(identity.createdAt),
      lastUsedAt: isoOrNull(identity.lastUsedAt),
    })),
    accessTokens: rows.accessTokens.map((accessToken) => ({
      name: accessToken.name,
      scope: accessToken.scope,
      device: describeDevice(accessToken.userAgent),
      ip: accessToken.ip,
      createdAt: iso(accessToken.createdAt),
      lastUsedAt: isoOrNull(accessToken.lastUsedAt),
      expiresAt: iso(accessToken.expiresAt),
    })),
    opdsKeys: rows.opdsKeys.map((key) => ({
      name: key.name,
      createdAt: iso(key.createdAt),
      lastUsedAt: isoOrNull(key.lastUsedAt),
    })),
    connectedApps: rows.connectedApps.map((app) => ({
      name: app.name,
      client: app.clientId,
      scope: app.scope,
      connectedAt: iso(app.connectedAt),
      lastUsedAt: isoOrNull(app.lastUsedAt),
    })),
    githubRepos: rows.githubRepos.map((repo) => ({
      owner: repo.owner,
      name: repo.name,
      ref: repo.ref,
      addedAt: iso(repo.addedAt),
      openedAt: isoOrNull(repo.openedAt),
      goneAt: isoOrNull(repo.goneAt),
    })),
    repoHighlights: rows.repoHighlights.map((highlight) => ({
      repository: `${highlight.owner}/${highlight.name}`,
      path: highlight.path,
      commit: highlight.commit,
      text: highlight.text,
      color: highlight.color,
      note: highlight.note,
      createdAt: iso(highlight.createdAt),
      updatedAt: iso(highlight.updatedAt),
    })),
  }
}

function exportLibraryAndProgress(rows: AccountRows, book: BookRefFn) {
  const settings = rows.readerSettings
  return {
    readerSettings: settings ? Object.fromEntries(SETTINGS_KEYS.map((key) => [key, settings[key] ?? null])) : null,
    privateBooks: rows.privateBooks.map(exportPrivateBook),
    highlights: rows.highlights.map((highlight) => exportHighlight(highlight, book)),
    bookmarks: rows.bookmarks.map((bookmark) => ({
      book: book(bookmark),
      chapter: bookmark.chapter,
      page: bookmark.page,
      text: bookmark.text,
      createdAt: iso(bookmark.createdAt),
    })),
    flashcards: rows.flashcards.map((flashcard) => ({
      book: book(flashcard),
      front: flashcard.front,
      back: flashcard.back,
      chapter: flashcard.chapter,
      page: flashcard.page,
      box: flashcard.box,
      fsrs: flashcard.fsrs,
      dueAt: iso(flashcard.dueAt),
      createdAt: iso(flashcard.createdAt),
    })),
    flashcardReviews: rows.flashcardReviews.map((review) => ({
      book: book(review),
      front: review.front,
      grade: REVIEW_RESULTS[review.grade - 1] ?? null,
      reviewedAt: iso(review.reviewedAt),
      revlog: review.revlog,
    })),
    vocabulary: rows.vocabulary.map((word) => ({
      book: book(word),
      term: word.term,
      lemma: word.lemma,
      language: word.language,
      sentence: word.sentence,
      definition: word.definition,
      chapter: word.chapter,
      page: word.page,
      lookups: word.lookups,
      createdAt: iso(word.createdAt),
      lastLookedUpAt: iso(word.lastLookedUpAt),
    })),
    xray: rows.xray.map((chapter) => ({
      book: book(chapter),
      chapter: chapter.chapter,
      toPage: chapter.toPage,
      model: chapter.model,
      entries: chapter.entries,
      createdAt: iso(chapter.createdAt),
    })),
    audioBookmarks: rows.audioBookmarks.map((audioBookmark) => ({
      book: book(audioBookmark),
      kind: audioBookmark.kind,
      episode: audioBookmark.episode,
      positionMs: audioBookmark.positionMs,
      chapter: audioBookmark.chapter,
      page: audioBookmark.page,
      text: audioBookmark.text,
      note: audioBookmark.note,
      createdAt: iso(audioBookmark.createdAt),
    })),
    readingPlaces: rows.readingPlaces.map((readingPlace) => ({
      book: book(readingPlace),
      chapter: readingPlace.chapter,
      page: readingPlace.page,
      at: iso(readingPlace.at),
      device: readingPlace.device,
    })),
    listeningPlaces: rows.listeningPlaces.map((listeningPlace) => ({
      book: book(listeningPlace),
      kind: listeningPlace.kind,
      episode: listeningPlace.episode,
      positionMs: listeningPlace.positionMs,
      chapter: listeningPlace.chapter,
      page: listeningPlace.page,
      at: iso(listeningPlace.at),
      device: listeningPlace.device,
    })),
    listenQueue: rows.listenQueue.map((row) => ({
      book: book(row),
      position: row.position,
      addedAt: iso(row.addedAt),
    })),
    koreaderFiles: rows.koreaderFiles.map((file) => ({
      book: book(file),
      partialMd5: file.partialMd5,
      nameMd5: file.nameMd5,
      format: file.format,
      linkedAt: iso(file.linkedAt),
      koreaderPlace: file.koreaderPlace && { ...file.koreaderPlace, at: iso(file.koreaderPlace.at) },
    })),
    shelves: rows.shelves.map((shelf) => ({
      name: shelf.name,
      createdAt: iso(shelf.createdAt),
      rules: shelf.rules,
      books: shelf.books.map((b) => ({ book: book(b), addedAt: iso(b.addedAt), filedByModel: b.filedByModel })),
    })),
    removedBooks: rows.removedBooks.map((r) => ({ book: book(r), removedAt: iso(r.removedAt) })),
    ratings: rows.ratings.map((r) => ({ book: book(r), stars: r.stars, ratedAt: iso(r.ratedAt) })),
  }
}

function exportNotesAndAsk(rows: AccountRows, book: BookRefFn) {
  return {
    bookNotes: rows.bookNotes.map((note) => ({
      book: book(note),
      text: note.body,
      createdAt: iso(note.createdAt),
      updatedAt: iso(note.updatedAt),
    })),
    journal: rows.journal.map((entry) => ({
      book: book(entry),
      day: entry.day,
      text: entry.body,
      source: entry.source,
      question: entry.question,
      createdAt: iso(entry.createdAt),
      updatedAt: iso(entry.updatedAt),
    })),
    askThreads: rows.askThreads.map((kept) => ({
      book: book(kept),
      title: kept.title,
      thread: kept.thread,
      createdAt: iso(kept.createdAt),
      updatedAt: iso(kept.updatedAt),
    })),
    quizResults: rows.quizResults.map((quiz) => ({
      id: quiz.id,
      book: book(quiz),
      chapter: quiz.chapter,
      page: quiz.page,
      chapterIndex: quiz.chapterIndex,
      span: quiz.span,
      correct: quiz.correct,
      total: quiz.total,
      questions: quiz.questions,
      followUpOf: quiz.followUpOf,
      createdAt: iso(quiz.createdAt),
    })),
    studyGuides: rows.studyGuides.map((guide) => ({
      book: book(guide),
      chapter: guide.chapter,
      page: guide.page,
      text: withoutMarkers(guide.text),
      citations: guide.citations,
      createdAt: iso(guide.createdAt),
    })),
    askPrompts: rows.askPrompts.map((askPrompt) => ({
      name: askPrompt.name,
      appliesTo: askPrompt.appliesTo,
      instruction: askPrompt.instruction,
      position: askPrompt.position,
      createdAt: iso(askPrompt.createdAt),
      updatedAt: iso(askPrompt.updatedAt),
    })),
    notes: rows.notes.map((note) => exportNote(note, book)),
  }
}

function exportActivityAndFeeds(rows: AccountRows, book: BookRefFn) {
  return {
    organiseSuggestions: rows.organiseSuggestions.map((item) => ({
      book: book(item),
      passage: item.passage,
      names: item.names,
      state: item.state,
      createdAt: iso(item.createdAt),
    })),
    speechUsage: rows.speechUsage.map((usage) => ({
      minute: iso(usage.minute),
      characters: usage.characters,
      otherCharacters: usage.otherCharacters,
      requests: usage.requests,
    })),
    speechReplacements: rows.speechReplacements.map((replacement) => ({
      phrase: replacement.phrase,
      say: replacement.say,
      createdAt: iso(replacement.createdAt),
    })),
    webhooks: rows.webhooks.map(({ url, events, paused, createdAt, lastSuccessAt }) => ({
      url,
      events,
      paused,
      createdAt,
      lastSuccessAt,
    })),
    readingTime: rows.readingTime.map((day) => ({
      day: day.day,
      readingSeconds: day.readingSeconds,
      listeningSeconds: day.listeningSeconds,
    })),
    readingSessions: rows.readingSessions.map((session) => ({
      id: session.id,
      kind: session.kind,
      day: session.day,
      seconds: session.seconds,
      book: session.userBookId !== null ? privateBookSlug(session.userBookId) : session.slug,
      startedAt: isoOrNull(session.startedAt),
      words: session.words,
      wordSeconds: session.wordSeconds,
    })),
    finishedBooks: rows.finishedBooks.map((f) => ({ book: book(f), finishedAt: iso(f.finishedAt) })),
    readingStatus: rows.readingStatus.map((status) => ({
      book: book(status),
      status: status.status,
      stopped: status.stopped,
      changedAt: iso(status.changedAt),
    })),
    readingGoals: rows.readingGoals.map((g) => ({ fromDay: g.fromDay, minutes: g.minutes, setAt: iso(g.setAt) })),
    readingYearGoals: rows.readingYearGoals.map((goal) => ({
      year: goal.year,
      books: goal.books,
      hours: goal.hours,
      setAt: iso(goal.setAt),
    })),
    readwiseSync: rows.readwiseSync && {
      sent: rows.readwiseSync.sent,
      sentThroughAt: isoOrNull(rows.readwiseSync.sentThroughAt),
      lastSentAt: isoOrNull(rows.readwiseSync.lastSentAt),
      paused: rows.readwiseSync.paused,
      lastError: rows.readwiseSync.lastError,
      nextAttemptAt: isoOrNull(rows.readwiseSync.nextAttemptAt),
    },
    mailAddress: rows.mailAddress && { address: rows.mailAddress.address, createdAt: iso(rows.mailAddress.createdAt) },
    mailWaiting: rows.mailWaiting.map((item) => ({
      kind: item.kind,
      subject: item.subject,
      sender: { name: item.sender.name, address: item.sender.address },
      senderVerified: item.senderVerified,
      fileName: item.fileName,
      size: item.size,
      receivedAt: iso(item.receivedAt),
    })),
    feeds: rows.feeds.map(exportFeed),
    activity: [...rows.activity]
      .sort((a, b) => b.at.getTime() - a.at.getTime())
      .map((e) => ({ event: e.event, at: iso(e.at), ip: e.ip, detail: e.detail })),
  }
}

export function toAccountExport(
  rows: AccountRows,
  { now, origin, titles }: { now: Date; origin: string; titles: ReadonlyMap<string, string> },
) {
  const privateTitles = new Map(rows.privateBooks.map((b) => [b.id, b.title]))
  const book = (key: BookKey): ExportBook =>
    key.userBookId !== null
      ? { slug: privateBookSlug(key.userBookId), title: privateTitles.get(key.userBookId) ?? null }
      : { slug: key.slug ?? '', title: titles.get(key.slug ?? '') ?? null }

  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: iso(now),
    site: origin,
    account: exportAccount(rows.account),
    ...exportSecurityAndConnections(rows),
    ...exportLibraryAndProgress(rows, book),
    ...exportNotesAndAsk(rows, book),
    ...exportActivityAndFeeds(rows, book),
  }
}

export function exportFileName(username: string, now: Date): string {
  return `folio-account-${username}-${now.toISOString().slice(0, 10)}.json`
}
