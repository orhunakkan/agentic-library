import { afterAll, describe, expect, vi } from 'vitest'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { privateBookSlug } from '~/shared/content/book-slug'
import { it, raw } from '../../../support/server/db-test'

vi.mock('~/server/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/server/db')>()
  return { ...actual, getDb: vi.fn(actual.getDb) }
})

import { handleAccountExport } from '~/server/account-data/handler'
import { readAccount } from '~/server/account-data/store'
import { refFor } from '~/server/books/ref'
import { saveResult } from '~/server/quizzes/store'
import { EXPORT_LIMIT } from '~/server/rate-limit'
import type { QuizResultQuestion } from '~/shared/quizzes/contract'
import { brokenPool } from '../../../support/server/broken-db'
import { spend } from '../../../support/server/quota'
import {
  KEY_CIPHERTEXT,
  mailToken,
  PASSWORD_HASH,
  TOTP_CIPHERTEXT,
  userWithEveryRow,
  WEBHOOK_CIPHERTEXT,
} from '../../../support/server/user-rows'
import { sessionCookie, testUser } from '../../../support/server/users'

afterAll(async () => {
  await closeDb()
})

const origin = getConfig().appOrigin

async function signedIn(username = 'ada') {
  const user = await userWithEveryRow(raw, username)
  return { ...user, cookie: await sessionCookie(getDb(), user.userId) }
}

const download = (cookie: string | null) =>
  handleAccountExport(new Request(`${origin}/account/export`, { headers: cookie ? { cookie } : {} }))

