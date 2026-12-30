import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import postgres from 'postgres'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { countWords } from '~/shared/import/render'
import { MIGRATIONS_DIR, migrate, readMigrations } from '../../../scripts/db/migrate'
import { databaseUrl, freshDatabase } from '../../support/server/db'

const sql = postgres(databaseUrl, { max: 1, onnotice: () => {} })
afterAll(() => sql.end())

const tables = async () =>
  (
    await sql<{ table_name: string }[]>`
    select table_name from information_schema.tables where table_schema = 'public' order by table_name`
  ).map((r) => r.table_name)

/** Migrates the empty schema with only the migrations before `next`, as the release before it left the database. */
async function migrateBefore(next: string): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'migrations-'))
  try {
    for (const m of readMigrations().filter((m) => m.name < next)) writeFileSync(join(dir, m.name), m.sql)
    await migrate({ url: databaseUrl, dir })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** Adds a member with a stand-in password hash, and answers their id. */
async function newMember(username: string): Promise<string> {
  const [user] = await sql<{ id: string }[]>`
    insert into users (username, password_hash, role) values (${username}, 'x', 'member') returning id`
  return user?.id ?? ''
}

describe('migrations', () => {
  beforeEach(async () => {
    await sql.unsafe('drop schema public cascade; create schema public').simple()
  })

  it('run from empty and create every table', async () => {
    const applied = await migrate({ url: databaseUrl })
    expect(applied).toEqual(readMigrations().map((m) => m.name))
    expect(await tables()).toEqual([
      'access_tokens',
      'ai_endpoints',
      'api_keys',
      'ask_prompts',
      'ask_threads',
      'audio_bookmarks',
      'audio_transcript_pieces',
      'audio_transcripts',
      'audit_events',
      'book_detail_offers',
      'book_notes',
      'book_ratings',
      'book_reads',
      'book_status',
      'bookmarks',
      'connected_apps',
      'daily_review_picks',
      'email_tokens',
      'feed_items',
      'feeds',
      'finished_books',
      'flashcard_reviews',
      'flashcards',
      'github_repos',
      'handoffs',
      'highlight_reviews',
      'highlights',
      'journal_entries',
      'koreader_files',
      'listen_queue',
      'listening_places',
      'login_attempts',
      'mail_addresses',
      'mail_items',
      'note_links',
      'note_page_texts',
      'note_pages',
      'notes',
      'oauth_tokens',
      'oidc_states',
      'opds_keys',
      'organise_items',
      'organise_runs',
      'outbound_turns',
      'pace_events',
      'passkey_challenges',
      'passkeys',
      'quiz_results',
      'reader_settings',
      'reading_goals',
      'reading_places',
      'reading_time',
      'reading_year_goals',
      'readwise_sync',
      'removed_books',
      'repo_highlights',
      'request_hours',
      'schema_migrations',
      'sessions',
      'shelf_books',
      'shelves',
      'signup_tokens',
      'speech_replacements',
      'speech_usage',
      'study_guides',
      'task_runs',
      'totp_credentials',
      'totp_recovery_codes',
      'user_book_audio_chapters',
      'user_book_audio_files',
      'user_book_chapters',
      'user_book_covers',
      'user_book_images',
      'user_book_overlay_clips',
      'user_book_pages',
      'user_books',
      'user_identities',
      'users',
      'vocabulary_words',
      'webhook_deliveries',
      'webhooks',
      'xray_chapters',
    ])
  })

  it('take a key for the reader’s own endpoint, and keep one endpoint per reader within its limits', async () => {
    await migrate({ url: databaseUrl })
    const userId = await newMember('local')
    await sql`
      insert into api_keys (user_id, provider, ciphertext, iv, auth_tag, kek_id, last4)
      values (${userId}, 'compatible', ${Buffer.alloc(1)}, ${Buffer.alloc(12)}, ${Buffer.alloc(16)}, 1, 'abcd')`
    const endpoint = (fields: { base?: string; model?: string; context?: number }) => sql`
      insert into ai_endpoints (user_id, base_url, model, context_tokens)
      values (${userId}, ${fields.base ?? 'http://localhost:11434/v1'}, ${fields.model ?? 'llama3'},
        ${fields.context ?? 32000})`
    await expect(endpoint({ base: '' })).rejects.toThrow(/ai_endpoints_base_url_check/)
    await expect(endpoint({ base: `https://${'a'.repeat(493)}` })).rejects.toThrow(/ai_endpoints_base_url_check/)
    await expect(endpoint({ model: '' })).rejects.toThrow(/ai_endpoints_model_check/)
    await expect(endpoint({ model: 'm'.repeat(201) })).rejects.toThrow(/ai_endpoints_model_check/)
    await expect(endpoint({ context: 3999 })).rejects.toThrow(/ai_endpoints_context_tokens_check/)
    await expect(endpoint({ context: 2_000_001 })).rejects.toThrow(/ai_endpoints_context_tokens_check/)
    await sql`insert into ai_endpoints (user_id, base_url, model) values (${userId}, 'http://localhost:11434/v1', 'llama3')`
    const [row] = await sql<{ context_tokens: number; created_at: Date; updated_at: Date }[]>`
      select context_tokens, created_at, updated_at from ai_endpoints where user_id = ${userId}`
    expect(row).toEqual({ context_tokens: 32000, created_at: expect.any(Date), updated_at: expect.any(Date) })
    await expect(endpoint({})).rejects.toThrow(/ai_endpoints_pkey/)
    await sql`delete from users where id = ${userId}`
    expect((await sql`select 1 from ai_endpoints`).count).toBe(0)
  })

  it('take ElevenLabs, OpenAI, Gemini and Readwise keys beside Anthropic ones, and no other provider', async () => {
    await migrate({ url: databaseUrl })
    const userId = await newMember('reader')
    const key = (provider: string) => sql`
      insert into api_keys (user_id, provider, ciphertext, iv, auth_tag, kek_id, last4)
      values (${userId}, ${provider}, ${Buffer.alloc(1)}, ${Buffer.alloc(12)}, ${Buffer.alloc(16)}, 1, 'abcd')`
    await key('anthropic')
    await key('elevenlabs')
    await key('gemini')
    await key('openai')
    await key('readwise')
    await expect(key('mistral')).rejects.toThrow(/api_keys_provider_check/)
  })

  it('take an auditor beside admins and members, and no other role (#147)', async () => {
    await migrate({ url: databaseUrl })
    const user = (username: string, role: string) =>
      sql`insert into users (username, password_hash, role) values (${username}, 'x', ${role})`
    await user('boss', 'admin')
    await user('reader', 'auditor')
    await user('ada', 'member')
    await expect(user('eve', 'owner')).rejects.toThrow(/users_role_check/)
  })

  it('keep one row of runs per task, with no negative counts and a short error (#148)', async () => {
    await migrate({ url: databaseUrl })
    await sql`insert into task_runs (name) values ('sweeps')`
    await expect(sql`insert into task_runs (name) values ('sweeps')`).rejects.toThrow(/task_runs_pkey/)
    await expect(sql`insert into task_runs (name) values ('')`).rejects.toThrow(/task_runs_name_check/)
    await expect(sql`update task_runs set runs = -1`).rejects.toThrow(/task_runs_runs_check/)
    await expect(sql`update task_runs set last_error = ${'x'.repeat(4001)}`).rejects.toThrow(
      /task_runs_last_error_check/,
    )
  })

  it('let an episode bookmark and place belong to a private audiobook, once each', async () => {
    await migrate({ url: databaseUrl })
    const userId = await newMember('listener')
    const [book] = await sql<{ id: string }[]>`
      insert into user_books (user_id, title, author, language, chapter_count, format, audio_ms, audio_bytes)
      values (${userId}, 'Heard', 'An Author', 'en', 2, 'audio', 9000, 36000) returning id`
    const bookId = book?.id ?? ''
    const bookmark = (slug: string | null, id: string | null) => sql`
      insert into audio_bookmarks (user_id, book_slug, user_book_id, kind, episode, position_ms)
      values (${userId}, ${slug}, ${id}, 'episode', '2', 4000)`
    await bookmark(null, bookId)
    await bookmark('a-catalogue-book', null)
    await expect(bookmark(null, bookId)).rejects.toThrow(/audio_bookmarks_episode_book_idx/)
    await expect(bookmark(null, null)).rejects.toThrow(/check/)
    const place = (id: string | null, episode: string) => sql`
      insert into listening_places (user_id, user_book_id, kind, episode, position_ms, at, device)
      values (${userId}, ${id}, 'episode', ${episode}, 1000, now(), 'Firefox on Linux')`
    await place(bookId, '1')
    await expect(place(bookId, '1')).rejects.toThrow(/listening_places_episode_book_idx/)
    const checks = await sql<{ table: string }[]>`
      select conrelid::regclass::text as table from pg_constraint
      where contype = 'c' and conrelid in ('audio_bookmarks'::regclass, 'listening_places'::regclass)
        and pg_get_constraintdef(oid) like '%kind <> ''episode''::text%'`
    expect(checks.map((c) => c.table).sort()).toEqual(['audio_bookmarks', 'listening_places'])
  })

  it('mark the starter books the previous release gave, and nothing else', async () => {
    await migrateBefore('0018')
    const book = (tx: postgres.Sql | postgres.TransactionSql, userId: string) => tx`
      insert into user_books (user_id, title, author, language, status, chapter_count, html_bytes, ready_at)
      values (${userId}, 'Pride and Prejudice', 'Jane Austen', 'en-GB', 'ready', 1, 10, now())`
    const given = await newMember('given')
    await sql.begin(async (tx) => {
      await book(tx, given)
      await tx`update users set starter_book_at = now() where id = ${given}`
    })
    await book(sql, given)
    const removed = await newMember('removed')
    await sql`update users set starter_book_at = now() where id = ${removed}`
    await book(sql, removed)

    await migrate({ url: databaseUrl })
    const rows = await sql<{ username: string; starter: boolean }[]>`
      select u.username, b.starter from user_books b join users u on u.id = b.user_id order by b.created_at`
    expect(rows).toEqual([
      { username: 'given', starter: true },
      { username: 'given', starter: false },
      { username: 'removed', starter: false },
    ])
    await book(sql, removed)
    const [late] = await sql<{ starter: boolean }[]>`select starter from user_books order by created_at desc limit 1`
    expect(late?.starter).toBe(false)
  })

  it('add articles to the previous release’s books and audiobooks, all of them not articles', async () => {
    await migrateBefore('0027')
    const userId = await newMember('reader')
    await sql`
      insert into user_books (user_id, title, author, language, chapter_count, format)
      values (${userId}, 'A book', 'a', 'en', 1, null), (${userId}, 'Heard', 'a', 'en', 1, 'audio')`
    await migrate({ url: databaseUrl })
    const rows = await sql<{ article_url: string | null; article_words: number | null }[]>`
      select article_url, article_words from user_books order by title`
    expect(rows).toEqual([
      { article_url: null, article_words: null },
      { article_url: null, article_words: null },
    ])
    const [check] = await sql<{ validated: boolean }[]>`
      select convalidated as validated from pg_constraint where conname = 'user_books_article_not_audio'`
    expect(check?.validated).toBe(true)
    const indexes = await sql`select 1 from pg_indexes where indexname = 'user_books_article_idx'`
    expect(indexes).toHaveLength(1)
  })

  it('add an archive date to the previous release’s articles and books, all of them in the inbox, and only for articles', async () => {
    await migrateBefore('0049')
    const userId = await newMember('reader')
    await sql`
      insert into user_books (user_id, title, author, language, chapter_count, article_url)
      values (${userId}, 'A book', 'a', 'en', 1, null), (${userId}, 'Saved', 'a', 'en', 1, 'https://a.test/')`
    await migrate({ url: databaseUrl })
    const rows = await sql<{ archived_at: Date | null }[]>`select archived_at from user_books order by title`
    expect(rows).toEqual([{ archived_at: null }, { archived_at: null }])
    const [check] = await sql<{ validated: boolean }[]>`
      select convalidated as validated from pg_constraint where conname = 'user_books_archived_article'`
    expect(check?.validated).toBe(true)
    await sql`update user_books set archived_at = now() where title = 'Saved'`
    await expect(sql`update user_books set archived_at = now() where title = 'A book'`).rejects.toThrow(
      /user_books_archived_article/,
    )
  })

  it('add a series and number to the previous release’s books, none of them in one, and never to an article', async () => {
    await migrateBefore('0050')
    const userId = await newMember('reader')
    await sql`
      insert into user_books (user_id, title, author, language, chapter_count, article_url)
      values (${userId}, 'A book', 'a', 'en', 1, null), (${userId}, 'Saved', 'a', 'en', 1, 'https://a.test/')`
    await migrate({ url: databaseUrl })
    const rows = await sql<{ series: string | null; series_number: string | null }[]>`
      select series, series_number from user_books order by title`
    expect(rows).toEqual([
      { series: null, series_number: null },
      { series: null, series_number: null },
    ])
    const [check] = await sql<{ validated: boolean }[]>`
      select convalidated as validated from pg_constraint where conname = 'user_books_article_no_series'`
    expect(check?.validated).toBe(true)
    await sql`update user_books set series = 'The Expanse', series_number = 1.5 where title = 'A book'`
    const [saved] = await sql<{ series_number: string }[]>`select series_number from user_books where title = 'A book'`
    expect(saved?.series_number).toBe('1.50')
    await expect(sql`update user_books set series = 'The Expanse' where title = 'Saved'`).rejects.toThrow(
      /user_books_article_no_series/,
    )
    await expect(sql`update user_books set series = null where title = 'A book'`).rejects.toThrow(
      /user_books_series_number_needs_series/,
    )
    await expect(sql`update user_books set series_number = -1 where title = 'A book'`).rejects.toThrow(/check/)
    await expect(sql`update user_books set series = '' where title = 'A book'`).rejects.toThrow(/check/)
  })

  it('drop the billing tables and grant columns, and keep the users, books and audit events', async () => {
    await migrateBefore('0029')
    const [granter] = await sql<{ id: string }[]>`
      insert into users (username, password_hash, role) values ('granter', 'x', 'admin') returning id`
    const [granted] = await sql<{ id: string }[]>`
      insert into users (username, password_hash, role, starter_book_at, pro_granted_at, pro_granted_by)
      values ('granted', 'y', 'member', '2026-11-01T12:00:00Z', now(), ${granter?.id ?? ''}) returning id`
    const grantedId = granted?.id ?? ''
    await sql`
      insert into user_books (user_id, title, author, language, chapter_count, starter)
      values (${grantedId}, 'Pride and Prejudice', 'Jane Austen', 'en-GB', 1, true)`
    await sql`
      insert into audit_events (user_id, event, detail)
      values (${grantedId}, 'plan.granted', ${sql.json({ by: 'granter' })})`
    await sql`
      insert into subscriptions (id, user_id, customer_id, price_id, cadence, founding, status, event_at)
      values ('sub_01abc', ${grantedId}, 'ctm_01abc', 'pri_01monthly', 'month', true, 'active', now())`
    await sql`
      insert into paddle_events (event_id, event_type, occurred_at)
      values ('evt_01abc', 'subscription.created', now())`
    const kept = () =>
      Promise.all([
        sql`select id, username, password_hash, role, created_at, starter_book_at from users order by id`,
        sql`select id, user_id, title, starter from user_books order by id`,
        sql`select id, user_id, event, at, detail from audit_events order by id`,
      ])
    const before = await kept()

    await migrate({ url: databaseUrl })
    const remaining = await tables()
    expect(remaining).not.toContain('subscriptions')
    expect(remaining).not.toContain('paddle_events')
    const columns = async (table: string) =>
      (
        await sql<{ column_name: string }[]>`
          select column_name from information_schema.columns where table_schema = 'public' and table_name = ${table}`
      ).map((c) => c.column_name)
    const userColumns = await columns('users')
    expect(userColumns).not.toContain('pro_granted_at')
    expect(userColumns).not.toContain('pro_granted_by')
    expect(userColumns).toContain('starter_book_at')
    expect(await columns('user_books')).toContain('starter')
    expect(await kept()).toEqual(before)
    expect(before.map((rows) => rows.length)).toEqual([2, 1, 1])
  })

  it('add notes and the page colour to the previous release’s users, keeping them as they were', async () => {
    await migrateBefore('0030')
    const userId = await newMember('writer')
    const before = await sql`select id, username, password_hash, role, created_at from users order by id`

    await migrate({ url: databaseUrl })
    expect(await sql`select id, username, password_hash, role, created_at from users order by id`).toEqual(before)
    const [color] = await sql<{ notes_page_color: string | null }[]>`select notes_page_color from users`
    expect(color?.notes_page_color).toBeNull()
    const setColor = (value: string | null) => sql`update users set notes_page_color = ${value} where id = ${userId}`
    await setColor('light')
    await setColor('dark')
    await setColor(null)
    await expect(setColor('sepia')).rejects.toThrow(/users_notes_page_color_check/)

    const page = sql.json({ version: 1, strokes: [] })
    const [note] = await sql<{ revision: number; title: string | null }[]>`
      insert into notes (user_id, page) values (${userId}, ${page}) returning revision, title`
    expect(note).toEqual({ revision: 1, title: null })
    await expect(sql`insert into notes (user_id, page, title) values (${userId}, ${page}, '')`).rejects.toThrow(
      /notes_title_check/,
    )
    const indexes = await sql<
      { indexdef: string }[]
    >`select indexdef from pg_indexes where indexname = 'notes_user_updated_idx'`
    expect(indexes[0]?.indexdef).toMatch(/\(user_id, updated_at DESC\)/)
    await sql`delete from users where id = ${userId}`
    expect(await sql`select 1 from notes`).toHaveLength(0)
  })

  it('give each of the previous release’s notes one page, holding its strokes, at the same revision', async () => {
    await migrateBefore('0044')
    const userId = await newMember('writer')
    const inked = { version: 1, strokes: [{ tool: 'pen', color: 'ink', width: 'fine', points: [10, 20, 50] }] }
    const blank = { version: 1, strokes: [] }
    await sql`
      insert into notes (user_id, title, page, revision)
      values (${userId}, 'Inked', ${sql.json(inked)}, 7), (${userId}, null, ${sql.json(blank)}, 1)`
    const before = await sql`select id, title, revision, created_at, updated_at from notes order by id`

    await migrate({ url: databaseUrl })
    expect(await sql`select id, title, revision, created_at, updated_at from notes order by id`).toEqual(before)
    const pages = await sql<{ note_id: string; position: number; page: unknown; revision: number }[]>`
      select p.note_id, p.position, p.page, n.revision from note_pages p join notes n on n.id = p.note_id
      order by n.revision desc`
    expect(pages.map(({ position, page, revision }) => ({ position, page, revision }))).toEqual([
      { position: 0, page: inked, revision: 7 },
      { position: 0, page: blank, revision: 1 },
    ])

    const noteId = pages[0]?.note_id ?? ''
    await sql`insert into notes (user_id, page) values (${userId}, null)`
    await expect(
      sql`insert into note_pages (note_id, position, page) values (${noteId}, 0, ${sql.json(blank)})`,
    ).rejects.toThrow(/note_pages_position_key/)
    await expect(
      sql`insert into note_pages (note_id, position, page) values (${noteId}, -1, ${sql.json(blank)})`,
    ).rejects.toThrow(/note_pages_position_check/)
    await sql.begin(async (tx) => {
      await tx`insert into note_pages (note_id, position, page) values (${noteId}, 0, ${tx.json(blank)})`
      await tx`update note_pages set position = 1 where note_id = ${noteId} and page <> ${tx.json(blank)}`
    })
    await sql`delete from notes where id = ${noteId}`
    expect(await sql`select 1 from note_pages`).toHaveLength(1)
  })

  it('add note links beside the previous release’s notes, keeping them as they were and unattached', async () => {
    await migrateBefore('0046')
    const userId = await newMember('writer')
    const [note] = await sql<{ id: string }[]>`
      insert into notes (user_id, title, revision) values (${userId}, 'Kept', 3) returning id`
    const noteId = note?.id ?? ''
    await sql`insert into note_pages (note_id, position, page) values (${noteId}, 0, ${sql.json({ version: 1, strokes: [] })})`
    const before = await sql`select id, title, revision, created_at, updated_at from notes order by id`
    const pagesBefore = await sql`select id, note_id, position, page from note_pages order by id`

    await migrate({ url: databaseUrl })
    expect(await sql`select id, title, revision, created_at, updated_at from notes order by id`).toEqual(before)
    expect(await sql`select id, note_id, position, page from note_pages order by id`).toEqual(pagesBefore)
    expect(await sql`select 1 from note_links`).toHaveLength(0)
    await sql`
      insert into note_links (note_id, user_id, book_slug, kind, page, start_offset, end_offset, exact)
      values (${noteId}, ${userId}, 'pride-and-prejudice', 'page', 1, 0, 4, 'Once')`
    const indexes = await sql<{ indexname: string }[]>`
      select indexname from pg_indexes where tablename = 'note_links' order by indexname`
    expect(indexes.map((index) => index.indexname)).toEqual([
      'note_links_highlight_idx',
      'note_links_pkey',
      'note_links_user_book_idx',
      'note_links_user_slug_idx',
    ])
  })

  it('make every finished book Finished, with one read on the day it was finished, and keep finished_books', async () => {
    await migrateBefore('0047')
    const userId = await newMember('finisher')
    const [book] = await sql<{ id: string }[]>`
      insert into user_books (user_id, title, author, language, status, chapter_count, ready_at)
      values (${userId}, 'Mine', 'Ada', 'en', 'ready', 1, now()) returning id`
    const bookId = book?.id ?? ''
    await sql`
      insert into finished_books (user_id, book_slug, user_book_id, finished_at)
      values (${userId}, 'pride-and-prejudice', null, '2026-03-04T05:06:07Z'),
        (${userId}, null, ${bookId}, '2025-12-31T23:00:00Z')`

    await migrate({ url: databaseUrl })
    expect(
      await sql`
        select book_slug, user_book_id, status, stopped_chapter, stopped_page, changed_at from book_status
        order by changed_at desc`,
    ).toEqual([
      {
        book_slug: 'pride-and-prejudice',
        user_book_id: null,
        status: 'finished',
        stopped_chapter: null,
        stopped_page: null,
        changed_at: new Date('2026-03-04T05:06:07Z'),
      },
      {
        book_slug: null,
        user_book_id: bookId,
        status: 'finished',
        stopped_chapter: null,
        stopped_page: null,
        changed_at: new Date('2025-12-31T23:00:00Z'),
      },
    ])
    expect(await sql`select book_slug, user_book_id, finished_at from book_reads order by finished_at desc`).toEqual([
      { book_slug: 'pride-and-prejudice', user_book_id: null, finished_at: new Date('2026-03-04T05:06:07Z') },
      { book_slug: null, user_book_id: bookId, finished_at: new Date('2025-12-31T23:00:00Z') },
    ])
    expect(await sql`select 1 from finished_books`).toHaveLength(2)

    const status = (fields: { status?: string; chapter?: string | null; page?: number | null }) => sql`
      insert into book_status (user_id, book_slug, status, stopped_chapter, stopped_page)
      values (${userId}, 'emma', ${fields.status ?? 'did_not_finish'}, ${fields.chapter ?? null}, ${fields.page ?? null})`
    await expect(status({ status: 'abandoned' })).rejects.toThrow(/book_status_status_check/)
    await expect(status({ status: 'reading', page: 3 })).rejects.toThrow(/book_status_check/)
    await expect(status({ chapter: 'one' })).rejects.toThrow(/book_status_check/)
    await expect(status({ page: 0 })).rejects.toThrow(/book_status_stopped_page_check/)
    await status({ chapter: 'one', page: 3 })
    await expect(status({})).rejects.toThrow(/book_status_user_slug_idx/)
    await sql`delete from user_books where id = ${bookId}`
    expect(await sql`select 1 from book_status where user_book_id is not null`).toHaveLength(0)
    expect(await sql`select 1 from book_reads where user_book_id is not null`).toHaveLength(0)
  })

  it('bring the previous release’s books and audiobooks through unpaired, and let an audiobook pair', async () => {
    await migrateBefore('0031')
    const userId = await newMember('reader')
    await sql`
      insert into user_books (user_id, title, author, language, chapter_count, status, format)
      values (${userId}, 'A book', 'a', 'en', 1, 'ready', null), (${userId}, 'Heard', 'a', 'en', 1, 'ready', 'audio')`
    const kept = () => sql`select id, user_id, title, status, format from user_books order by title`
    const before = await kept()

    await migrate({ url: databaseUrl })
    expect(await kept()).toEqual(before)
    const rows = await sql<{ title: string; ebook_id: string | null }[]>`
      select title, ebook_id from user_books order by title`
    expect(rows).toEqual([
      { title: 'A book', ebook_id: null },
      { title: 'Heard', ebook_id: null },
    ])
    await sql`
      update user_books set ebook_id = (select id from user_books where title = 'A book') where title = 'Heard'`
    await sql`delete from user_books where title = 'A book'`
    expect(await sql`select ebook_id from user_books`).toEqual([{ ebook_id: null }])
  })

  it('bring the previous release’s audio chapters through matched to no ebook chapter', async () => {
    await migrateBefore('0045')
    const userId = await newMember('listener')
    const [book] = await sql<{ id: string }[]>`
      insert into user_books (user_id, title, author, language, chapter_count, status, format)
      values (${userId}, 'Heard', 'a', 'en', 2, 'ready', 'audio') returning id`
    const bookId = book?.id ?? ''
    await sql`
      insert into user_book_audio_files (book_id, n, media_type, bytes, received, duration_ms)
      values (${bookId}, 1, 'audio/mp4', 10, 10, 120000)`
    await sql`
      insert into user_book_audio_chapters (book_id, position, title, file_n, start_ms, duration_ms)
      values (${bookId}, 1, 'One', 1, 0, 60000), (${bookId}, 2, 'Two', 1, 60000, 60000)`
    const kept = () => sql`select book_id, position, title, file_n, start_ms, duration_ms from user_book_audio_chapters`
    const before = await kept()

    await migrate({ url: databaseUrl })
    expect(await kept()).toEqual(before)
    expect(await sql`select ebook_chapter from user_book_audio_chapters order by position`).toEqual([
      { ebook_chapter: null },
      { ebook_chapter: null },
    ])
    await sql`update user_book_audio_chapters set ebook_chapter = 999 where position = 1`
    await expect(sql`update user_book_audio_chapters set ebook_chapter = 1000 where position = 2`).rejects.toThrow(
      /ebook_chapter_check/,
    )
    await expect(sql`update user_book_audio_chapters set ebook_chapter = -1 where position = 2`).rejects.toThrow(
      /ebook_chapter_check/,
    )
  })

  it('make the previous release’s access tokens write tokens, and a new one read only', async () => {
    await migrateBefore('0033')
    const userId = await newMember('scripter')
    const insert = (name: string, hash: Buffer) => sql`
      insert into access_tokens (user_id, token_hash, name, expires_at)
      values (${userId}, ${hash}, ${name}, now() + interval '1 day')`
    await insert('old', Buffer.alloc(32, 1))

    await migrate({ url: databaseUrl })
    await insert('new', Buffer.alloc(32, 2))
    expect(await sql`select name, scope from access_tokens order by name`).toEqual([
      { name: 'new', scope: 'read' },
      { name: 'old', scope: 'write' },
    ])
    await expect(sql`update access_tokens set scope = 'admin'`).rejects.toThrow(/access_tokens_scope_check/)
  })

  it('add single sign-on beside the previous release’s users, keeping them as they were', async () => {
    await migrateBefore('0036')
    await sql`
      insert into users (username, password_hash, role, email, email_verified_at)
      values ('owner', 'x', 'admin', 'owner@example.org', now()), ('reader', 'y', 'member', null, null)`
    const kept = () => sql`select * from users order by id`
    const before = await kept()

    await migrate({ url: databaseUrl })
    /** Later migrations add columns to users, so every column the previous release had keeps its value. */
    expect(await kept()).toMatchObject(before)
    expect(await sql`select 1 from user_identities`).toHaveLength(0)
    const [owner] = await sql<{ id: string }[]>`select id from users where username = 'owner'`
    await sql`insert into user_identities (user_id, issuer, subject) values (${owner?.id ?? ''}, 'https://idp.test', 'a')`
    await sql`delete from users where username = 'owner'`
    expect(await sql`select 1 from user_identities`).toHaveLength(0)
  })

  it('let an account have no password, keeping the previous release’s hashes', async () => {
    await migrateBefore('0037')
    await sql`insert into users (username, password_hash, role) values ('reader', 'the-hash', 'member')`
    const kept = () => sql`select id, username, password_hash from users order by id`
    const before = await kept()

    await migrate({ url: databaseUrl })
    expect(await kept()).toEqual(before)
    await sql`insert into users (username, password_hash, role) values ('ssoonly', null, 'member')`
    expect(await sql`select password_hash from users where username = 'ssoonly'`).toEqual([{ password_hash: null }])
  })

  it('let a session say when it was last confirmed at the provider, keeping the previous release’s sessions', async () => {
    await migrateBefore('0038')
    const [user] = await sql<{ id: string }[]>`
      insert into users (username, password_hash, role) values ('reader', null, 'member') returning id`
    await sql`
      insert into sessions (token_hash, user_id, expires_at) values ('\\x01', ${user?.id ?? 0}, now() + interval '1 day')`

    await migrate({ url: databaseUrl })
    expect(await sql`select reauthenticated_at from sessions`).toEqual([{ reauthenticated_at: null }])
  })

  it('are idempotent', async () => {
    await migrate({ url: databaseUrl })
    expect(await migrate({ url: databaseUrl })).toEqual([])
    const [row] = await sql<{ n: string }[]>`select count(*) as n from schema_migrations`
    expect(Number(row?.n)).toBe(readMigrations().length)
  })

  it('refuse to start when an applied file has changed', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'migrations-'))
    try {
      cpSync(MIGRATIONS_DIR, dir, { recursive: true })
      await migrate({ url: databaseUrl, dir })
      const [first] = readMigrations(dir)
      writeFileSync(join(dir, first?.name ?? ''), `${first?.sql}\n-- edited after it ran\n`)
      writeFileSync(join(dir, '9999_later.sql'), 'create table later (id int);')
      await expect(migrate({ url: databaseUrl, dir })).rejects.toThrow(/has changed/)
      expect(await tables()).not.toContain('later')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('count the words on each page of the previous release’s chapters as the import does', async () => {
    await migrateBefore('0051')
    const userId = await newMember('importer')
    const [book] = await sql<{ id: string }[]>`
      insert into user_books (user_id, title, author, language, chapter_count, status)
      values (${userId}, 'Prose', 'a', 'en', 3, 'ready') returning id`
    const bookId = book?.id ?? ''
    const prose = [
      '<p>It’s a truth <em>universally</em> acknowledged, that a single man in possession of a good fortune,</p>',
      '<h3>Chapter 2</h3><p>Mr. Bennet was among the earliest of those who waited on Mr. Bingley.</p>',
      "<blockquote><p>A well-known saying; don't forget it.</p></blockquote>",
    ]
    const insert = (position: number, slug: string, pages: string[]) => sql`
      insert into user_book_chapters (book_id, position, slug, title, pages)
      values (${bookId}, ${position}, ${slug}, ${slug}, ${sql.json(pages)})`
    await insert(0, 'one', prose.slice(0, 2))
    await insert(1, 'two', prose.slice(2))
    await insert(2, 'none', [])
    const kept = () => sql`select book_id, position, slug, title, pages from user_book_chapters order by position`
    const before = await kept()

    await migrate({ url: databaseUrl })
    expect(await kept()).toEqual(before)
    expect(await sql`select page_words from user_book_chapters order by position`).toEqual([
      { page_words: prose.slice(0, 2).map(countWords) },
      { page_words: prose.slice(2).map(countWords) },
      { page_words: [] },
    ])
  })

  it('give the previous release’s highlights no tags, and take ten tags at most', async () => {
    await migrateBefore('0052')
    const userId = await newMember('tagger')
    await sql`
      insert into highlights (user_id, book_slug, page, start_offset, end_offset, exact, color, note)
      values (${userId}, 'pride-and-prejudice', 1, 0, 1, 'x', 'yellow', 'kept')`
    const kept = () => sql`select book_slug, exact, color, note, updated_at from highlights`
    const before = await kept()

    await migrate({ url: databaseUrl })
    expect(await kept()).toEqual(before)
    expect(await sql`select tags from highlights`).toEqual([{ tags: [] }])
    const ten = Array.from({ length: 10 }, (_, i) => `t${i}`)
    await sql`update highlights set tags = ${ten}::text[]`
    await expect(sql`update highlights set tags = ${[...ten, 'eleven']}::text[]`).rejects.toThrow(/check/)
    await expect(sql`update highlights set tags = null`).rejects.toThrow(/null/)
  })

  it('give the previous release’s endpoints no speech settings and its usage no other characters', async () => {
    await migrateBefore('0053')
    const userId = await newMember('listener')
    await sql`insert into ai_endpoints (user_id, base_url, model) values (${userId}, 'https://openrouter.ai/api/v1', 'm')`
    await sql`insert into speech_usage (user_id, minute, characters, requests) values (${userId}, now(), 120, 3)`
    const endpoints = () => sql`select base_url, model, context_tokens, created_at, updated_at from ai_endpoints`
    const usage = () => sql`select minute, characters, requests from speech_usage`
    const before = [await endpoints(), await usage()]

    await migrate({ url: databaseUrl })
    expect([await endpoints(), await usage()]).toEqual(before)
    expect(await sql`select speech_model, speech_voices from ai_endpoints`).toEqual([
      { speech_model: null, speech_voices: [] },
    ])
    expect(await sql`select other_characters from speech_usage`).toEqual([{ other_characters: 0 }])
    const fifty = Array.from({ length: 50 }, (_, i) => `v${i}`)
    await sql`update ai_endpoints set speech_model = 'kokoro', speech_voices = ${fifty}::text[]`
    await expect(sql`update ai_endpoints set speech_voices = ${[...fifty, 'v50']}::text[]`).rejects.toThrow(/check/)
    await expect(sql`update ai_endpoints set speech_model = ''`).rejects.toThrow(/check/)
    await expect(sql`update ai_endpoints set speech_voices = null`).rejects.toThrow(/null/)
    await expect(sql`update speech_usage set other_characters = -1`).rejects.toThrow(/check/)
  })

  it('give the previous release’s shelves no rules, and keep rules to an object of at most 2,000 bytes', async () => {
    await migrateBefore('0054')
    const userId = await newMember('shelver')
    await sql`insert into shelves (user_id, name, name_key) values (${userId}, 'To read', 'to read')`
    const kept = () => sql`select id, name, name_key, created_at from shelves`
    const before = await kept()

    await migrate({ url: databaseUrl })
    expect(await kept()).toEqual(before)
    expect(await sql`select rules from shelves`).toEqual([{ rules: null }])
    await sql`update shelves set rules = '{"statuses": ["finished"]}'::jsonb`
    await expect(sql`update shelves set rules = '"finished"'::jsonb`).rejects.toThrow(/check/)
    await expect(sql`update shelves set rules = '[]'::jsonb`).rejects.toThrow(/check/)
    const big = JSON.stringify({ author: 'x'.repeat(2000) })
    await expect(sql`update shelves set rules = ${big}::jsonb`).rejects.toThrow(/check/)
  })

  it('give the previous release’s books no page progression or text direction, and allow only ltr and rtl', async () => {
    await migrateBefore('0055')
    const userId = await newMember('rtl-reader')
    await sql`
      insert into user_books (user_id, title, author, language, chapter_count)
      values (${userId}, 'كتاب', 'a', 'ar', 1)`
    await migrate({ url: databaseUrl })
    expect(await sql`select page_progression, text_direction from user_books`).toEqual([
      { page_progression: null, text_direction: null },
    ])
    await sql`update user_books set page_progression = 'rtl', text_direction = 'ltr'`
    await expect(sql`update user_books set page_progression = 'ttb'`).rejects.toThrow(/check/)
    await expect(sql`update user_books set text_direction = 'auto'`).rejects.toThrow(/check/)
  })

  it('keep the previous release’s reading time, with no book, no start and no words, and one book at most', async () => {
    await migrateBefore('0056')
    const userId = await newMember('timer')
    await sql`
      insert into reading_time (user_id, id, kind, day, seconds)
      values (${userId}, gen_random_uuid(), 'reading', '2026-12-01', 600),
        (${userId}, gen_random_uuid(), 'listening', '2026-12-01', 1200)`
    const kept = () => sql`select id, kind, day, seconds, updated_at from reading_time order by kind`
    const before = await kept()

    await migrate({ url: databaseUrl })
    expect(await kept()).toEqual(before)
    expect(await sql`select book_slug, user_book_id, started_at, words, word_seconds from reading_time`).toEqual([
      { book_slug: null, user_book_id: null, started_at: null, words: 0, word_seconds: 0 },
      { book_slug: null, user_book_id: null, started_at: null, words: 0, word_seconds: 0 },
    ])
    const [book] = await sql<{ id: string }[]>`
      insert into user_books (user_id, title, author, language, chapter_count)
      values (${userId}, 'Notes', 'a', 'en', 1) returning id`
    await expect(
      sql`update reading_time set book_slug = 'emma', user_book_id = ${book?.id ?? ''} where kind = 'reading'`,
    ).rejects.toThrow(/reading_time_one_book/)
    await expect(sql`update reading_time set words = -1`).rejects.toThrow(/check/)
    await expect(sql`update reading_time set word_seconds = 14401`).rejects.toThrow(/check/)
  })

  it('keep Ask conversations off for the previous release’s users and for a new one, and add their table', async () => {
    await migrateBefore('0058')
    await sql`insert into users (username, password_hash, role) values ('asker', 'x', 'member')`
    await migrate({ url: databaseUrl })
    await sql`insert into users (username, password_hash, role) values ('newcomer', 'x', 'member')`
    expect(await sql`select username, keep_ask_history from users order by username`).toEqual([
      { username: 'asker', keep_ask_history: false },
      { username: 'newcomer', keep_ask_history: false },
    ])
    const [user] = await sql<{ id: string }[]>`select id from users where username = 'asker'`
    const thread = (id: string, values: { slug?: string | null; turns?: number; json?: unknown }) => sql`
      insert into ask_threads (id, user_id, book_slug, title, thread, turn_count)
      values (${id}, ${user?.id ?? ''}, ${values.slug === undefined ? 'emma' : values.slug}, 'Who is Emma?',
        ${sql.json((values.json ?? { v: 1, wholeBook: false, turns: [] }) as never)}, ${values.turns ?? 2})`
    await thread('00000000-0000-4000-8000-000000000001', {})
    await expect(thread('00000000-0000-4000-8000-000000000002', { slug: null })).rejects.toThrow(/check/)
    await expect(thread('00000000-0000-4000-8000-000000000003', { turns: 101 })).rejects.toThrow(/check/)
    await expect(thread('00000000-0000-4000-8000-000000000004', { turns: 0 })).rejects.toThrow(/check/)
    await expect(thread('00000000-0000-4000-8000-000000000005', { json: [1] })).rejects.toThrow(/check/)
  })

  it('add quiz results, each for one book, with a score that fits its questions', async () => {
    await migrateBefore('0059')
    await sql`insert into users (username, password_hash, role) values ('quizzer', 'x', 'member')`
    await migrate({ url: databaseUrl })
    const [user] = await sql<{ id: string }[]>`select id from users where username = 'quizzer'`
    const quiz = (values: {
      slug?: string | null
      total?: number
      correct?: number
      span?: string
      json?: unknown
    }) => sql`
      insert into quiz_results (user_id, book_slug, chapter, page, chapter_index, span, total, correct, questions)
      values (${user?.id ?? ''}, ${values.slug === undefined ? 'emma' : values.slug}, 'one', 1, 0,
        ${values.span ?? 'chapter'}, ${values.total ?? 5}, ${values.correct ?? 3}, ${sql.json((values.json ?? []) as never)})
      returning id`
    const [first] = await quiz({})
    await expect(quiz({ slug: null })).rejects.toThrow(/check/)
    await expect(quiz({ total: 11 })).rejects.toThrow(/check/)
    await expect(quiz({ total: 0, correct: 0 })).rejects.toThrow(/check/)
    await expect(quiz({ total: 3, correct: 4 })).rejects.toThrow(/check/)
    await expect(quiz({ span: 'book' })).rejects.toThrow(/check/)
    await expect(quiz({ json: { questions: [] } })).rejects.toThrow(/check/)
    const [follow] = await sql<{ id: string }[]>`
      insert into quiz_results (user_id, book_slug, chapter, page, chapter_index, span, total, correct, questions,
        follow_up_of)
      values (${user?.id ?? ''}, 'emma', 'one', 1, 0, 'chapter', 5, 5, '[]'::jsonb, ${first?.id ?? ''})
      returning id`
    await sql`delete from quiz_results where id = ${first?.id ?? ''}`
    expect(await sql`select follow_up_of from quiz_results where id = ${follow?.id ?? ''}`).toEqual([
      { follow_up_of: null },
    ])
  })

  it('add the daily review: a size per reader, a review per highlight that goes with it, and a day of picks', async () => {
    await migrateBefore('0060')
    await sql`insert into users (username, password_hash, role) values ('reviewer', 'x', 'member')`
    await migrate({ url: databaseUrl })
    const [user] = await sql<{ id: string }[]>`select id from users where username = 'reviewer'`
    const userId = user?.id ?? ''
    expect(await sql`select daily_review_size from users`).toEqual([{ daily_review_size: null }])
    await sql`update users set daily_review_size = 0`
    await sql`update users set daily_review_size = 15`
    await expect(sql`update users set daily_review_size = 16`).rejects.toThrow(/check/)
    await expect(sql`update users set daily_review_size = -1`).rejects.toThrow(/check/)
    const [highlight] = await sql<{ id: string }[]>`
      insert into highlights (user_id, book_slug, chapter, page, start_offset, end_offset, exact, color)
      values (${userId}, 'emma', 'one', 1, 0, 4, 'Emma', 'yellow') returning id`
    const highlightId = highlight?.id ?? ''
    await sql`
      insert into highlight_reviews (highlight_id, user_id, fsrs, due_at, reviewed_at)
      values (${highlightId}, ${userId}, '{}'::jsonb, now(), now())`
    await expect(sql`
      insert into highlight_reviews (highlight_id, user_id, fsrs, due_at, reviewed_at)
      values (${highlightId}, ${userId}, '{}'::jsonb, now(), now())`).rejects.toThrow(/duplicate/)
    await sql`delete from highlights where id = ${highlightId}`
    expect(await sql`select 1 from highlight_reviews`).toHaveLength(0)
    const ids = Array.from({ length: 16 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`)
    await expect(sql`
      insert into daily_review_picks (user_id, day, highlight_ids)
      values (${userId}, '2026-12-08', ${ids}::uuid[])`).rejects.toThrow(/check/)
    await sql`
      insert into daily_review_picks (user_id, day, highlight_ids)
      values (${userId}, '2026-12-08', ${ids.slice(0, 15)}::uuid[])`
    expect(await sql`select done_ids from daily_review_picks`).toEqual([{ done_ids: [] }])
  })

  it('add e-reader keys: a hash of 32 bytes, each once, and a name of 1 to 60 characters', async () => {
    await migrate({ url: databaseUrl })
    const userId = await newMember('reader')
    const insert = (hash: Buffer, name: string) =>
      sql`insert into opds_keys (user_id, key_hash, name) values (${userId}, ${hash}, ${name})`
    await insert(Buffer.alloc(32, 1), 'Kobo')
    await expect(insert(Buffer.alloc(32, 1), 'Again')).rejects.toThrow(/opds_keys_key_hash_key/)
    await expect(insert(Buffer.alloc(31, 2), 'Short')).rejects.toThrow(/check/)
    await expect(insert(Buffer.alloc(32, 3), '')).rejects.toThrow(/check/)
    await expect(insert(Buffer.alloc(32, 4), 'x'.repeat(61))).rejects.toThrow(/check/)
    expect(await sql`select name, last_used_at from opds_keys`).toEqual([{ name: 'Kobo', last_used_at: null }])
  })

  it('add KOReader files: one per book, digests of 32 hex characters, gone with the book', async () => {
    await migrate({ url: databaseUrl })
    const userId = await newMember('reader')
    const [book] = await sql<{ id: string }[]>`
      insert into user_books (user_id, title, author, language, chapter_count)
      values (${userId}, 'A book', 'a', 'en', 3) returning id`
    const bookId = book?.id ?? ''
    const digest = 'a'.repeat(32)
    const link = (fields: { partial?: string; format?: string; fragments?: (number | null)[]; pages?: number }) => sql`
      insert into koreader_files (user_book_id, user_id, partial_md5, name_md5, format, fragments, pdf_pages)
      values (${bookId}, ${userId}, ${fields.partial ?? digest}, ${digest}, ${fields.format ?? 'epub'},
        ${fields.fragments ?? null}::integer[], ${fields.pages ?? null})`
    await expect(link({ partial: 'A'.repeat(32) })).rejects.toThrow(/check/)
    await expect(link({ format: 'mobi' })).rejects.toThrow(/check/)
    await expect(link({ fragments: Array.from({ length: 5001 }, () => 0) })).rejects.toThrow(/check/)
    await expect(link({ format: 'pdf', pages: 2001 })).rejects.toThrow(/check/)
    const otherId = await newMember('other')
    await expect(sql`
      insert into koreader_files (user_book_id, user_id, partial_md5, name_md5, format)
      values (${bookId}, ${otherId}, ${digest}, ${digest}, 'pdf')`).rejects.toThrow(/foreign key/)
    await link({ fragments: [0, null, 1] })
    await expect(link({})).rejects.toThrow(/duplicate/)
    expect(await sql`select fragments, ko_progress from koreader_files`).toEqual([
      { fragments: [0, null, 1], ko_progress: null },
    ])
    await sql`delete from user_books where id = ${bookId}`
    expect(await sql`select 1 from koreader_files`).toHaveLength(0)
  })

  it('add a KOReader hash to e-reader keys, leaving keys made before without one', async () => {
    await migrateBefore('0063')
    const userId = await newMember('reader')
    await sql`insert into opds_keys (user_id, key_hash, name) values (${userId}, ${Buffer.alloc(32, 1)}, 'Old')`
    await migrate({ url: databaseUrl })
    expect(await sql`select name, sync_hash from opds_keys`).toEqual([{ name: 'Old', sync_hash: null }])
    const insert = (hash: Buffer, sync: Buffer) => sql`
      insert into opds_keys (user_id, key_hash, sync_hash, name) values (${userId}, ${hash}, ${sync}, 'New')`
    await insert(Buffer.alloc(32, 2), Buffer.alloc(32, 9))
    await expect(insert(Buffer.alloc(32, 3), Buffer.alloc(32, 9))).rejects.toThrow(/opds_keys_sync_hash_key/)
    await expect(insert(Buffer.alloc(32, 4), Buffer.alloc(31, 8))).rejects.toThrow(/check/)
  })

  it('add page texts beside the previous release’s note pages, keeping the pages as they were', async () => {
    await migrateBefore('0064')
    const userId = await newMember('reader')
    const [note] = await sql<{ id: string }[]>`insert into notes (user_id) values (${userId}) returning id`
    const page = { version: 1, strokes: [] }
    const [stored] = await sql<{ id: string }[]>`
      insert into note_pages (note_id, position, page) values (${note?.id ?? ''}, 0, ${sql.json(page)}) returning id`
    const pageId = stored?.id ?? ''
    await migrate({ url: databaseUrl })
    expect(await sql`select id, position, page from note_pages`).toEqual([{ id: pageId, position: 0, page }])
    const [{ md5 = '' } = {}] = await sql<{ md5: string }[]>`select md5(page::text) as md5 from note_pages`
    const insert = (text: string, pageMd5 = md5, model = 'claude-haiku-5-5') => sql`
      insert into note_page_texts (page_id, text, page_md5, model) values (${pageId}, ${text}, ${pageMd5}, ${model})`
    await expect(insert('x'.repeat(5001))).rejects.toThrow(/check/)
    await expect(insert('x', 'short')).rejects.toThrow(/check/)
    await expect(insert('x', md5, '')).rejects.toThrow(/check/)
    await expect(insert('x', md5, 'm'.repeat(201))).rejects.toThrow(/check/)
    await insert('x'.repeat(5000))
    await expect(insert('again')).rejects.toThrow(/duplicate/)
    expect(await sql`select page_id, model, read_at is not null as read from note_page_texts`).toEqual([
      { page_id: pageId, model: 'claude-haiku-5-5', read: true },
    ])
    await sql`delete from note_pages where id = ${pageId}`
    expect(await sql`select 1 from note_page_texts`).toHaveLength(0)
  })

  it('keep the previous release’s page texts, and take that release’s reads beside the reader’s own text', async () => {
    await migrateBefore('0091')
    const userId = await newMember('reader')
    const [note] = await sql<{ id: string }[]>`insert into notes (user_id) values (${userId}) returning id`
    const [stored] = await sql<{ id: string }[]>`
      insert into note_pages (note_id, position, page)
      values (${note?.id ?? ''}, 0, '{"version": 1, "strokes": []}') returning id`
    const pageId = stored?.id ?? ''
    /** As the previous release stores a read, which knows nothing of the reader's own text. */
    const read = (text: string) => sql`
      insert into note_page_texts (page_id, text, page_md5, model) values (${pageId}, ${text}, ${'a'.repeat(32)}, 'm')
      on conflict (page_id) do update set text = excluded.text, model = excluded.model`
    await read('Before')
    await migrate({ url: databaseUrl })
    const texts = () => sql`select text, model, own_text, own_at from note_page_texts`
    expect(await texts()).toEqual([{ text: 'Before', model: 'm', own_text: null, own_at: null }])

    const own = (text: string | null, at: string | null) =>
      sql`update note_page_texts set own_text = ${text}, own_at = ${at}, model = null`
    await expect(own('', '2026-12-16T10:00:00Z')).rejects.toThrow(/check/)
    await expect(own('x'.repeat(5001), '2026-12-16T10:00:00Z')).rejects.toThrow(/check/)
    await expect(own('Mine', null)).rejects.toThrow(/note_page_texts_own/)
    await expect(own(null, '2026-12-16T10:00:00Z')).rejects.toThrow(/note_page_texts_own/)
    await own('Mine', '2026-12-16T10:00:00Z')
    await read('After a rollback')
    expect(await texts()).toMatchObject([{ text: 'After a rollback', model: 'm', own_text: 'Mine' }])
  })

  it('set none of the previous release’s books vertically, and let that release go on adding books', async () => {
    await migrateBefore('0092')
    const userId = await newMember('reader')
    const add = (title: string) => sql`
      insert into user_books (user_id, title, author, language, chapter_count) values (${userId}, ${title}, 'A', 'ja', 1)`
    await add('Before')
    await migrate({ url: databaseUrl })
    await add('After a rollback')
    expect(await sql`select title, vertical from user_books order by title`).toEqual([
      { title: 'After a rollback', vertical: false },
      { title: 'Before', vertical: false },
    ])
    await expect(sql`update user_books set vertical = null`).rejects.toThrow(/null/)
  })

  it('keep filing off for the previous release’s users, and what is on their shelves as their own', async () => {
    await migrateBefore('0093')
    const userId = await newMember('filer')
    const [shelf] = await sql<{ id: string }[]>`
      insert into shelves (user_id, name, name_key) values (${userId}, 'History', 'history') returning id`
    const put = (slug: string) => sql`
      insert into shelf_books (shelf_id, user_id, book_slug) values (${shelf?.id ?? ''}, ${userId}, ${slug})`
    await put('before')
    await migrate({ url: databaseUrl })
    await put('after-a-rollback')
    expect(await sql`select file_articles from users`).toEqual([{ file_articles: false }])
    expect(await sql`select filed_by_model from shelf_books`).toEqual([
      { filed_by_model: false },
      { filed_by_model: false },
    ])
  })

  it('make the previous release’s highlights fills, and leave the rest of each alone', async () => {
    await migrateBefore('0083')
    const userId = await newMember('styler')
    await sql`
      insert into highlights (user_id, book_slug, page, start_offset, end_offset, exact, color, note, tags)
      values (${userId}, 'pride-and-prejudice', 1, 0, 1, 'x', 'pink', 'kept', '{quotes}')`
    const kept = () => sql`select book_slug, exact, color, note, tags, updated_at from highlights`
    const before = await kept()

    await migrate({ url: databaseUrl })
    expect(await kept()).toEqual(before)
    expect(await sql`select style from highlights`).toEqual([{ style: 'fill' }])
    await expect(sql`update highlights set style = null`).rejects.toThrow(/null/)
  })

  it('give each of the previous release’s ratings twice its stars in halves, and still take that release’s ratings', async () => {
    await migrateBefore('0080')
    const userId = await newMember('reader')
    const rate = (slug: string, stars: number) => sql`
      insert into book_ratings (user_id, book_slug, stars) values (${userId}, ${slug}, ${stars})`
    for (const stars of [1, 2, 3, 4, 5]) await rate(`book-${stars}`, stars)
    const before = await sql`select * from book_ratings order by stars`
    await migrate({ url: databaseUrl })
    const ratings = () => sql`select * from book_ratings order by stars, book_slug`
    expect(await ratings()).toEqual(before.map((row) => ({ ...row, half_stars: row.stars * 2 })))
    await rate('book-6', 5)
    expect((await ratings()).at(-1)).toMatchObject({ book_slug: 'book-6', stars: 5, half_stars: null })
  })

  it('keep article summaries off for the previous release’s users, and its articles with nothing to show or do', async () => {
    await migrateBefore('0084')
    const userId = await newMember('saver')
    await sql`
      insert into user_books (user_id, title, author, language, chapter_count, status, ready_at, article_url)
      values (${userId}, 'A long read', 'a.test', 'en', 1, 'ready', now(), 'https://a.test/')`
    await migrate({ url: databaseUrl })
    expect(await sql`select summarise_articles from users`).toEqual([{ summarise_articles: false }])
    expect(
      await sql`select summary, summary_model, suggested_shelves, summary_state, summary_leased_until from user_books`,
    ).toEqual([
      { summary: null, summary_model: null, suggested_shelves: [], summary_state: null, summary_leased_until: null },
    ])
  })

  it('keep connected apps and their tokens, a code alone with its challenge, and take longer single sign-on returns', async () => {
    await migrateBefore('0087')
    const userId = await newMember('connector')
    const state = (hash: number, next: string) => sql`
      insert into oidc_states (state_hash, intent, code_verifier, nonce, next, expires_at)
      values (${Buffer.alloc(32, hash)}, 'sign-in', 'v', 'n', ${next}, now())`
    await state(1, `/${'a'.repeat(999)}`)
    await migrate({ url: databaseUrl })
    await state(2, `/${'a'.repeat(3999)}`)
    await expect(state(3, `/${'a'.repeat(4000)}`)).rejects.toThrow(/oidc_states_next_check/)

    const [app] = await sql<{ id: string }[]>`
      insert into connected_apps (user_id, client_id, name, scope)
      values (${userId}, 'https://claude.ai/client', 'Claude', 'read') returning id`
    const token = (hash: number, kind: string, challenge: string | null, redirect: string | null) => sql`
      insert into oauth_tokens (token_hash, app_id, kind, code_challenge, redirect_uri, expires_at)
      values (${Buffer.alloc(32, hash)}, ${app?.id ?? ''}, ${kind}, ${challenge}, ${redirect}, now())`
    await token(1, 'code', 'c', 'https://claude.ai/back')
    await token(2, 'access', null, null)
    await expect(token(3, 'code', null, null)).rejects.toThrow(/check/)
    await expect(token(3, 'refresh', 'c', 'https://claude.ai/back')).rejects.toThrow(/check/)
    await expect(token(3, 'session', null, null)).rejects.toThrow(/check/)
    await expect(sql`update connected_apps set scope = 'admin'`).rejects.toThrow(/check/)
    await sql`delete from users where id = ${userId}`
    expect(await sql`select 1 from oauth_tokens`).toHaveLength(0)
  })

  it('leave a note attached by the previous release out of the text, and keep a height for one in it', async () => {
    await migrateBefore('0088')
    const userId = await newMember('writer')
    const [note] = await sql<{ id: string }[]>`insert into notes (user_id) values (${userId}) returning id`
    const noteId = note?.id ?? ''
    await sql`
      insert into note_links (note_id, user_id, book_slug, kind, page, start_offset, end_offset, exact)
      values (${noteId}, ${userId}, 'pride-and-prejudice', 'page', 1, 0, 4, 'Once')`
    await migrate({ url: databaseUrl })
    expect(await sql`select strip_height from note_links`).toEqual([{ strip_height: null }])
    await sql`update note_links set strip_height = 300`
    await expect(sql`update note_links set strip_height = 299`).rejects.toThrow(/check/)
    await expect(sql`update note_links set kind = 'passage'`).rejects.toThrow(/note_links_strip_kind/)
  })

  it('add study guides: one for each reader and book, about exactly one book, with a text that fits', async () => {
    await migrateBefore('0090')
    const userId = await newMember('guided')
    await migrate({ url: databaseUrl })
    const guide = (values: { slug?: string | null; body?: string; json?: unknown; page?: number }) => sql`
      insert into study_guides (user_id, book_slug, chapter, page, body, citations)
      values (${userId}, ${values.slug === undefined ? 'emma' : values.slug}, 'one', ${values.page ?? 1},
        ${values.body ?? 'Look again.'}, ${sql.json((values.json ?? []) as never)})`
    await guide({})
    await expect(guide({})).rejects.toThrow(/study_guides_user_slug_idx/)
    await guide({ slug: 'persuasion', body: 'x'.repeat(20_000) })
    await expect(guide({ slug: null })).rejects.toThrow(/check/)
    await expect(guide({ slug: 'a', body: '' })).rejects.toThrow(/check/)
    await expect(guide({ slug: 'a', body: 'x'.repeat(20_001) })).rejects.toThrow(/check/)
    await expect(guide({ slug: 'a', json: {} })).rejects.toThrow(/check/)
    await expect(guide({ slug: 'a', page: 0 })).rejects.toThrow(/check/)
    await sql`delete from users where id = ${userId}`
    expect(await sql`select 1 from study_guides`).toHaveLength(0)
  })

  it('add the Organise page’s runs and items: one run a reader, and one item a book or highlight, gone with it', async () => {
    await migrateBefore('0094')
    const userId = await newMember('sorter')
    await migrate({ url: databaseUrl })
    const run = (values: { answers?: string; done?: number }) => sql`
      insert into organise_runs (user_id, answers, total, done)
      values (${userId}, ${values.answers ?? 'anthropic claude'}, 1, ${values.done ?? 0})`
    await expect(run({ answers: '' })).rejects.toThrow(/check/)
    await expect(run({ done: -1 })).rejects.toThrow(/check/)
    await run({})
    await expect(run({})).rejects.toThrow(/organise_runs_pkey/)
    const [book] = await sql<{ id: string }[]>`
      insert into user_books (user_id, title, author, language, chapter_count)
      values (${userId}, 'Tea', 'Ada', 'en', 1) returning id`
    const bookId = book?.id ?? ''
    const [highlight] = await sql<{ id: string }[]>`
      insert into highlights (user_id, book_slug, page, start_offset, end_offset, exact, color)
      values (${userId}, 'emma', 1, 0, 4, 'Once', 'yellow') returning id`
    const highlightId = highlight?.id ?? ''
    const item = (values: { book?: string; highlight?: string; state?: string; names?: string[] }) => sql`
      insert into organise_items (user_id, user_book_id, highlight_id, state, names)
      values (${userId}, ${values.book ?? null}, ${values.highlight ?? null}, ${values.state ?? 'waiting'},
        ${values.names ?? []})`
    await expect(item({})).rejects.toThrow(/check/)
    await expect(item({ book: bookId, highlight: highlightId })).rejects.toThrow(/check/)
    await expect(item({ book: bookId, state: 'done' })).rejects.toThrow(/check/)
    await expect(item({ book: bookId, names: ['a', 'b', 'c', 'd', 'e', 'f'] })).rejects.toThrow(/check/)
    await item({ book: bookId })
    await expect(item({ book: bookId })).rejects.toThrow(/unique/)
    await item({ highlight: highlightId, state: 'proposed', names: ['wit'] })
    await sql`delete from user_books where id = ${bookId}`
    await sql`delete from highlights where id = ${highlightId}`
    expect(await sql`select 1 from organise_items`).toHaveLength(0)
  })

  it('add the offers of a book’s details, one a book and gone with it, and their setting, off for everyone', async () => {
    await migrateBefore('0095')
    const userId = await newMember('asker')
    await migrate({ url: databaseUrl })
    expect(await sql`select look_up_titles from users where id = ${userId}`).toEqual([{ look_up_titles: false }])
    const [book] = await sql<{ id: string }[]>`
      insert into user_books (user_id, title, author, language, chapter_count)
      values (${userId}, 'Tea', 'Ada', 'en', 1) returning id`
    const bookId = book?.id ?? ''
    const offer = (values: { source?: string; title?: string; work?: string; type?: string; year?: number }) => sql`
      insert into book_detail_offers (book_id, source, url, work, title, published_year, cover_type)
      values (${bookId}, ${values.source ?? 'open-library'}, 'https://openlibrary.org/works/OL1W',
        ${values.work ?? null}, ${values.title ?? 'Tea'}, ${values.year ?? null}, ${values.type ?? null})`
    await expect(offer({ source: '' })).rejects.toThrow(/check/)
    await expect(offer({ title: '' })).rejects.toThrow(/check/)
    await expect(offer({ work: 'OL1M' })).rejects.toThrow(/check/)
    await expect(offer({ year: 2101 })).rejects.toThrow(/check/)
    await expect(offer({ type: 'image/webp' })).rejects.toThrow(/check/)
    await offer({ work: 'OL1W', year: 1999 })
    await expect(offer({})).rejects.toThrow(/book_detail_offers_pkey/)
    await sql`delete from user_books where id = ${bookId}`
    expect(await sql`select 1 from book_detail_offers`).toHaveLength(0)
  })

  it('roll a failing file back completely', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'migrations-'))
    try {
      writeFileSync(join(dir, '0001_ok.sql'), 'create table ok (id int);')
      writeFileSync(join(dir, '0002_broken.sql'), 'create table half (id int); select * from missing_table;')
      await expect(migrate({ url: databaseUrl, dir })).rejects.toThrow()
      expect(await tables()).toEqual(['ok', 'schema_migrations'])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('create objects as the owner role when one is given', async () => {
    await sql`drop role if exists agentic_migrate_test_owner`
    await sql`create role agentic_migrate_test_owner nologin`
    await sql`grant usage, create on schema public to agentic_migrate_test_owner`
    try {
      await migrate({ url: databaseUrl, role: 'agentic_migrate_test_owner' })
      const owners = await sql<{ tableowner: string }[]>`
        select distinct tableowner from pg_tables where schemaname = 'public'`
      expect(owners.map((o) => o.tableowner)).toEqual(['agentic_migrate_test_owner'])
    } finally {
      await sql.unsafe('drop schema public cascade; create schema public').simple()
      await sql`drop role agentic_migrate_test_owner`
    }
  })

  afterAll(() => freshDatabase())
})
