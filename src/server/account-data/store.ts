import '@tanstack/react-start/server-only'
import type { TextDirection } from '../../shared/content/direction.ts'
import { getEndpoint } from '../ai-endpoint/store.ts'
import type { Db } from '../db.ts'
import { koreaderPlaceOf } from '../koreader/files.ts'
import { mailAddressText } from '../mail-in/address.ts'
import { listApps } from '../oauth/store.ts'
import { identitiesOf } from '../oidc/store.ts'
import { listOpdsKeys } from '../opds/keys.ts'
import { starsOfRow } from '../ratings/store.ts'
import { SESSION_IDLE } from '../sessions.ts'
import { listReplacements } from '../speech/replacements.ts'
import { twoStepState } from '../totp/store.ts'
import { listWebhooks } from '../webhooks/store.ts'
import type { AccountRows, BookKey } from './export.ts'

/** The text of a note page as the export query builds it, a row of `note_page_texts` as JSON. */
interface PageTextJson {
  text: string
  model: string | null
  /** JSON carries the times as text. */
  read_at: string
  current: boolean
  own_text: string | null
  own_at: string | null
}

/** A note's link as the export query builds it, a row of `note_links` as JSON. */
interface NoteLinkJson {
  book_slug: string | null
  user_book_id: string | null
  kind: 'page' | 'passage'
  chapter: string | null
  page: number
  exact: string
  highlight_id: string | null
  in_text: boolean
}

/** Extracts the catalog slug and private book id columns shared by book-scoped tables. */
const bookKey = (row: { book_slug: string | null; user_book_id: string | null }): BookKey => ({
  slug: row.book_slug,
  userBookId: row.user_book_id,
})

type SecurityAndConnectionsRows = Pick<
  AccountRows,
  | 'sessions'
  | 'apiKeys'
  | 'passkeys'
  | 'twoStep'
  | 'identities'
  | 'accessTokens'
  | 'opdsKeys'
  | 'connectedApps'
  | 'githubRepos'
  | 'repoHighlights'
  | 'aiEndpoint'
  | 'webhooks'
  | 'readwiseSync'
>

/** Loads account credentials, sessions, connected services, webhooks and repository data. */
async function readSecurityAndConnections(db: Db, userId: number): Promise<SecurityAndConnectionsRows> {
  const [
    sessions,
    apiKeys,
    passkeys,
    twoStep,
    identities,
    accessTokens,
    opdsKeys,
    connectedApps,
    githubRepos,
    repoHighlights,
    aiEndpoint,
    webhooks,
    [readwiseSync],
  ] = await Promise.all([
    db<AccountRows['sessions']>`
      select user_agent as "userAgent", host(ip) as ip, created_at as "createdAt", last_seen_at as "lastSeenAt",
        expires_at as "expiresAt"
      from sessions
      where user_id = ${userId} and expires_at > now() and last_seen_at > now() - ${SESSION_IDLE}::interval
      order by created_at`,
    db<AccountRows['apiKeys']>`
      select provider, last4, created_at as "createdAt", last_used_at as "lastUsedAt",
        last_validated_at as "lastValidatedAt"
      from api_keys
      where user_id = ${userId} order by provider`,
    db<AccountRows['passkeys']>`
      select name, created_at as "createdAt", last_used_at as "lastUsedAt", backed_up as "backedUp", transports
      from passkeys
      where user_id = ${userId} order by created_at, id`,
    twoStepState(db, userId),
    identitiesOf(db, userId),
    db<AccountRows['accessTokens']>`
      select name, scope, created_at as "createdAt", last_used_at as "lastUsedAt", expires_at as "expiresAt",
        host(ip) as ip, user_agent as "userAgent"
      from access_tokens
      where user_id = ${userId} and expires_at > now()
        and coalesce(last_used_at, created_at) > now() - ${SESSION_IDLE}::interval
      order by created_at, id`,
    listOpdsKeys(db, userId),
    listApps(db, userId),
    db<AccountRows['githubRepos']>`
      select owner, name, ref, added_at as "addedAt", opened_at as "openedAt", gone_at as "goneAt"
      from github_repos
      where user_id = ${userId} order by added_at, id`,
    db<AccountRows['repoHighlights']>`
      select r.owner, r.name, h.path, h.commit_sha as commit, h.exact as text, h.color, h.note,
        h.created_at as "createdAt", h.updated_at as "updatedAt"
      from repo_highlights h join github_repos r on r.id = h.repo_id
      where h.user_id = ${userId} order by r.added_at, r.id, h.path collate "C", h.start_offset, h.id`,
    getEndpoint(db, userId),
    listWebhooks(db, userId),
    db<NonNullable<AccountRows['readwiseSync']>[]>`
      select sent, sent_through_at as "sentThroughAt", last_sent_at as "lastSentAt", paused,
        last_error as "lastError", next_attempt_at as "nextAttemptAt"
      from readwise_sync
      where user_id = ${userId}`,
  ])

  return {
    sessions,
    apiKeys,
    twoStep,
    passkeys,
    identities: identities.map(({ issuer, subject, email, createdAt, lastUsedAt }) => ({
      issuer,
      subject,
      email,
      createdAt,
      lastUsedAt,
    })),
    accessTokens,
    opdsKeys: opdsKeys.map(({ name, createdAt, lastUsedAt }) => ({ name, createdAt, lastUsedAt })),
    connectedApps,
    githubRepos,
    repoHighlights,
    aiEndpoint,
    webhooks,
    readwiseSync: readwiseSync ?? null,
  }
}

