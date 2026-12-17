import { createHash } from 'node:crypto'
import type { Sql } from 'postgres'

export const PASSWORD_HASH = '$argon2id$v=19$m=1024,t=1,p=1$c2FsdHNhbHQ$aGFzaGhhc2g'
export const KEY_CIPHERTEXT = Buffer.from('ciphertext-that-must-not-leak')
export const TOTP_CIPHERTEXT = Buffer.from('two-step-secret-that-must-not-leak')
export const WEBHOOK_CIPHERTEXT = Buffer.from('webhook-secret-that-must-not-leak')

/** A Folio email address's token for `username`, 26 letters from a-p, so each user's differs. */
export const mailToken = (username: string) =>
  [...createHash('sha256').update(username).digest('hex').slice(0, 26)]
    .map((digit) => String.fromCharCode(97 + Number.parseInt(digit, 16)))
    .join('')

export interface FilledUser {
  userId: number
  username: string
  bookId: string
  audiobookId: string
  shelfId: string
  /** The highlight the user's note is linked to. */
  highlightId: string
}

export async function userWithEveryRow(raw: Sql, username: string, role = 'member'): Promise<FilledUser> {
  const [user] = await raw<{ id: string }[]>`
    insert into users (username, password_hash, role, ai_model, email, email_verified_at)
    values (${username}, ${PASSWORD_HASH}, ${role}, 'claude-haiku-5-5', ${`${username}@example.com`}, now())
    returning id`
  const userId = Number(user?.id)
  const mark = `${username}-mark`

  await raw`
    insert into sessions (token_hash, user_id, expires_at, ip, user_agent)
    values (${Buffer.from(`${username}-token-hash`)}, ${userId}, now() + interval '30 days', '203.0.113.5',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15')`
  await raw`
    insert into api_keys (user_id, provider, ciphertext, iv, auth_tag, kek_id, last4)
    values (${userId}, 'anthropic', ${KEY_CIPHERTEXT}, ${Buffer.alloc(12, 1)}, ${Buffer.alloc(16, 2)}, 1, 'ab12')`
  await raw`
    insert into email_tokens (token_hash, user_id, purpose, email, expires_at)
    values (${Buffer.from(`${username}-email-token-hash`)}, ${userId}, 'verify', ${`${username}-pending@example.com`},
      now() + interval '1 day')`
  await raw`
    insert into signup_tokens (token_hash, kind, note, created_by, expires_at)
    values (${Buffer.from(`${username}-invite-hash`)}, 'invite', ${`${mark} invite`}, ${userId}, now() + interval '7 days')`
  await raw`
    insert into signup_tokens (token_hash, kind, email, expires_at, used_at, used_by)
    values (${Buffer.from(`${username}-signup-hash`)}, 'email', ${`${username}@example.com`}, now() + interval '7 days',
      now(), ${userId})`
  await raw`insert into login_attempts (username, ip, succeeded) values (${username}, '203.0.113.5', false)`
  await raw`
    insert into audit_events (user_id, event, ip, detail)
    values (${userId}, 'login.succeeded', '203.0.113.5', '{}'), (${userId}, 'logout', '203.0.113.5', '{}')`

  const [book] = await raw<{ id: string }[]>`
    insert into user_books (user_id, title, author, language, status, chapter_count, html_bytes, ready_at,
      description, image_count, image_bytes)
    values (${userId}, ${`${mark} book`}, 'Ada', 'en', 'ready', 1, 10, now(), null, 1, 4)
    returning id`
  const bookId = book?.id as string
  await raw`
    insert into user_book_chapters (book_id, position, slug, title, pages)
    values (${bookId}, 0, 'one', 'Chapter one', ${raw.json([`<p>${mark} page text</p>`])})`
  await raw`
    insert into user_book_pages (book_id, position, page, body, search)
    values (${bookId}, 0, 1, ${`${mark} page text`}, to_tsvector('simple', ${`${mark} page text`}))`
  await raw`
    insert into user_book_covers (book_id, media_type, bytes, width, height, source, sha256)
    values (${bookId}, 'image/png', ${Buffer.from('cover-bytes')}, 600, 900, 'epub', ${'a'.repeat(64)})`
  await raw`
    insert into user_book_images (book_id, n, media_type, bytes, width, height, sha256)
    values (${bookId}, 1, 'image/png', ${Buffer.from('pict')}, 20, 20, ${'b'.repeat(64)})`

  const [audiobook] = await raw<{ id: string }[]>`
    insert into user_books (user_id, title, author, language, status, chapter_count, ready_at, format, narrator,
      audio_ms, audio_bytes)
    values (${userId}, ${`${mark} audiobook`}, 'Ada', 'en', 'ready', 1, now(), 'audio', 'Rex Reader', 9000, 36000)
    returning id`
  const audiobookId = audiobook?.id as string
  await raw`
    insert into user_book_audio_files (book_id, n, media_type, bytes, received, duration_ms)
    values (${audiobookId}, 1, 'audio/mp4', 36000, 36000, 9000)`
  await raw`
    insert into user_book_audio_chapters (book_id, position, title, file_n, start_ms, duration_ms)
    values (${audiobookId}, 1, ${`${mark} audio chapter`}, 1, 0, 9000)`
  await raw`
    insert into user_book_overlay_clips (book_id, seq, file_n, start_ms, end_ms, text, ebook_chapter, page,
      start_offset, end_offset)
    values (${audiobookId}, 0, 1, 0, 2000, ${`${mark} narrated sentence`}, 0, 1, 0, 20)`

  await raw`
    insert into audio_transcripts (book_id, source, model, language, state, matched, sentences, finished_at)
    values (${audiobookId}, 'openai', 'gpt-transcribe', 'en', 'done', 1, 2, '2026-12-16T09:00:00Z')`
  await raw`
    insert into audio_transcript_pieces (book_id, seq, file_n, start_ms, end_ms, done_at, words, starts_ms, ends_ms)
    values (${audiobookId}, 0, 1, 0, 9000, '2026-12-16T09:00:00Z', ${[`${mark} said word`]}, '{0}', '{900}')`

  const [highlight] = await raw<{ id: string }[]>`
    insert into highlights (user_id, book_slug, chapter, page, start_offset, end_offset, exact, prefix, suffix, color,
      style, note, tags)
    values (${userId}, 'pride-and-prejudice', 'chapter-1', 1, 0, 9, ${`${mark} highlight`}, 'pre', 'suf', 'yellow',
      'underline',
      ${`${mark} note`}, '{quotes}')
    returning id`
  const highlightId = highlight?.id ?? ''
  await raw`
    insert into bookmarks (user_id, user_book_id, chapter, page, start_offset, end_offset, exact)
    values (${userId}, ${bookId}, 'one', 1, 0, 5, ${`${mark} bm`})`
  const [card] = await raw<{ id: string }[]>`
    insert into flashcards (user_id, book_slug, chapter, page, front, back, origin)
    values (${userId}, 'pride-and-prejudice', 'chapter-1', 1, ${`${mark} card front`}, ${`${mark} card back`}, 'quiz')
    returning id`
  await raw`
    insert into flashcard_reviews (card_id, user_id, grade, reviewed_at, revlog)
    values (${card?.id as string}, ${userId}, 3, now(), ${raw.json({ rating: 3 })})`
  await raw`
    insert into vocabulary_words (user_id, user_book_id, chapter, page, term, term_key, language, sentence, definition)
    values (${userId}, ${bookId}, 'one', 1, 'mark', 'mark', 'en', ${`${mark} sentence`}, ${`${mark} definition`})`
  await raw`
    insert into xray_chapters (user_id, user_book_id, chapter_index, text_hash, model, entries, input_tokens, output_tokens)
    values (${userId}, ${bookId}, 0, ${'a'.repeat(64)}, 'claude-haiku-5-5',
      ${raw.json([{ name: `${mark} name`, kind: 'person', aliases: [], note: `${mark} note` }])}, 1200, 90)`
  await raw`
    insert into audio_bookmarks (user_id, book_slug, kind, episode, position_ms, note)
    values (${userId}, 'fixture-audio-book', 'episode', 'episode-1', 61000, ${`${mark} listening note`})`
  await raw`
    insert into reading_places (user_id, book_slug, chapter, page, at, device)
    values (${userId}, 'pride-and-prejudice', 'chapter-1', 3, now(), 'Safari on Mac')`
  await raw`
    insert into listening_places (user_id, user_book_id, kind, chapter_index, chapter, page, start_offset, at, device)
    values (${userId}, ${bookId}, 'voice', 0, 'one', 1, 0, now(), 'Safari on Mac')`
  await raw`
    insert into reader_settings (user_id, settings, at, device)
    values (${userId}, ${raw.json({ theme: 'dark', font: 'literata', leading: 'normal', measure: 'normal' })}, now(),
      'Safari on Mac')`
  const [shelf] = await raw<{ id: string }[]>`
    insert into shelves (user_id, name, name_key) values (${userId}, ${`${mark} shelf`}, ${`${mark} shelf`})
    returning id`
  const shelfId = shelf?.id as string
  await raw`
    insert into shelf_books (shelf_id, user_id, book_slug) values (${shelfId}, ${userId}, 'pride-and-prejudice')`
  await raw`insert into shelf_books (shelf_id, user_id, user_book_id) values (${shelfId}, ${userId}, ${bookId})`
  await raw`
    insert into shelves (user_id, name, name_key, rules)
    values (${userId}, ${`${mark} smart`}, ${`${mark} smart`}, ${raw.json({ statuses: ['finished'] })})`
  await raw`insert into removed_books (user_id, book_slug) values (${userId}, 'pride-and-prejudice')`
  await raw`insert into book_ratings (user_id, book_slug, stars) values (${userId}, 'pride-and-prejudice', 4)`
  await raw`insert into book_ratings (user_id, user_book_id, stars) values (${userId}, ${bookId}, 2)`
  await raw`insert into book_notes (user_id, book_slug, body) values (${userId}, 'pride-and-prejudice', ${`${mark} book note`})`
  await raw`
    insert into journal_entries (user_id, user_book_id, day, body, source, question)
    values (${userId}, ${bookId}, '2026-11-21', ${`${mark} entry`}, 'ask', 'Who tells it?')`
  await raw`
    insert into ask_threads (id, user_id, user_book_id, title, thread, turn_count)
    values (gen_random_uuid(), ${userId}, ${bookId}, ${`${mark} conversation`},
      ${raw.json({ v: 1, wholeBook: false, turns: [{ role: 'user', text: `${mark} question`, citations: [], at: 1 }] })},
      1)`
  await raw`
    insert into quiz_results (user_id, user_book_id, chapter, page, chapter_index, span, total, correct, questions)
    values (${userId}, ${bookId}, 'one', 2, 0, 'chapter', 1, 0, ${raw.json([
      {
        question: `${mark} quiz question`,
        choices: ['Right', 'Wrong one', 'Wrong two', 'Wrong three'],
        answer: 0,
        picked: 1,
        why: 'The page says so.',
      },
    ])})`
  await raw`
    insert into study_guides (user_id, user_book_id, chapter, page, body)
    values (${userId}, ${bookId}, 'one', 2, ${`${mark} study guide`})`
  await raw`
    insert into ask_prompts (user_id, name, applies_to, instruction, position)
    values (${userId}, ${`${mark} prompt`}, 'pages', 'List who has come up so far.', 0)`
  await raw`
    insert into github_repos (user_id, github_id, owner, name, default_branch, commit_sha)
    values (${userId}, 1001, 'folio-test', 'sample', 'main', repeat('1', 40))`
  await raw`
    insert into repo_highlights (user_id, repo_id, path, commit_sha, start_offset, end_offset, exact, color, note)
    select ${userId}, id, 'README.md', repeat('1', 40), 0, 9, ${`${mark} repo highlight`}, 'yellow',
      ${`${mark} repo note`}
    from github_repos where user_id = ${userId}`
  await raw`
    insert into organise_runs (user_id, answers, total, done) values (${userId}, 'anthropic claude-haiku-5-5', 2, 2)`
  await raw`
    insert into organise_items (user_id, user_book_id, state, names, created_at)
    values (${userId}, ${bookId}, 'proposed', ${[`${mark} suggestion`]}, '2026-12-17T09:00:00Z')`
  await raw`
    insert into organise_items (user_id, highlight_id, state, created_at)
    values (${userId}, ${highlightId}, 'settled', '2026-12-17T08:00:00Z')`
  await raw`
    insert into speech_usage (user_id, minute, characters, other_characters, requests)
    values (${userId}, date_trunc('minute', now()), 321, 45, 3)`
  const [note] = await raw<{ id: string }[]>`
    insert into notes (user_id, title) values (${userId}, ${`${mark} note`}) returning id`
  const noteId = note?.id ?? ''
  const [notePage] = await raw<{ id: string }[]>`
    insert into note_pages (note_id, position, page)
    values (${noteId}, 0, ${raw.json({
      version: 1,
      strokes: [{ tool: 'pen', color: 'blue', width: 'bold', points: [100, 200, 40] }],
    })})
    returning id`
  await raw`
    insert into note_page_texts (page_id, text, page_md5, model, own_text, own_at)
    select id, ${`${mark} handwriting`}, md5(page::text), 'claude-haiku-5-5', ${`${mark} typed`}, now() from note_pages where id = ${notePage?.id ?? ''}`
  await raw`
    insert into note_links (note_id, user_id, book_slug, kind, highlight_id, chapter, page, start_offset, end_offset,
      exact, prefix, suffix)
    values (${noteId}, ${userId}, 'pride-and-prejudice', 'passage', ${highlightId}, 'chapter-1', 1, 0, 9,
      ${`${mark} highlight`}, 'pre', 'suf')`
  await raw`
    insert into highlight_reviews (highlight_id, user_id, fsrs, due_at, reviewed_at)
    values (${highlightId}, ${userId}, '{}'::jsonb, '2026-12-11T09:00:00Z', '2026-12-08T09:00:00Z')`
  await raw`
    insert into daily_review_picks (user_id, day, highlight_ids, done_ids)
    values (${userId}, '2026-12-08', ${[highlightId]}::uuid[], ${[highlightId]}::uuid[])`
  await raw`
    update users set time_zone = 'Europe/Istanbul', notes_page_color = 'dark', daily_review_size = 10, locale = 'en'
    where id = ${userId}`
  await raw`
    insert into speech_replacements (user_id, phrase, say, created_at)
    values (${userId}, ${`${mark} name`}, 'said so', '2026-12-15T09:00:00Z')`
  const [webhook] = await raw<{ id: string }[]>`
    insert into webhooks (user_id, url, events, ciphertext, iv, auth_tag, kek_id)
    values (${userId}, ${`https://hooks.example.com/${mark}`}, ${['highlight.created']}, ${WEBHOOK_CIPHERTEXT},
      ${Buffer.alloc(12, 1)}, ${Buffer.alloc(16, 2)}, 1)
    returning id`
  await raw`
    insert into webhook_deliveries (webhook_id, event, subject)
    values (${webhook?.id as string}, 'article.saved', ${bookId})`
  await raw`
    insert into reading_time (user_id, id, kind, day, seconds, user_book_id, started_at, words, word_seconds)
    values (${userId}, gen_random_uuid(), 'reading', '2026-11-20', 1234, ${bookId}, '2026-11-20T08:00:00Z', 2000, 480)`
  await raw`insert into finished_books (user_id, user_book_id) values (${userId}, ${bookId})`
  await raw`insert into book_reads (user_id, user_book_id, finished_at) values (${userId}, ${bookId}, '2026-11-25T09:00:00Z')`
  await raw`
    insert into book_status (user_id, book_slug, status, stopped_chapter, stopped_page, changed_at)
    values (${userId}, 'pride-and-prejudice', 'did_not_finish', 'chapter-1', 3, '2026-11-26T09:00:00Z')`
  await raw`insert into reading_goals (user_id, from_day, minutes) values (${userId}, '2026-11-01', 30)`
  await raw`insert into reading_year_goals (user_id, year, books, hours) values (${userId}, 2026, 24, null)`
  await raw`insert into readwise_sync (user_id, sent, last_sent_at) values (${userId}, 7, now())`
  await raw`
    insert into ai_endpoints (user_id, base_url, model, context_tokens, speech_model, speech_voices)
    values (${userId}, 'https://openrouter.ai/api/v1', ${`${username}-model`}, 64000, 'kokoro', ${['af_heart']}::text[])`
  await raw`
    insert into opds_keys (user_id, key_hash, name, last_used_at)
    values (${userId}, ${Buffer.alloc(32, userId % 256)}, ${`${mark} e-reader`}, '2026-12-01T09:00:00Z')`
  await raw`
    insert into koreader_files (user_book_id, user_id, partial_md5, name_md5, format, fragments, ko_progress,
      ko_percentage, ko_device_id, ko_at)
    values (${bookId}, ${userId}, ${'a'.repeat(32)}, ${'b'.repeat(32)}, 'epub', ${[0]}::integer[],
      '/body/DocFragment[1].0', 0.5, ${`${mark}-kobo`}, '2026-12-02T09:00:00Z')`
  await raw`
    insert into listen_queue (user_id, user_book_id, position, added_at)
    values (${userId}, ${bookId}, 0, '2026-12-08T09:00:00Z')`
  await raw`insert into mail_addresses (user_id, token, created_at) values (${userId}, ${mailToken(username)}, '2026-12-09T09:00:00Z')`
  await raw`
    insert into mail_items (user_id, message_id, kind, subject, sender_name, sender_address, file_name, file, bytes,
      received_at)
    values (${userId}, ${`${mark}@example.com`}, 'file', ${`${mark} book`}, 'Ada', 'ada@example.com', 'book.epub',
      ${Buffer.from('file-bytes-that-must-not-leak')}, 29, '2026-12-09T10:00:00Z')`
  const [feed] = await raw<{ id: string }[]>`
    insert into feeds (user_id, url, site_url, title, checked_at, created_at)
    values (${userId}, ${`https://${mark}.example.com/feed.xml`}, ${`https://${mark}.example.com/`}, ${`${mark} feed`},
      '2026-12-09T11:00:00Z', '2026-12-09T10:30:00Z')
    returning id`
  await raw`
    insert into feed_items (feed_id, user_id, guid, url, title, author, summary, published_at, found_at, state,
      article_id)
    values (${feed?.id as string}, ${userId}, 'post-1', ${`https://${mark}.example.com/1`}, ${`${mark} post`}, 'Ada',
      'A short summary', '2026-12-08T09:00:00Z', '2026-12-09T11:00:00Z', 'saved', ${bookId})`
  await raw`
    insert into handoffs (user_id, kind, value)
    values (${userId}, 'article-fetch', ${raw.json({ url: `https://${mark}.example.com/1`, pictures: [] })})`
  await raw`
    insert into passkeys (user_id, credential_id, public_key, transports, backed_up, name)
    values (${userId}, ${Buffer.from(`${username}-credential`)}, ${Buffer.from('public-key')}, '{internal}', true,
      ${`${mark} passkey`})`
  await raw`
    insert into passkey_challenges (challenge_hash, kind, user_id, ip, expires_at)
    values (${Buffer.from(`${username}-challenge`)}, 'register', ${userId}, '203.0.113.5', now() + interval '5 minutes')`
  await raw`
    insert into totp_credentials (user_id, ciphertext, iv, auth_tag, kek_id, confirmed_at)
    values (${userId}, ${TOTP_CIPHERTEXT}, ${Buffer.alloc(12, 1)}, ${Buffer.alloc(16, 2)}, 1, '2026-12-15T09:00:00Z')`
  await raw`
    insert into totp_recovery_codes (user_id, code_hash) values (${userId}, ${Buffer.from('recovery-hash-must-not-leak')})`
  await raw`
    insert into oidc_states (state_hash, intent, user_id, code_verifier, nonce, next, ip, expires_at)
    values (${Buffer.from(`${username}-state`)}, 'link', ${userId}, 'verifier', 'nonce', '/account', '203.0.113.5',
      now() + interval '10 minutes')`
  await raw`
    insert into access_tokens (user_id, token_hash, name, expires_at, ip, user_agent)
    values (${userId}, ${Buffer.alloc(32, (userId % 255) + 1)}, ${`${mark} script`}, now() + interval '30 days',
      '203.0.113.5', 'curl/8.0')`
  const [app] = await raw<{ id: string }[]>`
    insert into connected_apps (user_id, client_id, name, scope, connected_at, last_used_at)
    values (${userId}, 'https://claude.ai/oauth/mcp-oauth-client-metadata', ${`${mark} app`}, 'write',
      '2026-12-16T09:00:00Z', '2026-12-16T10:00:00Z')
    returning id`
  await raw`
    insert into oauth_tokens (token_hash, app_id, kind, expires_at)
    values (${Buffer.from(`${username}-app-token-hash`)}, ${app?.id as string}, 'refresh', now() + interval '30 days')`
  await raw`
    insert into user_identities (user_id, issuer, subject, email)
    values (${userId}, 'https://id.example.org', ${`${username}-subject`}, ${`${username}@id.example.org`})`

  return { userId, username, bookId, audiobookId, shelfId, highlightId }
}

export const ROWS_PER_USER = {
  sessions: 1,
  api_keys: 1,
  email_tokens: 1,
  signup_tokens: 2,
  login_attempts: 1,
  user_books: 2,
  user_book_chapters: 1,
  user_book_pages: 1,
  user_book_audio_files: 1,
  user_book_audio_chapters: 1,
  user_book_overlay_clips: 1,
  audio_transcripts: 1,
  audio_transcript_pieces: 1,
  user_book_covers: 1,
  user_book_images: 1,
  highlights: 1,
  highlight_reviews: 1,
  daily_review_picks: 1,
  bookmarks: 1,
  flashcards: 1,
  flashcard_reviews: 1,
  vocabulary_words: 1,
  xray_chapters: 1,
  audio_bookmarks: 1,
  reading_places: 1,
  listening_places: 1,
  reader_settings: 1,
  shelves: 2,
  shelf_books: 2,
  removed_books: 1,
  book_ratings: 2,
  book_notes: 1,
  journal_entries: 1,
  ask_threads: 1,
  quiz_results: 1,
  study_guides: 1,
  ask_prompts: 1,
  notes: 1,
  note_pages: 1,
  note_page_texts: 1,
  note_links: 1,
  github_repos: 1,
  repo_highlights: 1,
  organise_runs: 1,
  organise_items: 2,
  speech_usage: 1,
  speech_replacements: 1,
  webhooks: 1,
  webhook_deliveries: 1,
  reading_time: 1,
  finished_books: 1,
  book_status: 1,
  book_reads: 1,
  reading_goals: 1,
  reading_year_goals: 1,
  readwise_sync: 1,
  ai_endpoints: 1,
  user_identities: 1,
  passkeys: 1,
  passkey_challenges: 1,
  oidc_states: 1,
  access_tokens: 1,
  opds_keys: 1,
  koreader_files: 1,
  listen_queue: 1,
  mail_addresses: 1,
  mail_items: 1,
  feeds: 1,
  feed_items: 1,
  handoffs: 1,
  totp_credentials: 1,
  totp_recovery_codes: 1,
  connected_apps: 1,
  oauth_tokens: 1,
} as const