describe('GET /account/export', () => {
  it('sends a signed-out visitor to sign in, back to Your data', async () => {
    const response = await download(null)
    expect([response.status, response.headers.get('location')]).toEqual([302, '/login?next=%2Faccount%23data'])
    expect(response.headers.get('cache-control')).toBe('private, no-store')
  })

  it('lists an OpenAI key’s status beside the Anthropic one, and not the key', async () => {
    const ada = await signedIn('ada')
    await raw`
      insert into api_keys (user_id, provider, ciphertext, iv, auth_tag, kek_id, last4)
      values (${ada.userId}, 'openai', ${Buffer.from('openai-ciphertext-must-not-leak')}, ${Buffer.alloc(12, 1)},
        ${Buffer.alloc(16, 2)}, 1, 'cd34')`
    const text = await (await download(ada.cookie)).text()
    const data = JSON.parse(text)
    expect(data.apiKeys.map((k: { provider: string; last4: string }) => [k.provider, k.last4])).toEqual([
      ['anthropic', 'ab12'],
      ['openai', 'cd34'],
    ])
    expect(Object.keys(data.apiKeys[1]).sort()).toEqual(Object.keys(data.apiKeys[0]).sort())
    expect(text).not.toContain(Buffer.from('openai-ciphertext-must-not-leak').toString('base64'))
    expect(text).not.toContain('openai-ciphertext')
  })

  it('downloads every section of the account, none of another user’s rows, and no secret', async () => {
    const ada = await signedIn('ada')
    await userWithEveryRow(raw, 'bob')
    await raw`insert into reading_year_goals (user_id, year, books, hours) values (${ada.userId}, 2025, null, 150)`
    await raw`update user_books set ebook_id = ${ada.bookId} where id = ${ada.audiobookId}`
    await raw`update user_books set series = 'ada-mark series', series_number = 2.5 where id = ${ada.bookId}`
    await raw`update book_ratings set stars = 5, half_stars = 9 where user_id = ${ada.userId} and book_slug is not null`
    await raw`update user_books set page_progression = 'rtl', text_direction = 'ltr', vertical = true where id = ${ada.bookId}`
    const response = await download(ada.cookie)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8')
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    const date = new Date().toISOString().slice(0, 10)
    expect(response.headers.get('content-disposition')).toBe(`attachment; filename="folio-account-ada-${date}.json"`)

    const text = await response.text()
    expect(text).toContain('\n  "format": "folio-account",')
    const data = JSON.parse(text)
    expect(data).toMatchObject({ format: 'folio-account', version: 2, site: origin })
    expect(data.account).toMatchObject({
      username: 'ada',
      role: 'member',
      aiModel: 'claude-haiku-5-5',
      speechModel: 'eleven_v4_turbo',
      notesPageColor: 'dark',
      email: 'ada@example.com',
      emailBouncedAt: null,
    })
    expect(data.account.emailVerifiedAt).toEqual(expect.any(String))
    expect(JSON.stringify(data)).not.toContain('ada-pending@example.com')
    expect(data.sessions.map((s: { device: string }) => s.device)).toEqual(['Safari on macOS', 'Unknown device'])
    expect(data.apiKeys).toEqual([expect.objectContaining({ provider: 'anthropic', last4: 'ab12' })])
    expect(data.twoStep).toEqual({ on: true, since: '2026-12-15T09:00:00.000Z', recoveryCodesLeft: 1 })
    expect(data.opdsKeys).toEqual([
      { name: 'ada-mark e-reader', createdAt: expect.any(String), lastUsedAt: '2026-12-01T09:00:00.000Z' },
    ])
    expect(text).not.toContain(Buffer.alloc(32, ada.userId % 256).toString('hex'))
    expect(data.connectedApps).toEqual([
      {
        name: 'ada-mark app',
        client: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
        scope: 'write',
        connectedAt: '2026-12-16T09:00:00.000Z',
        lastUsedAt: '2026-12-16T10:00:00.000Z',
      },
    ])
    expect(data.identities).toEqual([
      {
        issuer: 'https://id.example.org',
        subject: 'ada-subject',
        email: 'ada@id.example.org',
        createdAt: expect.any(String),
        lastUsedAt: null,
      },
    ])
    expect(data.readerSettings).toEqual({ theme: 'dark', font: 'literata', leading: 'normal', measure: 'normal' })
    expect(data.privateBooks).toEqual([
      expect.objectContaining({
        slug: privateBookSlug(ada.bookId),
        title: 'ada-mark book',
        chapters: ['Chapter one'],
        cover: { source: 'epub', width: 600, height: 900 },
        imageCount: 1,
        status: 'ready',
        series: 'ada-mark series',
        seriesNumber: 2.5,
        pageProgression: 'rtl',
        textDirection: 'ltr',
        vertical: true,
        audio: null,
      }),
      expect.objectContaining({
        slug: privateBookSlug(ada.audiobookId),
        title: 'ada-mark audiobook',
        chapters: [],
        series: null,
        seriesNumber: null,
        pageProgression: null,
        textDirection: null,
        vertical: false,
        audio: {
          narrator: 'Rex Reader',
          lengthMs: 9000,
          size: 36000,
          files: 1,
          chapters: [{ title: 'ada-mark audio chapter', durationMs: 9000 }],
          pairedWith: privateBookSlug(ada.bookId),
        },
      }),
    ])
    expect(data.highlights).toEqual([
      expect.objectContaining({
        book: { slug: 'pride-and-prejudice', title: 'Pride and Prejudice' },
        text: 'ada-mark highlight',
        color: 'yellow',
        style: 'underline',
        note: 'ada-mark note',
        tags: ['quotes'],
        review: { dueAt: '2026-12-11T09:00:00.000Z', reviewedAt: '2026-12-08T09:00:00.000Z', retired: false },
      }),
    ])
    expect(data.bookmarks[0]).toMatchObject({ book: { slug: privateBookSlug(ada.bookId), title: 'ada-mark book' } })
    expect(data.flashcards).toEqual([
      {
        book: { slug: 'pride-and-prejudice', title: 'Pride and Prejudice' },
        front: 'ada-mark card front',
        back: 'ada-mark card back',
        chapter: 'chapter-1',
        page: 1,
        box: 0,
        fsrs: null,
        dueAt: expect.any(String),
        createdAt: expect.any(String),
      },
    ])
    expect(data.flashcardReviews).toEqual([
      {
        book: { slug: 'pride-and-prejudice', title: 'Pride and Prejudice' },
        front: 'ada-mark card front',
        grade: 'good',
        reviewedAt: expect.any(String),
        revlog: { rating: 3 },
      },
    ])
    expect(data.vocabulary).toEqual([
      {
        book: { slug: privateBookSlug(ada.bookId), title: 'ada-mark book' },
        term: 'mark',
        lemma: null,
        language: 'en',
        sentence: 'ada-mark sentence',
        definition: 'ada-mark definition',
        chapter: 'one',
        page: 1,
        lookups: 1,
        createdAt: expect.any(String),
        lastLookedUpAt: expect.any(String),
      },
    ])
    expect(data.xray).toEqual([
      {
        book: { slug: privateBookSlug(ada.bookId), title: 'ada-mark book' },
        chapter: 0,
        toPage: null,
        model: 'claude-haiku-5-5',
        entries: [{ name: 'ada-mark name', kind: 'person', aliases: [], note: 'ada-mark note' }],
        createdAt: expect.any(String),
      },
    ])
    expect(data.audioBookmarks[0]).toMatchObject({
      kind: 'episode',
      positionMs: 61000,
      note: 'ada-mark listening note',
    })
    expect(data.readingPlaces[0]).toMatchObject({ page: 3, device: 'Safari on Mac' })
    expect(data.listeningPlaces[0]).toMatchObject({ kind: 'voice', chapter: 'one' })
    expect(data.koreaderFiles).toEqual([
      {
        book: { slug: privateBookSlug(ada.bookId), title: 'ada-mark book' },
        partialMd5: 'a'.repeat(32),
        nameMd5: 'b'.repeat(32),
        format: 'epub',
        linkedAt: expect.any(String),
        koreaderPlace: {
          progress: '/body/DocFragment[1].0',
          percentage: 0.5,
          deviceId: 'ada-mark-kobo',
          at: '2026-12-02T09:00:00.000Z',
        },
      },
    ])
    expect(data.listenQueue).toEqual([
      {
        book: { slug: privateBookSlug(ada.bookId), title: 'ada-mark book' },
        position: 0,
        addedAt: '2026-12-08T09:00:00.000Z',
      },
    ])
    expect(data.organiseSuggestions).toEqual([
      {
        book: { slug: privateBookSlug(ada.bookId), title: 'ada-mark book' },
        passage: null,
        names: ['ada-mark suggestion'],
        state: 'proposed',
        createdAt: '2026-12-17T09:00:00.000Z',
      },
      {
        book: { slug: 'pride-and-prejudice', title: 'Pride and Prejudice' },
        passage: 'ada-mark highlight',
        names: [],
        state: 'settled',
        createdAt: '2026-12-17T08:00:00.000Z',
      },
    ])
    expect(data.speechUsage).toEqual([
      { minute: expect.any(String), characters: 321, otherCharacters: 45, requests: 3 },
    ])
    expect(data.shelves).toEqual([
      expect.objectContaining({ name: 'ada-mark shelf', books: [expect.anything(), expect.anything()], rules: null }),
      expect.objectContaining({ name: 'ada-mark smart', books: [], rules: { statuses: ['finished'] } }),
    ])
    expect(data.removedBooks).toEqual([
      { book: { slug: 'pride-and-prejudice', title: 'Pride and Prejudice' }, removedAt: expect.any(String) },
    ])
    expect(data.ratings).toHaveLength(2)
    expect(data.ratings).toEqual(
      expect.arrayContaining([
        {
          book: { slug: 'pride-and-prejudice', title: 'Pride and Prejudice' },
          stars: 4.5,
          ratedAt: expect.any(String),
        },
        { book: { slug: privateBookSlug(ada.bookId), title: 'ada-mark book' }, stars: 2, ratedAt: expect.any(String) },
      ]),
    )
    expect(data.bookNotes).toEqual([
      {
        book: { slug: 'pride-and-prejudice', title: 'Pride and Prejudice' },
        text: 'ada-mark book note',
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      },
    ])
    expect(data.journal).toEqual([
      {
        book: { slug: privateBookSlug(ada.bookId), title: 'ada-mark book' },
        day: '2026-11-21',
        text: 'ada-mark entry',
        source: 'ask',
        question: 'Who tells it?',
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      },
    ])
    expect(data.askThreads).toEqual([
      {
        book: { slug: privateBookSlug(ada.bookId), title: 'ada-mark book' },
        title: 'ada-mark conversation',
        thread: {
          v: 1,
          wholeBook: false,
          turns: [{ role: 'user', text: 'ada-mark question', citations: [], at: 1 }],
        },
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      },
    ])
    expect(data.quizResults).toEqual([
      {
        id: expect.any(String),
        book: { slug: privateBookSlug(ada.bookId), title: 'ada-mark book' },
        chapter: 'one',
        page: 2,
        chapterIndex: 0,
        span: 'chapter',
        correct: 0,
        total: 1,
        questions: [
          {
            question: 'ada-mark quiz question',
            choices: ['Right', 'Wrong one', 'Wrong two', 'Wrong three'],
            answer: 0,
            picked: 1,
            why: 'The page says so.',
          },
        ],
        followUpOf: null,
        createdAt: expect.any(String),
      },
    ])
    expect(data.studyGuides).toEqual([
      {
        book: { slug: privateBookSlug(ada.bookId), title: 'ada-mark book' },
        chapter: 'one',
        page: 2,
        text: 'ada-mark study guide',
        citations: [],
        createdAt: expect.any(String),
      },
    ])
    expect(data.askPrompts).toEqual([
      {
        name: 'ada-mark prompt',
        appliesTo: 'pages',
        instruction: 'List who has come up so far.',
        position: 0,
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      },
    ])
    expect(data.notes).toEqual([
      {
        title: 'ada-mark note',
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
        pages: [{ version: 1, strokes: [{ tool: 'pen', color: 'blue', width: 'bold', points: [100, 200, 40] }] }],
        pageTexts: [
          {
            text: 'ada-mark handwriting',
            model: 'claude-haiku-5-5',
            readAt: expect.any(String),
            current: true,
            ownText: 'ada-mark typed',
            ownAt: expect.any(String),
          },
        ],
        link: {
          book: { slug: 'pride-and-prejudice', title: 'Pride and Prejudice' },
          kind: 'passage',
          chapter: 'chapter-1',
          page: 1,
          passage: 'ada-mark highlight',
          highlight: ada.highlightId,
          inText: false,
        },
      },
    ])
    expect(data.readingTime).toEqual([{ day: '2026-11-20', readingSeconds: 1234, listeningSeconds: 0 }])
    expect(data.readingSessions).toEqual([
      {
        id: expect.any(String),
        kind: 'reading',
        day: '2026-11-20',
        seconds: 1234,
        book: privateBookSlug(ada.bookId),
        startedAt: '2026-11-20T08:00:00.000Z',
        words: 2000,
        wordSeconds: 480,
      },
    ])
    expect(data.finishedBooks).toEqual([
      { book: { slug: privateBookSlug(ada.bookId), title: 'ada-mark book' }, finishedAt: '2026-11-25T09:00:00.000Z' },
    ])
    expect(data.readingStatus).toEqual([
      {
        book: { slug: 'pride-and-prejudice', title: 'Pride and Prejudice' },
        status: 'did_not_finish',
        stopped: { chapter: 'chapter-1', page: 3 },
        changedAt: '2026-11-26T09:00:00.000Z',
      },
    ])
    expect(data.readingGoals).toEqual([{ fromDay: '2026-11-01', minutes: 30, setAt: expect.any(String) }])
    expect(data.readingYearGoals).toEqual([
      { year: 2025, books: null, hours: 150, setAt: expect.any(String) },
      { year: 2026, books: 24, hours: null, setAt: expect.any(String) },
    ])
    expect(data.mailAddress).toEqual({ address: mailToken('ada'), createdAt: '2026-12-09T09:00:00.000Z' })
    expect(data.mailWaiting).toEqual([
      {
        kind: 'file',
        subject: 'ada-mark book',
        sender: { name: 'Ada', address: 'ada@example.com' },
        senderVerified: false,
        fileName: 'book.epub',
        size: 29,
        receivedAt: '2026-12-09T10:00:00.000Z',
      },
    ])
    expect(JSON.stringify(data)).not.toContain('file-bytes-that-must-not-leak')
    expect(data.feeds).toEqual([
      {
        url: 'https://ada-mark.example.com/feed.xml',
        siteUrl: 'https://ada-mark.example.com/',
        title: 'ada-mark feed',
        followedAt: '2026-12-09T10:30:00.000Z',
        checkedAt: '2026-12-09T11:00:00.000Z',
        items: [
          {
            title: 'ada-mark post',
            url: 'https://ada-mark.example.com/1',
            state: 'saved',
            publishedAt: '2026-12-08T09:00:00.000Z',
            foundAt: '2026-12-09T11:00:00.000Z',
          },
        ],
      },
    ])
    expect(data.readwiseSync).toEqual({
      sent: 7,
      sentThroughAt: null,
      lastSentAt: expect.any(String),
      paused: null,
      lastError: null,
      nextAttemptAt: null,
    })
    expect(data.aiEndpoint).toEqual({
      baseUrl: 'https://openrouter.ai/api/v1',
      model: 'ada-model',
      contextSize: 64000,
      speechModel: 'kokoro',
      speechVoices: ['af_heart'],
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
    })
    expect(data.webhooks).toEqual([
      {
        url: 'https://hooks.example.com/ada-mark',
        events: ['highlight.created'],
        paused: null,
        createdAt: expect.any(String),
        lastSuccessAt: null,
      },
    ])
    expect(data.account.timeZone).toBe('Europe/Istanbul')
    expect(data.account.locale).toBe('en')
    expect(data.account.saveWords).toBe(true)
    expect(data.account.keepAskHistory).toBe(false)
    expect(data.account.summariseArticles).toBe(false)
    expect(data.account.fileArticles).toBe(false)
    expect(data.account.lookUpTitles).toBe(false)
    expect(data.account.dailyReviewSize).toBe(10)
    expect(data).not.toHaveProperty('dailyReviewPicks')
    const [sessionId] = await raw<{ id: string }[]>`select id from reading_time where user_id = ${ada.userId}`
    expect(data.readingSessions.map((session: { id: string }) => session.id)).toEqual([sessionId?.id])
    expect(text.split(sessionId?.id ?? 'missing')).toHaveLength(2)
    expect(data.activity.map((e: { event: string }) => e.event)).toEqual([
      'account.exported',
      'logout',
      'login.succeeded',
    ])

    expect(text).not.toContain('bob')
    expect(text).not.toContain(PASSWORD_HASH)
    expect(text).not.toContain(KEY_CIPHERTEXT.toString('utf8'))
    expect(text).not.toContain(KEY_CIPHERTEXT.toString('base64'))
    for (const secret of [TOTP_CIPHERTEXT, WEBHOOK_CIPHERTEXT, Buffer.from('recovery-hash-must-not-leak')])
      for (const encoding of ['utf8', 'base64', 'hex'] as const) expect(text).not.toContain(secret.toString(encoding))
    expect(text).not.toContain('page text')
    expect(text).not.toContain('token-hash')

    const [event] = await raw<{ detail: { bytes: number } }[]>`
      select detail from audit_events where event = 'account.exported' and user_id = ${ada.userId}`
    expect(event?.detail).toEqual({ bytes: Buffer.byteLength(text) })
  })

  it('refuses the 11th download within the hour', async () => {
    const ada = await signedIn()
    await spend(getDb(), ada.userId, 'export', 1, new Date(Date.now() - 61 * 60_000))
    await spend(getDb(), ada.userId, 'export', EXPORT_LIMIT.max - 1)
    expect((await download(ada.cookie)).status).toBe(200)
    const limited = await download(ada.cookie)
    expect(limited.status).toBe(429)
    expect(limited.headers.get('content-type')).toBe('text/plain; charset=utf-8')
    expect(await limited.text()).toBe('You’ve downloaded your data 10 times in the last hour. Try again later.')
  })

  it('answers 500 when the database fails after sign-in, and logs it', async () => {
    const ada = await signedIn()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      vi.mocked(getDb).mockReturnValueOnce(getDb()).mockReturnValueOnce(brokenPool)
      const failed = await download(ada.cookie)
      expect([failed.status, await failed.text()]).toEqual([500, 'Something went wrong. Try again in a few minutes.'])
      expect(errors.mock.calls.map((call) => String(call[0]))).toEqual([expect.stringMatching(/^\[account export\] /)])
    } finally {
      errors.mockRestore()
    }
  })
})