interface PrivateBookRow {
  id: string
  title: string
  author: string
  language: string
  status: string
  description: string | null
  isbn: string | null
  publisher: string | null
  published_year: number | null
  series: string | null
  series_number: string | null
  page_progression: TextDirection | null
  text_direction: TextDirection | null
  vertical: boolean
  open_library_work: string | null
  created_at: Date
  ready_at: Date | null
  cover_source: string | null
  cover_width: number | null
  cover_height: number | null
  image_count: string
  format: 'audio' | null
  narrator: string | null
  audio_ms: string | null
  audio_bytes: string | null
  audio_files: number
  article_url: string | null
  article_words: number | null
  archived_at: Date | null
  summary: string | null
  summary_model: string | null
  suggested_shelves: string[]
  ebook_id: string | null
}

/** Loads the reader's private books, joining covers, text chapters and audio chapter metadata. */
async function readPrivateBooks(db: Db, userId: number): Promise<AccountRows['privateBooks']> {
  const [books, chapters, audioChapters] = await Promise.all([
    db<PrivateBookRow[]>`
      select b.id, b.title, b.author, b.language, b.status, b.description, b.isbn, b.publisher, b.published_year,
        b.series, b.series_number, b.page_progression, b.text_direction, b.vertical, b.open_library_work, b.created_at,
        b.ready_at, b.format, b.narrator, b.audio_ms, b.audio_bytes, b.article_url, b.article_words, b.archived_at,
        b.summary, b.summary_model, b.suggested_shelves, b.ebook_id,
        (select count(*)::int from user_book_audio_files f where f.book_id = b.id) as audio_files,
        c.source as cover_source, c.width as cover_width, c.height as cover_height,
        (select count(*) from user_book_images i where i.book_id = b.id) as image_count
      from user_books b left join user_book_covers c on c.book_id = b.id
      where b.user_id = ${userId}
      order by b.created_at`,
    db<{ book_id: string; title: string }[]>`
      select ch.book_id, ch.title from user_book_chapters ch
      join user_books b on b.id = ch.book_id
      where b.user_id = ${userId}
      order by ch.book_id, ch.position`,
    db<{ book_id: string; title: string; duration_ms: number }[]>`
      select c.book_id, c.title, c.duration_ms from user_book_audio_chapters c
      join user_books b on b.id = c.book_id
      where b.user_id = ${userId}
      order by c.book_id, c.position`,
  ])

  const chaptersOf = Map.groupBy(chapters, (c) => c.book_id)
  const audioChaptersOf = Map.groupBy(audioChapters, (c) => c.book_id)

  return books.map((book) => ({
    id: book.id,
    title: book.title,
    author: book.author,
    language: book.language,
    status: book.status,
    chapters: chaptersOf.get(book.id)?.map((c) => c.title) ?? [],
    description: book.description,
    isbn: book.isbn,
    publisher: book.publisher,
    publishedYear: book.published_year,
    series: book.series,
    seriesNumber: book.series_number === null ? null : Number(book.series_number),
    pageProgression: book.page_progression,
    textDirection: book.text_direction,
    vertical: book.vertical,
    openLibraryWork: book.open_library_work,
    cover:
      book.cover_source === null
        ? null
        : { source: book.cover_source, width: book.cover_width ?? 0, height: book.cover_height ?? 0 },
    imageCount: Number(book.image_count),
    articleUrl: book.article_url,
    articleWords: book.article_words,
    archivedAt: book.archived_at,
    summary: book.summary,
    summaryModel: book.summary_model,
    suggestedShelves: book.suggested_shelves,
    audio:
      book.format === 'audio'
        ? {
            narrator: book.narrator,
            lengthMs: Number(book.audio_ms ?? 0),
            bytes: Number(book.audio_bytes ?? 0),
            files: book.audio_files,
            chapters: audioChaptersOf.get(book.id)?.map((c) => ({ title: c.title, durationMs: c.duration_ms })) ?? [],
            ebookId: book.ebook_id,
          }
        : null,
    createdAt: book.created_at,
    readyAt: book.ready_at,
  }))
}

