import '@tanstack/react-start/server-only'
import type { TextDirection } from '../../shared/content/direction.ts'
import type { TokenScope } from '../access-tokens/input.ts'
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
    db<{ user_agent: string | null; ip: string | null; created_at: Date; last_seen_at: Date; expires_at: Date }[]>`
      select user_agent, host(ip) as ip, created_at, last_seen_at, expires_at from sessions
      where user_id = ${userId} and expires_at > now() and last_seen_at > now() - ${SESSION_IDLE}::interval
      order by created_at`,
    db<
      {
        provider: string
        last4: string
        created_at: Date
        last_used_at: Date | null
        last_validated_at: Date | null
      }[]
    >`
      select provider, last4, created_at, last_used_at, last_validated_at from api_keys
      where user_id = ${userId} order by provider`,
    db<{ name: string; created_at: Date; last_used_at: Date | null; backed_up: boolean; transports: string[] }[]>`
      select name, created_at, last_used_at, backed_up, transports from passkeys
      where user_id = ${userId} order by created_at, id`,
    twoStepState(db, userId),
    identitiesOf(db, userId),
    db<
      {
        name: string
        scope: TokenScope
        created_at: Date
        last_used_at: Date | null
        expires_at: Date
        ip: string | null
        user_agent: string | null
      }[]
    >`
      select name, scope, created_at, last_used_at, expires_at, host(ip) as ip, user_agent from access_tokens
      where user_id = ${userId} and expires_at > now()
        and coalesce(last_used_at, created_at) > now() - ${SESSION_IDLE}::interval
      order by created_at, id`,
    listOpdsKeys(db, userId),
    listApps(db, userId),
    db<
      {
        owner: string
        name: string
        ref: string | null
        added_at: Date
        opened_at: Date | null
        gone_at: Date | null
      }[]
    >`
      select owner, name, ref, added_at, opened_at, gone_at from github_repos
      where user_id = ${userId} order by added_at, id`,
    db<
      {
        owner: string
        name: string
        path: string
        commit_sha: string
        exact: string
        color: string
        note: string | null
        created_at: Date
        updated_at: Date
      }[]
    >`
      select r.owner, r.name, h.path, h.commit_sha, h.exact, h.color, h.note, h.created_at, h.updated_at
      from repo_highlights h join github_repos r on r.id = h.repo_id
      where h.user_id = ${userId} order by r.added_at, r.id, h.path collate "C", h.start_offset, h.id`,
    getEndpoint(db, userId),
    listWebhooks(db, userId),
    db<
      {
        sent: number
        sent_through_at: Date | null
        last_sent_at: Date | null
        paused: string | null
        last_error: string | null
        next_attempt_at: Date | null
      }[]
    >`
      select sent, sent_through_at, last_sent_at, paused, last_error, next_attempt_at from readwise_sync
      where user_id = ${userId}`,
  ])

  return {
    sessions: sessions.map((session) => ({
      userAgent: session.user_agent,
      ip: session.ip,
      createdAt: session.created_at,
      lastSeenAt: session.last_seen_at,
      expiresAt: session.expires_at,
    })),
    apiKeys: apiKeys.map((apiKey) => ({
      provider: apiKey.provider,
      last4: apiKey.last4,
      createdAt: apiKey.created_at,
      lastUsedAt: apiKey.last_used_at,
      lastValidatedAt: apiKey.last_validated_at,
    })),
    twoStep,
    passkeys: passkeys.map((passkey) => ({
      name: passkey.name,
      createdAt: passkey.created_at,
      lastUsedAt: passkey.last_used_at,
      backedUp: passkey.backed_up,
      transports: passkey.transports,
    })),
    identities: identities.map(({ issuer, subject, email, createdAt, lastUsedAt }) => ({
      issuer,
      subject,
      email,
      createdAt,
      lastUsedAt,
    })),
    accessTokens: accessTokens.map((accessToken) => ({
      name: accessToken.name,
      scope: accessToken.scope,
      createdAt: accessToken.created_at,
      lastUsedAt: accessToken.last_used_at,
      expiresAt: accessToken.expires_at,
      ip: accessToken.ip,
      userAgent: accessToken.user_agent,
    })),
    opdsKeys: opdsKeys.map(({ name, createdAt, lastUsedAt }) => ({ name, createdAt, lastUsedAt })),
    connectedApps,
    githubRepos: githubRepos.map((repo) => ({
      owner: repo.owner,
      name: repo.name,
      ref: repo.ref,
      addedAt: repo.added_at,
      openedAt: repo.opened_at,
      goneAt: repo.gone_at,
    })),
    repoHighlights: repoHighlights.map((highlight) => ({
      owner: highlight.owner,
      name: highlight.name,
      path: highlight.path,
      commit: highlight.commit_sha,
      text: highlight.exact,
      color: highlight.color,
      note: highlight.note,
      createdAt: highlight.created_at,
      updatedAt: highlight.updated_at,
    })),
    aiEndpoint,
    webhooks,
    readwiseSync: readwiseSync
      ? {
          sent: readwiseSync.sent,
          sentThroughAt: readwiseSync.sent_through_at,
          lastSentAt: readwiseSync.last_sent_at,
          paused: readwiseSync.paused,
          lastError: readwiseSync.last_error,
          nextAttemptAt: readwiseSync.next_attempt_at,
        }
      : null,
  }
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
  const [
    settings,
    books,
    chapters,
    audioChapters,
    listenQueue,
    koreaderFiles,
    shelves,
    shelfBooks,
    removedBooks,
    ratings,
    organiseSuggestions,
  ] = await Promise.all([
    db<{ settings: Record<string, unknown> }[]>`select settings from reader_settings where user_id = ${userId}`,
    db<
      {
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
      }[]
    >`
      select b.id, b.title, b.author, b.language, b.status, b.description, b.isbn, b.publisher, b.published_year,
        b.series, b.series_number, b.page_progression, b.text_direction, b.vertical, b.open_library_work, b.created_at, b.ready_at, b.format, b.narrator, b.audio_ms, b.audio_bytes,
        b.article_url, b.article_words, b.archived_at, b.summary, b.summary_model, b.suggested_shelves, b.ebook_id,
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
    db<{ book_slug: string | null; user_book_id: string | null; position: number; added_at: Date }[]>`
      select book_slug, user_book_id, position, added_at from listen_queue where user_id = ${userId} order by position`,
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
    db<{ id: string; name: string; created_at: Date; rules: unknown }[]>`
      select id, name, created_at, rules from shelves where user_id = ${userId} order by name_key`,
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
    db<{ book_slug: string; removed_at: Date }[]>`
      select book_slug, removed_at from removed_books where user_id = ${userId} order by removed_at desc, book_slug`,
    db<{ book_slug: string | null; user_book_id: string | null; stars: number; rated_at: Date }[]>`
      select book_slug, user_book_id, ${starsOfRow(db)}, rated_at from book_ratings
      where user_id = ${userId} order by rated_at desc, book_slug, user_book_id`,
    db<
      {
        book_slug: string | null
        user_book_id: string | null
        passage: string | null
        names: string[]
        state: string
        created_at: Date
      }[]
    >`
      select h.book_slug, coalesce(i.user_book_id, h.user_book_id) as user_book_id, h.exact as passage, i.names, i.state,
        i.created_at
      from organise_items i left join highlights h on h.id = i.highlight_id
      where i.user_id = ${userId} order by i.created_at desc, i.id`,
  ])

  const chaptersOf = Map.groupBy(chapters, (c) => c.book_id)
  const audioChaptersOf = Map.groupBy(audioChapters, (c) => c.book_id)
  const shelfBooksOf = Map.groupBy(shelfBooks, (entry) => entry.shelf_id)

  return {
    readerSettings: settings[0]?.settings ?? null,
    privateBooks: books.map((book) => ({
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
    })),
    listenQueue: listenQueue.map((row) => ({ ...bookKey(row), position: row.position, addedAt: row.added_at })),
    koreaderFiles: koreaderFiles.map((file) => ({
      slug: null,
      userBookId: file.user_book_id,
      partialMd5: file.partial_md5,
      nameMd5: file.name_md5,
      format: file.format,
      linkedAt: file.linked_at,
      koreaderPlace: koreaderPlaceOf(file),
    })),
    shelves: shelves.map((shelf) => ({
      id: shelf.id,
      name: shelf.name,
      createdAt: shelf.created_at,
      rules: shelf.rules,
      books: (shelfBooksOf.get(shelf.id) ?? []).map((entry) => ({
        ...bookKey(entry),
        addedAt: entry.added_at,
        filedByModel: entry.filed_by_model,
      })),
    })),
    removedBooks: removedBooks.map((r) => ({ slug: r.book_slug, userBookId: null, removedAt: r.removed_at })),
    ratings: ratings.map((r) => ({ ...bookKey(r), stars: r.stars, ratedAt: r.rated_at })),
    organiseSuggestions: organiseSuggestions.map((item) => ({
      ...bookKey(item),
      passage: item.passage,
      names: item.names,
      state: item.state,
      createdAt: item.created_at,
    })),
  }
}

type AnnotationsRows = Pick<
  AccountRows,
  'highlights' | 'bookmarks' | 'audioBookmarks' | 'bookNotes' | 'journal' | 'notes'
>

/** Loads highlights, bookmarks, audio bookmarks, book notes, journals and handwritten notes. */
async function readAnnotations(db: Db, userId: number): Promise<AnnotationsRows> {
  const [highlights, bookmarks, audioBookmarks, bookNotes, journal, notes] = await Promise.all([
    db<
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
      where h.user_id = ${userId} order by h.created_at`,
    db<
      {
        book_slug: string | null
        user_book_id: string | null
        chapter: string | null
        page: number
        exact: string
        created_at: Date
      }[]
    >`
      select book_slug, user_book_id, chapter, page, exact, created_at from bookmarks
      where user_id = ${userId} order by created_at`,
    db<
      {
        book_slug: string | null
        user_book_id: string | null
        kind: string
        episode: string | null
        position_ms: number | null
        chapter: string | null
        page: number | null
        exact: string | null
        note: string | null
        created_at: Date
      }[]
    >`
      select book_slug, user_book_id, kind, episode, position_ms, chapter, page, exact, note, created_at
      from audio_bookmarks where user_id = ${userId} order by created_at`,
    db<{ book_slug: string | null; user_book_id: string | null; body: string; created_at: Date; updated_at: Date }[]>`
      select book_slug, user_book_id, body, created_at, updated_at from book_notes
      where user_id = ${userId} order by updated_at desc, id`,
    db<
      {
        book_slug: string | null
        user_book_id: string | null
        day: string
        body: string
        source: string
        question: string | null
        created_at: Date
        updated_at: Date
      }[]
    >`
      select book_slug, user_book_id, day::text as day, body, source, question, created_at, updated_at
      from journal_entries where user_id = ${userId} order by day desc, created_at desc, id`,
    db<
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
      where n.user_id = ${userId} order by n.created_at, n.id`,
  ])

  return {
    highlights: highlights.map((highlight) => ({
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
    })),
    bookmarks: bookmarks.map((bookmark) => ({
      ...bookKey(bookmark),
      chapter: bookmark.chapter,
      page: bookmark.page,
      text: bookmark.exact,
      createdAt: bookmark.created_at,
    })),
    audioBookmarks: audioBookmarks.map((audioBookmark) => ({
      ...bookKey(audioBookmark),
      kind: audioBookmark.kind,
      episode: audioBookmark.episode,
      positionMs: audioBookmark.position_ms,
      chapter: audioBookmark.chapter,
      page: audioBookmark.page,
      text: audioBookmark.exact,
      note: audioBookmark.note,
      createdAt: audioBookmark.created_at,
    })),
    bookNotes: bookNotes.map((note) => ({
      ...bookKey(note),
      body: note.body,
      createdAt: note.created_at,
      updatedAt: note.updated_at,
    })),
    journal: journal.map((entry) => ({
      ...bookKey(entry),
      day: entry.day,
      body: entry.body,
      source: entry.source,
      question: entry.question,
      createdAt: entry.created_at,
      updatedAt: entry.updated_at,
    })),
    notes: notes.map((note) => ({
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
    })),
  }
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
      db<
        {
          book_slug: string | null
          user_book_id: string | null
          front: string
          back: string
          chapter: string | null
          page: number | null
          box: number
          fsrs: unknown
          due_at: Date
          created_at: Date
        }[]
      >`
        select book_slug, user_book_id, front, back, chapter, page, box, fsrs, due_at, created_at from flashcards
        where user_id = ${userId} order by created_at, id`,
      db<
        {
          book_slug: string | null
          user_book_id: string | null
          front: string
          grade: number
          reviewed_at: Date
          revlog: unknown
        }[]
      >`
        select f.book_slug, f.user_book_id, f.front, r.grade, r.reviewed_at, r.revlog
        from flashcard_reviews r join flashcards f on f.id = r.card_id
        where r.user_id = ${userId} order by r.reviewed_at, r.id`,
      db<
        {
          book_slug: string | null
          user_book_id: string | null
          term: string
          lemma: string | null
          language: string
          sentence: string | null
          definition: string
          chapter: string | null
          page: number
          lookups: number
          created_at: Date
          last_looked_up_at: Date
        }[]
      >`
        select book_slug, user_book_id, term, lemma, language, sentence, definition, chapter, page, lookups, created_at,
          last_looked_up_at
        from vocabulary_words where user_id = ${userId} order by created_at, id`,
      db<
        {
          book_slug: string | null
          user_book_id: string | null
          chapter_index: number
          to_page: number | null
          model: string
          entries: unknown
          created_at: Date
        }[]
      >`
        select book_slug, user_book_id, chapter_index, to_page, model, entries, created_at
        from xray_chapters where user_id = ${userId} order by book_slug, user_book_id, chapter_index`,
      db<
        {
          book_slug: string | null
          user_book_id: string | null
          title: string
          thread: unknown
          created_at: Date
          updated_at: Date
        }[]
      >`
        select book_slug, user_book_id, title, thread, created_at, updated_at
        from ask_threads where user_id = ${userId} order by updated_at desc, id`,
      db<
        {
          id: string
          book_slug: string | null
          user_book_id: string | null
          chapter: string | null
          page: number
          chapter_index: number
          span: string
          correct: number
          total: number
          questions: unknown
          follow_up_of: string | null
          created_at: Date
        }[]
      >`
        select id, book_slug, user_book_id, chapter, page, chapter_index, span, correct, total, questions, follow_up_of,
          created_at
        from quiz_results where user_id = ${userId} order by created_at desc, id`,
      db<
        {
          book_slug: string | null
          user_book_id: string | null
          chapter: string | null
          page: number
          body: string
          citations: unknown
          created_at: Date
        }[]
      >`
        select book_slug, user_book_id, chapter, page, body, citations, created_at
        from study_guides where user_id = ${userId} order by created_at desc, id`,
      db<
        {
          name: string
          applies_to: string
          instruction: string
          position: number
          created_at: Date
          updated_at: Date
        }[]
      >`
        select name, applies_to, instruction, position, created_at, updated_at from ask_prompts
        where user_id = ${userId} order by position, created_at, id`,
    ])

  return {
    flashcards: flashcards.map((flashcard) => ({
      ...bookKey(flashcard),
      front: flashcard.front,
      back: flashcard.back,
      chapter: flashcard.chapter,
      page: flashcard.page,
      box: flashcard.box,
      fsrs: flashcard.fsrs,
      dueAt: flashcard.due_at,
      createdAt: flashcard.created_at,
    })),
    flashcardReviews: flashcardReviews.map((review) => ({
      ...bookKey(review),
      front: review.front,
      grade: review.grade,
      reviewedAt: review.reviewed_at,
      revlog: review.revlog,
    })),
    vocabulary: vocabulary.map((word) => ({
      ...bookKey(word),
      term: word.term,
      lemma: word.lemma,
      language: word.language,
      sentence: word.sentence,
      definition: word.definition,
      chapter: word.chapter,
      page: word.page,
      lookups: word.lookups,
      createdAt: word.created_at,
      lastLookedUpAt: word.last_looked_up_at,
    })),
    xray: xray.map((chapter) => ({
      ...bookKey(chapter),
      chapter: chapter.chapter_index,
      toPage: chapter.to_page,
      model: chapter.model,
      entries: chapter.entries,
      createdAt: chapter.created_at,
    })),
    askThreads: askThreads.map((kept) => ({
      ...bookKey(kept),
      title: kept.title,
      thread: kept.thread,
      createdAt: kept.created_at,
      updatedAt: kept.updated_at,
    })),
    quizResults: quizResults.map((quiz) => ({
      ...bookKey(quiz),
      id: quiz.id,
      chapter: quiz.chapter,
      page: quiz.page,
      chapterIndex: quiz.chapter_index,
      span: quiz.span,
      correct: quiz.correct,
      total: quiz.total,
      questions: quiz.questions,
      followUpOf: quiz.follow_up_of,
      createdAt: quiz.created_at,
    })),
    studyGuides: studyGuides.map((guide) => ({
      ...bookKey(guide),
      chapter: guide.chapter,
      page: guide.page,
      text: guide.body,
      citations: guide.citations,
      createdAt: guide.created_at,
    })),
    askPrompts: askPrompts.map((askPrompt) => ({
      name: askPrompt.name,
      appliesTo: askPrompt.applies_to,
      instruction: askPrompt.instruction,
      position: askPrompt.position,
      createdAt: askPrompt.created_at,
      updatedAt: askPrompt.updated_at,
    })),
  }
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
    db<
      {
        book_slug: string | null
        user_book_id: string | null
        chapter: string | null
        page: number
        at: Date
        device: string
      }[]
    >`
      select book_slug, user_book_id, chapter, page, at, device from reading_places
      where user_id = ${userId} order by at desc`,
    db<
      {
        book_slug: string | null
        user_book_id: string | null
        kind: string
        episode: string | null
        position_ms: number | null
        chapter: string | null
        page: number | null
        at: Date
        device: string
      }[]
    >`
      select book_slug, user_book_id, kind, episode, position_ms, chapter, page, at, device from listening_places
      where user_id = ${userId} order by at desc`,
    db<{ minute: Date; characters: number; otherCharacters: number; requests: number }[]>`
      select minute, characters, other_characters as "otherCharacters", requests
      from speech_usage where user_id = ${userId} order by minute`,
    listReplacements(db, userId),
    db<{ day: string; reading: string; listening: string }[]>`
      select day::text as day,
        coalesce(sum(seconds) filter (where kind = 'reading'), 0) as reading,
        coalesce(sum(seconds) filter (where kind = 'listening'), 0) as listening
      from reading_time where user_id = ${userId} group by day order by day desc`,
    db<
      {
        id: string
        kind: string
        day: string
        seconds: number
        book_slug: string | null
        user_book_id: string | null
        started_at: Date | null
        words: number
        word_seconds: number
      }[]
    >`
      select id, kind, day::text as day, seconds, book_slug, user_book_id, started_at, words, word_seconds
      from reading_time where user_id = ${userId}
      order by day desc, started_at desc nulls last, updated_at desc, id`,
    db<{ book_slug: string | null; user_book_id: string | null; finished_at: Date }[]>`
      select book_slug, user_book_id, finished_at from book_reads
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
    db<{ from_day: string; minutes: number; set_at: Date }[]>`
      select from_day::text as from_day, minutes, set_at from reading_goals
      where user_id = ${userId} order by from_day desc`,
    db<{ year: number; books: number | null; hours: number | null; set_at: Date }[]>`
      select year, books, hours, set_at from reading_year_goals where user_id = ${userId} order by year`,
  ])

  return {
    readingPlaces: readingPlaces.map((readingPlace) => ({
      ...bookKey(readingPlace),
      chapter: readingPlace.chapter,
      page: readingPlace.page,
      at: readingPlace.at,
      device: readingPlace.device,
    })),
    listeningPlaces: listeningPlaces.map((listeningPlace) => ({
      ...bookKey(listeningPlace),
      kind: listeningPlace.kind,
      episode: listeningPlace.episode,
      positionMs: listeningPlace.position_ms,
      chapter: listeningPlace.chapter,
      page: listeningPlace.page,
      at: listeningPlace.at,
      device: listeningPlace.device,
    })),
    speechUsage,
    speechReplacements,
    readingTime: readingTime.map((day) => ({
      day: day.day,
      readingSeconds: Number(day.reading),
      listeningSeconds: Number(day.listening),
    })),
    readingSessions: readingSessions.map((session) => ({
      ...bookKey(session),
      id: session.id,
      kind: session.kind,
      day: session.day,
      seconds: session.seconds,
      startedAt: session.started_at,
      words: session.words,
      wordSeconds: session.word_seconds,
    })),
    finishedBooks: finishedBooks.map((f) => ({ ...bookKey(f), finishedAt: f.finished_at })),
    readingStatus: readingStatus.map((status) => ({
      ...bookKey(status),
      status: status.status,
      stopped: status.stopped_page === null ? null : { chapter: status.stopped_chapter, page: status.stopped_page },
      changedAt: status.changed_at,
    })),
    readingGoals: readingGoals.map((g) => ({ fromDay: g.from_day, minutes: g.minutes, setAt: g.set_at })),
    readingYearGoals: readingYearGoals.map((g) => ({ year: g.year, books: g.books, hours: g.hours, setAt: g.set_at })),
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
    db<{ event: string; at: Date; ip: string | null; detail: unknown }[]>`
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
  const [account] = await db<
    {
      username: string
      role: string
      created_at: Date
      password_changed_at: Date
      ai_model: string | null
      speech_model: string | null
      notes_page_color: string | null
      email: string | null
      email_verified_at: Date | null
      email_bounced_at: Date | null
      time_zone: string | null
      locale: string | null
      save_words: boolean
      keep_ask_history: boolean
      summarise_articles: boolean
      file_articles: boolean
      look_up_titles: boolean
      daily_review_size: number | null
    }[]
  >`
    select username, role, created_at, password_changed_at, ai_model, speech_model, notes_page_color, email, email_verified_at,
      email_bounced_at, time_zone, locale, save_words, keep_ask_history,
      summarise_articles, file_articles, look_up_titles, daily_review_size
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
    account: {
      username: account.username,
      role: account.role,
      createdAt: account.created_at,
      passwordChangedAt: account.password_changed_at,
      aiModel: account.ai_model,
      speechModel: account.speech_model,
      notesPageColor: account.notes_page_color,
      email: account.email,
      emailVerifiedAt: account.email_verified_at,
      emailBouncedAt: account.email_bounced_at,
      timeZone: account.time_zone,
      locale: account.locale,
      saveWords: account.save_words,
      keepAskHistory: account.keep_ask_history,
      summariseArticles: account.summarise_articles,
      fileArticles: account.file_articles,
      lookUpTitles: account.look_up_titles,
      dailyReviewSize: account.daily_review_size,
    },
    ...securityAndConnections,
    ...booksAndLibrary,
    ...annotations,
    ...studyAndAsk,
    ...readingActivity,
    ...mailAndFeeds,
  }
}