describe('readAccount', () => {
  it('reads the setting to look new books up by title, and leaves the matches offered out', async () => {
    const ada = await userWithEveryRow(raw, 'ada')
    await raw`update users set look_up_titles = true where id = ${ada.userId}`
    await raw`
      insert into book_detail_offers (book_id, source, url, title, description)
      select id, 'open-library', 'https://openlibrary.org/works/OL1W', 'Offered title', 'About it.'
      from user_books where user_id = ${ada.userId} limit 1`
    const rows = await readAccount(getDb(), ada.userId)
    expect(rows?.account.lookUpTitles).toBe(true)
    expect(JSON.stringify(rows)).not.toContain('Offered title')
  })

  it('reads the filing setting, and which books the model put on a shelf', async () => {
    const ada = await userWithEveryRow(raw, 'ada')
    await raw`update users set file_articles = true where id = ${ada.userId}`
    await raw`update shelf_books set filed_by_model = true where user_book_id is not null`
    const rows = await readAccount(getDb(), ada.userId)
    expect(rows?.account.fileArticles).toBe(true)
    const marks = rows?.shelves.flatMap((shelf) => shelf.books.map((book) => [book.slug, book.filedByModel])) ?? []
    expect(marks).toHaveLength(2)
    expect(marks).toEqual(
      expect.arrayContaining([
        ['pride-and-prejudice', false],
        [null, true],
      ]),
    )
  })

  it('reads the article summaries setting, and each article’s summary, its model and the shelves suggested', async () => {
    const ada = await userWithEveryRow(raw, 'ada')
    const [article] = await raw<{ id: string }[]>`
      insert into user_books (user_id, title, author, language, chapter_count, status, ready_at, article_url, summary,
        summary_model, suggested_shelves)
      values (${ada.userId}, 'A long read', 'a', 'en', 1, 'ready', now(), 'https://a.test/', 'What it says.',
        'claude-haiku-5-5', '{Essays}')
      returning id`
    await raw`update users set summarise_articles = true where id = ${ada.userId}`
    const rows = await readAccount(getDb(), ada.userId)
    expect(rows?.account.summariseArticles).toBe(true)
    expect(rows?.privateBooks.find((book) => book.id === article?.id)).toMatchObject({
      summary: 'What it says.',
      summaryModel: 'claude-haiku-5-5',
      suggestedShelves: ['Essays'],
    })
  })

  it('keeps a note page’s text current when only the page’s template changed since it was read', async () => {
    const ada = await userWithEveryRow(raw, 'ada')
    const exported = async () => (await readAccount(getDb(), ada.userId))?.notes[0]
    expect((await exported())?.pageTexts[0]?.current).toBe(true)
    await raw`
      update note_pages set page = page || '{"template": "lined"}'
      where note_id in (select id from notes where user_id = ${ada.userId})`
    const note = await exported()
    expect(note?.pages[0]).toMatchObject({ template: 'lined' })
    expect(note?.pageTexts[0]?.current).toBe(true)
  })

  it('has a mixed quiz’s written answers, and how each was marked', async () => {
    const user = await testUser(getDb(), 'mixed', null)
    const marked = { why: 'The page says so.', feedback: null }
    const questions: QuizResultQuestion[] = [
      { question: 'Who?', choices: ['a', 'b', 'c', 'd'], answer: 0, picked: 1, why: 'So.' },
      {
        ...marked,
        kind: 'blank',
        question: 'She lives at ____.',
        accepted: ['Hartfield'],
        given: 'Hartfeild',
        right: true,
        markedBy: 'match',
      },
      {
        ...marked,
        kind: 'short',
        question: 'Why?',
        expected: 'To help.',
        points: ['Help'],
        given: 'For fun',
        right: false,
        markedBy: 'model',
        feedback: 'Say what she wants.',
      },
    ]
    const result = { chapter: 'one', page: 1, chapterIndex: 0, span: 'chapter' as const, followUpOf: null }
    await saveResult(getDb(), user.id, refFor('emma'), { id: crypto.randomUUID(), ...result, questions })
    const account = await readAccount(getDb(), user.id)
    expect(account?.quizResults).toEqual([expect.objectContaining({ correct: 1, total: 3, questions })])
  })

  it('is null for an unknown user', async () => {
    expect(await readAccount(getDb(), 999)).toBeNull()
  })
})