/** Loads the reader's shelves together with the books placed on each shelf. */
async function readShelves(db: Db, userId: number): Promise<AccountRows['shelves']> {
  const [shelves, shelfBooks] = await Promise.all([
    db<{ id: string; name: string; createdAt: Date; rules: unknown }[]>`
      select id, name, created_at as "createdAt", rules from shelves where user_id = ${userId} order by name_key`,
    db<
      {
        shelf_id: string
        book_slug: string | null
        user_book_id: string | null
        added_at: Date
        filed_by_model: boolean
      }[]
    >`
      select shelf_id, book_slug, user_book_id, added_at, filed_by_model from shelf_books
      where user_id = ${userId} order by added_at desc`,
  ])

  const shelfBooksOf = Map.groupBy(shelfBooks, (entry) => entry.shelf_id)
  return shelves.map((shelf) => ({
    ...shelf,
    books: (shelfBooksOf.get(shelf.id) ?? []).map((entry) => ({
      ...bookKey(entry),
      addedAt: entry.added_at,
      filedByModel: entry.filed_by_model,
    })),
  }))
}

type BooksAndLibraryRows = Pick<
  AccountRows,
  | 'readerSettings'
  | 'privateBooks'
  | 'shelves'
  | 'removedBooks'
  | 'ratings'
  | 'koreaderFiles'
  | 'listenQueue'
  | 'organiseSuggestions'
>

/** Loads reader preferences, private books with chapters, shelves, ratings, KOReader links and queue state. */
async function readBooksAndLibrary(db: Db, userId: number): Promise<BooksAndLibraryRows> {
  const [settings, privateBooks, listenQueue, koreaderFiles, shelves, removedBooks, ratings, organiseSuggestions] =
    await Promise.all([
      db<{ settings: Record<string, unknown> }[]>`select settings from reader_settings where user_id = ${userId}`,
      readPrivateBooks(db, userId),
      db<AccountRows['listenQueue']>`
      select book_slug as slug, user_book_id as "userBookId", position, added_at as "addedAt"
      from listen_queue where user_id = ${userId} order by position`,
      db<
        {
          user_book_id: string
          partial_md5: string
          name_md5: string
          format: string
          linked_at: Date
          ko_progress: string | null
          ko_percentage: number | null
          ko_device_id: string | null
          ko_at: Date | null
        }[]
      >`
      select user_book_id, partial_md5, name_md5, format, linked_at, ko_progress, ko_percentage, ko_device_id, ko_at
      from koreader_files where user_id = ${userId} order by linked_at, user_book_id`,
      readShelves(db, userId),
      db<{ book_slug: string; removed_at: Date }[]>`
      select book_slug, removed_at from removed_books where user_id = ${userId} order by removed_at desc, book_slug`,
      db<AccountRows['ratings']>`
      select book_slug as slug, user_book_id as "userBookId", ${starsOfRow(db)}, rated_at as "ratedAt"
      from book_ratings
      where user_id = ${userId} order by rated_at desc, book_slug, user_book_id`,
      db<AccountRows['organiseSuggestions']>`
      select h.book_slug as slug, coalesce(i.user_book_id, h.user_book_id) as "userBookId", h.exact as passage,
        i.names, i.state, i.created_at as "createdAt"
      from organise_items i left join highlights h on h.id = i.highlight_id
      where i.user_id = ${userId} order by i.created_at desc, i.id`,
    ])

  return {
    readerSettings: settings[0]?.settings ?? null,
    privateBooks,
    listenQueue,
    koreaderFiles: koreaderFiles.map((file) => ({
      slug: null,
      userBookId: file.user_book_id,
      partialMd5: file.partial_md5,
      nameMd5: file.name_md5,
      format: file.format,
      linkedAt: file.linked_at,
      koreaderPlace: koreaderPlaceOf(file),
    })),
    shelves,
    removedBooks: removedBooks.map((r) => ({ slug: r.book_slug, userBookId: null, removedAt: r.removed_at })),
    ratings,
    organiseSuggestions,
  }
}

/** Loads highlights together with their daily-review schedule state when present. */
async function readHighlights(db: Db, userId: number): Promise<AccountRows['highlights']> {
  const highlights = await db<
    {
      book_slug: string | null
      user_book_id: string | null
      chapter: string | null
      page: number
      exact: string
      color: string
      style: string
      note: string | null
      tags: string[]
      created_at: Date
      updated_at: Date
      due_at: Date | null
      reviewed_at: Date | null
      retired_at: Date | null
    }[]
  >`
    select h.book_slug, h.user_book_id, h.chapter, h.page, h.exact, h.color, h.style, h.note, h.tags,
      h.created_at, h.updated_at, r.due_at, r.reviewed_at, r.retired_at
    from highlights h left join highlight_reviews r on r.highlight_id = h.id
    where h.user_id = ${userId} order by h.created_at`

  return highlights.map((highlight) => ({
    ...bookKey(highlight),
    chapter: highlight.chapter,
    page: highlight.page,
    text: highlight.exact,
    color: highlight.color,
    style: highlight.style,
    note: highlight.note,
    tags: highlight.tags,
    createdAt: highlight.created_at,
    updatedAt: highlight.updated_at,
    review:
      highlight.due_at && highlight.reviewed_at
        ? { dueAt: highlight.due_at, reviewedAt: highlight.reviewed_at, retiredAt: highlight.retired_at }
        : null,
  }))
}

/** Loads handwritten notes with their ordered pages, handwriting transcriptions and book link. */
async function readNotes(db: Db, userId: number): Promise<AccountRows['notes']> {
  const notes = await db<
    {
      title: string | null
      pages: unknown[]
      page_texts: (PageTextJson | null)[]
      created_at: Date
      updated_at: Date
      link: NoteLinkJson | null
    }[]
  >`
    select n.title, n.created_at, n.updated_at,
      coalesce(
        (select json_agg(p.page order by p.position) from note_pages p where p.note_id = n.id),
        '[]'
      ) as pages,
      coalesce(
        (select json_agg(
            case when t.page_id is null then null else json_build_object(
              'text', t.text, 'model', t.model, 'read_at', t.read_at,
              'current', t.page_md5 = md5((p.page - 'template')::text),
              'own_text', t.own_text, 'own_at', t.own_at
            ) end
            order by p.position)
         from note_pages p left join note_page_texts t on t.page_id = p.id where p.note_id = n.id),
        '[]'
      ) as page_texts,
      case when l.note_id is null then null else json_build_object(
        'book_slug', l.book_slug, 'user_book_id', l.user_book_id, 'kind', l.kind, 'chapter', l.chapter,
        'page', l.page, 'exact', l.exact, 'highlight_id', l.highlight_id,
        'in_text', l.strip_height is not null
      ) end as link
    from notes n left join note_links l on l.note_id = n.id
    where n.user_id = ${userId} order by n.created_at, n.id`

  return notes.map((note) => ({
    title: note.title,
    pages: note.pages,
    pageTexts: note.page_texts.map(
      (read) =>
        read && {
          text: read.text,
          model: read.model,
          readAt: new Date(read.read_at),
          current: read.current,
          ownText: read.own_text,
          ownAt: read.own_at === null ? null : new Date(read.own_at),
        },
    ),
    createdAt: note.created_at,
    updatedAt: note.updated_at,
    link: note.link && {
      ...bookKey(note.link),
      kind: note.link.kind,
      chapter: note.link.chapter,
      page: note.link.page,
      passage: note.link.exact,
      highlightId: note.link.highlight_id,
      inText: note.link.in_text,
    },
  }))
}

type AnnotationsRows = Pick<
  AccountRows,
  'highlights' | 'bookmarks' | 'audioBookmarks' | 'bookNotes' | 'journal' | 'notes'
>

/** Loads highlights, bookmarks, audio bookmarks, book notes, journals and handwritten notes. */
async function readAnnotations(db: Db, userId: number): Promise<AnnotationsRows> {
  const [highlights, bookmarks, audioBookmarks, bookNotes, journal, notes] = await Promise.all([
    readHighlights(db, userId),
    db<AccountRows['bookmarks']>`
      select book_slug as slug, user_book_id as "userBookId", chapter, page, exact as text, created_at as "createdAt"
      from bookmarks
      where user_id = ${userId} order by created_at`,
    db<AccountRows['audioBookmarks']>`
      select book_slug as slug, user_book_id as "userBookId", kind, episode, position_ms as "positionMs", chapter,
        page, exact as text, note, created_at as "createdAt"
      from audio_bookmarks where user_id = ${userId} order by created_at`,
    db<AccountRows['bookNotes']>`
      select book_slug as slug, user_book_id as "userBookId", body, created_at as "createdAt",
        updated_at as "updatedAt"
      from book_notes
      where user_id = ${userId} order by updated_at desc, id`,
    db<AccountRows['journal']>`
      select book_slug as slug, user_book_id as "userBookId", day::text as day, body, source, question,
        created_at as "createdAt", updated_at as "updatedAt"
      from journal_entries where user_id = ${userId} order by day desc, created_at desc, id`,
    readNotes(db, userId),
  ])

  return { highlights, bookmarks, audioBookmarks, bookNotes, journal, notes }
}

type StudyAndAskRows = Pick<
  AccountRows,
  | 'flashcards'
  | 'flashcardReviews'
  | 'vocabulary'
  | 'xray'
  | 'askThreads'
  | 'quizResults'
  | 'studyGuides'
  | 'askPrompts'
>

/** Loads flashcards, vocabulary, X-Ray chapters, Ask history, quizzes, study guides and custom prompts. */
async function readStudyAndAsk(db: Db, userId: number): Promise<StudyAndAskRows> {
  const [flashcards, flashcardReviews, vocabulary, xray, askThreads, quizResults, studyGuides, askPrompts] =
    await Promise.all([
      db<AccountRows['flashcards']>`
        select book_slug as slug, user_book_id as "userBookId", front, back, chapter, page, box, fsrs,
          due_at as "dueAt", created_at as "createdAt"
        from flashcards
        where user_id = ${userId} order by created_at, id`,
      db<AccountRows['flashcardReviews']>`
        select f.book_slug as slug, f.user_book_id as "userBookId", f.front, r.grade,
          r.reviewed_at as "reviewedAt", r.revlog
        from flashcard_reviews r join flashcards f on f.id = r.card_id
        where r.user_id = ${userId} order by r.reviewed_at, r.id`,
      db<AccountRows['vocabulary']>`
        select book_slug as slug, user_book_id as "userBookId", term, lemma, language, sentence, definition, chapter,
          page, lookups, created_at as "createdAt", last_looked_up_at as "lastLookedUpAt"
        from vocabulary_words where user_id = ${userId} order by created_at, id`,
      db<AccountRows['xray']>`
        select book_slug as slug, user_book_id as "userBookId", chapter_index as chapter, to_page as "toPage", model,
          entries, created_at as "createdAt"
        from xray_chapters where user_id = ${userId} order by book_slug, user_book_id, chapter_index`,
      db<AccountRows['askThreads']>`
        select book_slug as slug, user_book_id as "userBookId", title, thread, created_at as "createdAt",
          updated_at as "updatedAt"
        from ask_threads where user_id = ${userId} order by updated_at desc, id`,
      db<AccountRows['quizResults']>`
        select id, book_slug as slug, user_book_id as "userBookId", chapter, page, chapter_index as "chapterIndex",
          span, correct, total, questions, follow_up_of as "followUpOf", created_at as "createdAt"
        from quiz_results where user_id = ${userId} order by created_at desc, id`,
      db<AccountRows['studyGuides']>`
        select book_slug as slug, user_book_id as "userBookId", chapter, page, body as text, citations,
          created_at as "createdAt"
        from study_guides where user_id = ${userId} order by created_at desc, id`,
      db<AccountRows['askPrompts']>`
        select name, applies_to as "appliesTo", instruction, position, created_at as "createdAt",
          updated_at as "updatedAt"
        from ask_prompts
        where user_id = ${userId} order by position, created_at, id`,
    ])

  return { flashcards, flashcardReviews, vocabulary, xray, askThreads, quizResults, studyGuides, askPrompts }
}

type ReadingActivityRows = Pick<
  AccountRows,
  | 'readingPlaces'
  | 'listeningPlaces'
  | 'readingTime'
  | 'readingSessions'
  | 'finishedBooks'
  | 'readingStatus'
  | 'readingGoals'
  | 'readingYearGoals'
  | 'speechUsage'
  | 'speechReplacements'
>

/** Loads reading and listening places, time logs, finished books, statuses, goals and speech data. */
async function readReadingActivity(db: Db, userId: number): Promise<ReadingActivityRows> {
  const [
    readingPlaces,
    listeningPlaces,
    speechUsage,
    speechReplacements,
    readingTime,
    readingSessions,
    finishedBooks,
    readingStatus,
    readingGoals,
    readingYearGoals,
  ] = await Promise.all([
    db<AccountRows['readingPlaces']>`
      select book_slug as slug, user_book_id as "userBookId", chapter, page, at, device from reading_places
      where user_id = ${userId} order by at desc`,
    db<AccountRows['listeningPlaces']>`
      select book_slug as slug, user_book_id as "userBookId", kind, episode, position_ms as "positionMs", chapter,
        page, at, device
      from listening_places
      where user_id = ${userId} order by at desc`,
    db<AccountRows['speechUsage']>`
      select minute, characters, other_characters as "otherCharacters", requests
      from speech_usage where user_id = ${userId} order by minute`,
    listReplacements(db, userId),
    db<{ day: string; reading: string; listening: string }[]>`
      select day::text as day,
        coalesce(sum(seconds) filter (where kind = 'reading'), 0) as reading,
        coalesce(sum(seconds) filter (where kind = 'listening'), 0) as listening
      from reading_time where user_id = ${userId} group by day order by day desc`,
    db<AccountRows['readingSessions']>`
      select id, kind, day::text as day, seconds, book_slug as slug, user_book_id as "userBookId",
        started_at as "startedAt", words, word_seconds as "wordSeconds"
      from reading_time where user_id = ${userId}
      order by day desc, started_at desc nulls last, updated_at desc, id`,
    db<AccountRows['finishedBooks']>`
      select book_slug as slug, user_book_id as "userBookId", finished_at as "finishedAt" from book_reads
      where user_id = ${userId} order by finished_at desc, id`,
    db<
      {
        book_slug: string | null
        user_book_id: string | null
        status: string
        stopped_chapter: string | null
        stopped_page: number | null
        changed_at: Date
      }[]
    >`
      select book_slug, user_book_id, status, stopped_chapter, stopped_page, changed_at from book_status
      where user_id = ${userId} order by changed_at desc, book_slug, user_book_id`,
    db<AccountRows['readingGoals']>`
      select from_day::text as "fromDay", minutes, set_at as "setAt" from reading_goals
      where user_id = ${userId} order by from_day desc`,
    db<AccountRows['readingYearGoals']>`
      select year, books, hours, set_at as "setAt" from reading_year_goals where user_id = ${userId} order by year`,
  ])

  return {
    readingPlaces,
    listeningPlaces,
    speechUsage,
    speechReplacements,
    readingTime: readingTime.map((day) => ({
      day: day.day,
      readingSeconds: Number(day.reading),
      listeningSeconds: Number(day.listening),
    })),
    readingSessions,
    finishedBooks,
    readingStatus: readingStatus.map((status) => ({
      ...bookKey(status),
      status: status.status,
      stopped: status.stopped_page === null ? null : { chapter: status.stopped_chapter, page: status.stopped_page },
      changedAt: status.changed_at,
    })),
    readingGoals,
    readingYearGoals,
  }
}

type MailAndFeedsRows = Pick<AccountRows, 'mailAddress' | 'mailWaiting' | 'feeds' | 'activity'>

/** Loads Email-to-Folio state, followed feeds with items and account audit history. */
async function readMailAndFeeds(db: Db, userId: number): Promise<MailAndFeedsRows> {
  const [[mailAddress], mailWaiting, feeds, feedItems, activity] = await Promise.all([
    db<{ token: string; created_at: Date }[]>`select token, created_at from mail_addresses where user_id = ${userId}`,
    db<
      {
        kind: string
        subject: string
        sender_name: string
        sender_address: string
        sender_verified: boolean
        file_name: string | null
        bytes: number
        received_at: Date
      }[]
    >`
      select kind, subject, sender_name, sender_address, sender_verified, file_name, bytes, received_at from mail_items
      where user_id = ${userId} order by received_at, id`,
    db<
      {
        id: string
        url: string
        site_url: string | null
        title: string
        created_at: Date
        checked_at: Date | null
      }[]
    >`select id, url, site_url, title, created_at, checked_at from feeds where user_id = ${userId} order by created_at, id`,
    db<
      {
        feed_id: string
        title: string
        url: string | null
        state: string
        published_at: Date | null
        found_at: Date
      }[]
    >`
      select feed_id, title, url, state, published_at, found_at from feed_items
      where user_id = ${userId} order by found_at desc, published_at desc nulls last, id`,
    db<AccountRows['activity']>`
      select event, at, host(ip) as ip, detail from audit_events
      where user_id = ${userId} order by at desc, id desc`,
  ])

  const feedItemsOf = Map.groupBy(feedItems, (item) => item.feed_id)

  return {
    mailAddress: mailAddress
      ? { address: mailAddressText(mailAddress.token), createdAt: mailAddress.created_at }
      : null,
    mailWaiting: mailWaiting.map((item) => ({
      kind: item.kind,
      subject: item.subject,
      sender: { name: item.sender_name, address: item.sender_address },
      senderVerified: item.sender_verified,
      fileName: item.file_name,
      size: item.bytes,
      receivedAt: item.received_at,
    })),
    feeds: feeds.map((feed) => ({
      url: feed.url,
      siteUrl: feed.site_url,
      title: feed.title,
      followedAt: feed.created_at,
      checkedAt: feed.checked_at,
      items: (feedItemsOf.get(feed.id) ?? []).map((item) => ({
        title: item.title,
        url: item.url,
        state: item.state,
        publishedAt: item.published_at,
        foundAt: item.found_at,
      })),
    })),
    activity,
  }
}

export async function readAccount(db: Db, userId: number): Promise<AccountRows | null> {
  const [account] = await db<AccountRows['account'][]>`
    select username, role, created_at as "createdAt", password_changed_at as "passwordChangedAt",
      ai_model as "aiModel", speech_model as "speechModel", notes_page_color as "notesPageColor", email,
      email_verified_at as "emailVerifiedAt", email_bounced_at as "emailBouncedAt", time_zone as "timeZone", locale,
      save_words as "saveWords", keep_ask_history as "keepAskHistory", summarise_articles as "summariseArticles",
      file_articles as "fileArticles", look_up_titles as "lookUpTitles", daily_review_size as "dailyReviewSize"
    from users where id = ${userId}`
  if (!account) return null

  const [securityAndConnections, booksAndLibrary, annotations, studyAndAsk, readingActivity, mailAndFeeds] =
    await Promise.all([
      readSecurityAndConnections(db, userId),
      readBooksAndLibrary(db, userId),
      readAnnotations(db, userId),
      readStudyAndAsk(db, userId),
      readReadingActivity(db, userId),
      readMailAndFeeds(db, userId),
    ])

  return {
    account,
    ...securityAndConnections,
    ...booksAndLibrary,
    ...annotations,
    ...studyAndAsk,
    ...readingActivity,
    ...mailAndFeeds,
  }
}
