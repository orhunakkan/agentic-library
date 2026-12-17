import { describe, expect, it } from 'vitest'
import { type AccountRows, exportFileName, toAccountExport, USER_TABLES } from '~/server/account-data/export'
import { citationMarker } from '~/shared/ask/events'
import { privateBookSlug } from '~/shared/content/book-slug'

const at = (minute: number) => new Date(Date.UTC(2026, 10, 6, 12, minute))
const BOOK_ID = '6f1c0000-0000-4000-8000-000000000001'
const AUDIOBOOK_ID = '6f1c0000-0000-4000-8000-000000000002'
const NOTE_HIGHLIGHT_ID = '6f1c0000-0000-4000-8000-000000000003'

const rows = (): AccountRows => ({
  account: {
    username: 'ada',
    role: 'member',
    createdAt: at(0),
    passwordChangedAt: at(1),
    aiModel: null,
    speechModel: 'eleven_v4',
    notesPageColor: 'dark',
    email: 'ada@example.com',
    emailVerifiedAt: at(2),
    emailBouncedAt: null,
    timeZone: 'Europe/Istanbul',
    locale: 'en',
    saveWords: false,
    keepAskHistory: true,
    summariseArticles: true,
    fileArticles: true,
    lookUpTitles: true,
    dailyReviewSize: 10,
  },
  sessions: [
    {
      userAgent: 'Mozilla/5.0 (iPhone) Safari/605.1',
      ip: '203.0.113.5',
      createdAt: at(2),
      lastSeenAt: at(3),
      expiresAt: at(4),
    },
  ],
  apiKeys: [{ provider: 'anthropic', last4: 'ab12', createdAt: at(5), lastUsedAt: null, lastValidatedAt: at(6) }],
  aiEndpoint: {
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'meta-llama/llama-4',
    contextTokens: 128000,
    speechModel: 'kokoro',
    speechVoices: ['af_heart', 'am_michael'],
    createdAt: at(5),
    updatedAt: at(6),
  },
  twoStep: { since: at(6), recoveryCodesLeft: 9 },
  passkeys: [{ name: 'Chrome on macOS', createdAt: at(7), lastUsedAt: null, backedUp: true, transports: ['internal'] }],
  identities: [
    {
      issuer: 'https://id.example.org',
      subject: 'sub-ada',
      email: 'ada@id.example.org',
      createdAt: at(7),
      lastUsedAt: at(8),
    },
  ],
  accessTokens: [
    {
      name: 'API tests',
      scope: 'read',
      createdAt: at(7),
      lastUsedAt: null,
      expiresAt: at(8),
      ip: '203.0.113.6',
      userAgent: 'Mozilla/5.0 (iPhone) Safari/605.1',
    },
  ],
  opdsKeys: [{ name: 'Kobo Libra', createdAt: at(7), lastUsedAt: at(8) }],
  connectedApps: [
    { name: 'Claude', clientId: 'https://claude.ai/client', scope: 'read', connectedAt: at(7), lastUsedAt: null },
  ],
  githubRepos: [
    { owner: 'addyosmani', name: 'agent-skills', ref: null, addedAt: at(7), openedAt: at(8), goneAt: null },
  ],
  repoHighlights: [
    {
      owner: 'addyosmani',
      name: 'agent-skills',
      path: 'docs/guide.md',
      commit: '1'.repeat(40),
      text: 'Install it first.',
      color: 'green',
      note: 'Step one.',
      createdAt: at(8),
      updatedAt: at(9),
    },
  ],
  readerSettings: { theme: 'dark', font: 'literata', leading: 'normal', measure: 'normal', extra: 'dropped' },
  privateBooks: [
    {
      id: BOOK_ID,
      title: 'My notes',
      author: 'Ada',
      language: 'en',
      status: 'ready',
      chapters: ['One', 'Two'],
      description: null,
      isbn: null,
      publisher: null,
      publishedYear: null,
      series: null,
      seriesNumber: null,
      pageProgression: null,
      textDirection: null,
      vertical: false,
      openLibraryWork: null,
      cover: { source: 'epub', width: 600, height: 900 },
      imageCount: 2,
      articleUrl: 'https://news.example/a-long-read',
      articleWords: 1840,
      archivedAt: at(9),
      summary: 'What it says.',
      summaryModel: 'claude-haiku-5-5',
      suggestedShelves: ['Essays'],
      audio: null,
      createdAt: at(7),
      readyAt: at(8),
    },
    {
      id: AUDIOBOOK_ID,
      title: 'Heard',
      author: 'Ada',
      language: 'en',
      status: 'ready',
      chapters: [],
      description: null,
      isbn: null,
      publisher: null,
      publishedYear: null,
      series: 'The Expanse',
      seriesNumber: 1.5,
      pageProgression: 'rtl' as const,
      textDirection: null,
      vertical: false,
      openLibraryWork: null,
      cover: null,
      imageCount: 0,
      articleUrl: null,
      articleWords: null,
      archivedAt: null,
      summary: null,
      summaryModel: null,
      suggestedShelves: [],
      audio: {
        narrator: 'Rex',
        lengthMs: 9000,
        bytes: 36000,
        files: 1,
        chapters: [{ title: 'Opening', durationMs: 9000, extra: 'dropped' } as { title: string; durationMs: number }],
        ebookId: BOOK_ID,
      },
      createdAt: at(7),
      readyAt: at(8),
    },
  ],
  highlights: [
    {
      slug: 'pride-and-prejudice',
      userBookId: null,
      chapter: 'chapter-1',
      page: 1,
      text: 'It is a truth',
      color: 'yellow',
      style: 'underline',
      note: 'A note',
      tags: ['stoicism', 'quotes'],
      createdAt: at(9),
      updatedAt: at(10),
      review: { dueAt: at(30), reviewedAt: at(29), retiredAt: at(29) },
    },
    {
      slug: 'gone-from-the-library',
      userBookId: null,
      chapter: null,
      page: 4,
      text: 'Old text',
      color: 'blue',
      style: 'fill',
      note: null,
      tags: [],
      createdAt: at(11),
      updatedAt: at(11),
      review: null,
    },
  ],
  bookmarks: [{ slug: null, userBookId: BOOK_ID, chapter: 'one', page: 2, text: 'Opening words', createdAt: at(12) }],
  flashcards: [
    {
      slug: 'pride-and-prejudice',
      userBookId: null,
      front: 'Who is Mr. Darcy?',
      back: 'A proud gentleman.',
      chapter: 'chapter-3',
      page: 2,
      box: 2,
      fsrs: { stability: 3.2, difficulty: 5.1, state: 2 },
      dueAt: at(20),
      createdAt: at(12),
    },
  ],
  flashcardReviews: [
    {
      slug: 'pride-and-prejudice',
      userBookId: null,
      front: 'Who is Mr. Darcy?',
      grade: 3,
      reviewedAt: at(19),
      revlog: { rating: 3, stability: 1.5 },
    },
  ],
  vocabulary: [
    {
      slug: null,
      userBookId: BOOK_ID,
      term: 'proud',
      lemma: 'pride',
      language: 'en',
      sentence: 'He was proud.',
      definition: 'Adjective: Feeling pride.',
      chapter: 'one',
      page: 2,
      lookups: 3,
      createdAt: at(12),
      lastLookedUpAt: at(13),
    },
  ],
  xray: [
    {
      slug: 'pride-and-prejudice',
      userBookId: null,
      chapter: 2,
      toPage: 7,
      model: 'claude-haiku-5-5',
      entries: [{ name: 'Mr. Darcy', kind: 'person', aliases: ['Darcy'], note: 'Proud at the assembly.' }],
      createdAt: at(21),
    },
  ],
  audioBookmarks: [
    {
      slug: 'fixture-audio-book',
      userBookId: null,
      kind: 'episode',
      episode: 'episode-1',
      positionMs: 61000,
      chapter: null,
      page: null,
      text: null,
      note: 'Ask Sam.',
      createdAt: at(13),
    },
  ],
  readingPlaces: [
    {
      slug: 'pride-and-prejudice',
      userBookId: null,
      chapter: 'chapter-1',
      page: 3,
      at: at(14),
      device: 'Safari on Mac',
    },
  ],
  koreaderFiles: [
    {
      slug: null,
      userBookId: BOOK_ID,
      partialMd5: '0123456789abcdef0123456789abcdef',
      nameMd5: 'fedcba9876543210fedcba9876543210',
      format: 'epub',
      linkedAt: at(14),
      koreaderPlace: { progress: '/body/DocFragment[3].0', percentage: 0.25, deviceId: 'kobo-1', at: at(15) },
    },
  ],
  listeningPlaces: [
    {
      slug: null,
      userBookId: BOOK_ID,
      kind: 'voice',
      episode: null,
      positionMs: null,
      chapter: 'one',
      page: 1,
      at: at(15),
      device: 'Safari on Mac',
    },
  ],
  listenQueue: [
    { slug: null, userBookId: BOOK_ID, position: 0, addedAt: at(16) },
    { slug: 'pride-and-prejudice', userBookId: null, position: 1, addedAt: at(17) },
  ],
  shelves: [
    {
      id: 'shelf-1',
      name: 'To read',
      createdAt: at(16),
      rules: null,
      books: [{ slug: 'pride-and-prejudice', userBookId: null, addedAt: at(17), filedByModel: true }],
    },
    { id: 'shelf-2', name: 'Done', createdAt: at(16), rules: { statuses: ['finished'] }, books: [] },
  ],
  removedBooks: [{ slug: 'pride-and-prejudice', userBookId: null, removedAt: at(22) }],
  ratings: [
    { slug: null, userBookId: BOOK_ID, stars: 2, ratedAt: at(26) },
    { slug: 'gone-from-the-library', userBookId: null, stars: 5, ratedAt: at(27) },
  ],
  bookNotes: [
    {
      slug: 'gone-from-the-library',
      userBookId: null,
      body: 'A whole-book note',
      createdAt: at(26),
      updatedAt: at(27),
    },
  ],
  journal: [
    {
      slug: null,
      userBookId: BOOK_ID,
      day: '2026-11-21',
      body: 'An answer\nkept',
      source: 'ask',
      question: 'Who tells it?',
      createdAt: at(28),
      updatedAt: at(29),
    },
  ],
  askThreads: [
    {
      slug: 'pride-and-prejudice',
      userBookId: null,
      title: 'Who is Darcy?',
      thread: { v: 1, wholeBook: false, turns: [{ role: 'user', text: 'Who is Darcy?', citations: [], at: 5 }] },
      createdAt: at(30),
      updatedAt: at(31),
    },
  ],
  quizResults: [
    {
      id: '00000000-0000-4000-8000-000000000002',
      slug: 'pride-and-prejudice',
      userBookId: null,
      chapter: 'chapter-3',
      page: 2,
      chapterIndex: 2,
      span: 'two',
      correct: 1,
      total: 1,
      questions: [{ question: 'Who?', choices: ['A', 'B', 'C', 'D'], answer: 0, picked: 0, why: 'Because.' }],
      followUpOf: '00000000-0000-4000-8000-000000000001',
      createdAt: at(32),
    },
  ],
  studyGuides: [
    {
      slug: 'pride-and-prejudice',
      userBookId: null,
      chapter: 'chapter-3',
      page: 2,
      text: `Look at the ball.${citationMarker(0)}`,
      citations: [{ pageHref: '/read/pride-and-prejudice/chapter-3/2', label: 'Ch. 3 · p. 2', citedText: 'The ball' }],
      createdAt: at(33),
    },
  ],
  askPrompts: [
    {
      name: 'Who is who',
      appliesTo: 'pages',
      instruction: 'List the people so far.\nOne line each.',
      position: 0,
      createdAt: at(28),
      updatedAt: at(29),
    },
  ],
  notes: [
    {
      title: 'Sketches',
      pages: [
        { version: 1, strokes: [{ tool: 'pen', color: 'ink', width: 'fine', points: [10, 20, 50] }] },
        { version: 1, strokes: [] },
        { version: 1, strokes: [{ tool: 'highlighter', color: 'yellow', width: 'bold', points: [5, 6, 0] }] },
      ],
      pageTexts: [
        {
          text: 'Supply and demand\n- price',
          model: 'claude-haiku-5-5',
          readAt: at(34),
          current: true,
          ownText: 'Supply',
          ownAt: at(36),
        },
        null,
        { text: 'Typed', model: null, readAt: at(35), current: false, ownText: null, ownAt: null },
      ],
      createdAt: at(30),
      updatedAt: at(31),
      link: {
        slug: null,
        userBookId: BOOK_ID,
        kind: 'passage',
        chapter: 'one',
        page: 2,
        passage: 'It is a truth',
        highlightId: NOTE_HIGHLIGHT_ID,
        inText: false,
      },
    },
    {
      title: null,
      pages: [{ version: 1, strokes: [] }],
      pageTexts: [null],
      createdAt: at(32),
      updatedAt: at(33),
      link: null,
    },
  ],
  organiseSuggestions: [
    { slug: null, userBookId: BOOK_ID, passage: null, names: ['Trade'], state: 'proposed', createdAt: at(34) },
    {
      slug: 'pride-and-prejudice',
      userBookId: null,
      passage: 'It is a truth',
      names: [],
      state: 'settled',
      createdAt: at(33),
    },
  ],
  speechUsage: [{ minute: at(21), characters: 1234, otherCharacters: 56, requests: 12 }],
  speechReplacements: [{ phrase: 'Nguyen', say: 'win', createdAt: at(33) }],
  webhooks: [
    {
      url: 'https://hooks.example.com/catch?token=1',
      events: ['highlight.created', 'article.saved'],
      paused: 'failing',
      createdAt: at(33).toISOString(),
      lastSuccessAt: null,
    },
  ],
  readingTime: [
    { day: '2026-11-06', readingSeconds: 1800, listeningSeconds: 600 },
    { day: '2026-11-05', readingSeconds: 60, listeningSeconds: 0 },
  ],
  readingSessions: [
    {
      id: '5a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d',
      kind: 'listening',
      day: '2026-11-06',
      seconds: 600,
      slug: null,
      userBookId: BOOK_ID,
      startedAt: at(27),
      words: 0,
      wordSeconds: 0,
    },
    {
      id: '6b2c3d4e-5f6a-4b7c-9d8e-0f1a2b3c4d5e',
      kind: 'reading',
      day: '2026-11-06',
      seconds: 1800,
      slug: 'pride-and-prejudice',
      userBookId: null,
      startedAt: at(26),
      words: 4100,
      wordSeconds: 1000,
    },
    {
      id: '7c3d4e5f-6a7b-4c8d-ae9f-1a2b3c4d5e6f',
      kind: 'reading',
      day: '2026-11-05',
      seconds: 60,
      slug: null,
      userBookId: null,
      startedAt: null,
      words: 0,
      wordSeconds: 0,
    },
  ],
  finishedBooks: [{ slug: 'pride-and-prejudice', userBookId: null, finishedAt: at(24) }],
  readingStatus: [
    {
      slug: null,
      userBookId: BOOK_ID,
      status: 'did_not_finish',
      stopped: { chapter: 'one', page: 3 },
      changedAt: at(29),
    },
    { slug: 'pride-and-prejudice', userBookId: null, status: 'finished', stopped: null, changedAt: at(24) },
  ],
  readingGoals: [{ fromDay: '2026-11-01', minutes: 30, setAt: at(25) }],
  readingYearGoals: [
    { year: 2025, books: 12, hours: null, setAt: at(30) },
    { year: 2026, books: 24, hours: 200, setAt: at(31) },
  ],
  readwiseSync: {
    sent: 12,
    sentThroughAt: at(26),
    lastSentAt: at(27),
    paused: null,
    lastError: 'busy',
    nextAttemptAt: at(28),
  },
  mailAddress: { address: 'abcdefghijklmnopqrstuvwxyz@in.example.com', createdAt: at(32) },
  mailWaiting: [
    {
      kind: 'newsletter',
      subject: 'Issue 42',
      sender: { name: 'The Weekly Read', address: 'editor@weekly.example' },
      senderVerified: false,
      fileName: null,
      size: 1200,
      receivedAt: at(33),
    },
  ],
  feeds: [
    {
      url: 'https://slow.example.com/feed.xml',
      siteUrl: 'https://slow.example.com/',
      title: 'Slow Reads',
      followedAt: at(34),
      checkedAt: at(35),
      items: [
        {
          title: 'On slow reading',
          url: 'https://slow.example.com/1',
          state: 'saved',
          publishedAt: at(33),
          foundAt: at(35),
        },
        { title: 'No link', url: null, state: 'new', publishedAt: null, foundAt: at(35) },
      ],
    },
  ],
  activity: [
    { event: 'login.succeeded', at: at(18), ip: '203.0.113.5', detail: {} },
    { event: 'logout', at: at(20), ip: null, detail: {} },
    { event: 'api_key.saved', at: at(19), ip: null, detail: { provider: 'anthropic' } },
  ],
})

const options = {
  now: at(30),
  origin: 'https://agenticlibrary.app',
  titles: new Map([
    ['pride-and-prejudice', 'Pride and Prejudice'],
    ['fixture-audio-book', 'The Audio Book'],
  ]),
}

const keysOf = (value: unknown) => Object.keys(value as object)

function allKeys(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(allKeys)
  if (value && typeof value === 'object')
    return Object.entries(value).flatMap(([key, inner]) => [key, ...allKeys(inner)])
  return []
}

describe('toAccountExport', () => {
  const out = toAccountExport(rows(), options)

  it('has exactly these keys at every level', () => {
    expect(keysOf(out)).toEqual([
      'format',
      'version',
      'exportedAt',
      'site',
      'account',
      'sessions',
      'apiKeys',
      'aiEndpoint',
      'twoStep',
      'passkeys',
      'identities',
      'accessTokens',
      'opdsKeys',
      'connectedApps',
      'githubRepos',
      'repoHighlights',
      'readerSettings',
      'privateBooks',
      'highlights',
      'bookmarks',
      'flashcards',
      'flashcardReviews',
      'vocabulary',
      'xray',
      'audioBookmarks',
      'readingPlaces',
      'listeningPlaces',
      'listenQueue',
      'koreaderFiles',
      'shelves',
      'removedBooks',
      'ratings',
      'bookNotes',
      'journal',
      'askThreads',
      'quizResults',
      'studyGuides',
      'askPrompts',
      'notes',
      'organiseSuggestions',
      'speechUsage',
      'speechReplacements',
      'webhooks',
      'readingTime',
      'readingSessions',
      'finishedBooks',
      'readingStatus',
      'readingGoals',
      'readingYearGoals',
      'readwiseSync',
      'mailAddress',
      'mailWaiting',
      'feeds',
      'activity',
    ])
    expect(keysOf(out.account)).toEqual([
      'username',
      'role',
      'createdAt',
      'passwordChangedAt',
      'aiModel',
      'speechModel',
      'notesPageColor',
      'email',
      'emailVerifiedAt',
      'emailBouncedAt',
      'timeZone',
      'locale',
      'saveWords',
      'keepAskHistory',
      'summariseArticles',
      'fileArticles',
      'lookUpTitles',
      'dailyReviewSize',
    ])
    expect(keysOf(out.sessions[0])).toEqual(['device', 'ip', 'createdAt', 'lastSeenAt', 'expiresAt'])
    expect(keysOf(out.apiKeys[0])).toEqual(['provider', 'last4', 'createdAt', 'lastUsedAt', 'lastValidatedAt'])
    expect(keysOf(out.aiEndpoint)).toEqual([
      'baseUrl',
      'model',
      'contextSize',
      'speechModel',
      'speechVoices',
      'createdAt',
      'updatedAt',
    ])
    expect(out.twoStep).toEqual({ on: true, since: at(6).toISOString(), recoveryCodesLeft: 9 })
    expect(keysOf(out.passkeys[0])).toEqual(['name', 'createdAt', 'lastUsedAt', 'backedUp', 'transports'])
    expect(out.passkeys[0]).toEqual({
      name: 'Chrome on macOS',
      createdAt: at(7).toISOString(),
      lastUsedAt: null,
      backedUp: true,
      transports: ['internal'],
    })
    expect(out.identities).toEqual([
      {
        issuer: 'https://id.example.org',
        subject: 'sub-ada',
        email: 'ada@id.example.org',
        createdAt: at(7).toISOString(),
        lastUsedAt: at(8).toISOString(),
      },
    ])
    expect(keysOf(out.accessTokens[0])).toEqual([
      'name',
      'scope',
      'device',
      'ip',
      'createdAt',
      'lastUsedAt',
      'expiresAt',
    ])
    expect(out.accessTokens[0]).toEqual({
      name: 'API tests',
      scope: 'read',
      device: 'Safari on iPhone',
      ip: '203.0.113.6',
      createdAt: at(7).toISOString(),
      lastUsedAt: null,
      expiresAt: at(8).toISOString(),
    })
    expect(out.opdsKeys).toEqual([
      { name: 'Kobo Libra', createdAt: at(7).toISOString(), lastUsedAt: at(8).toISOString() },
    ])
    expect(out.connectedApps).toEqual([
      {
        name: 'Claude',
        client: 'https://claude.ai/client',
        scope: 'read',
        connectedAt: at(7).toISOString(),
        lastUsedAt: null,
      },
    ])
    expect(out.githubRepos).toEqual([
      {
        owner: 'addyosmani',
        name: 'agent-skills',
        ref: null,
        addedAt: at(7).toISOString(),
        openedAt: at(8).toISOString(),
        goneAt: null,
      },
    ])
    expect(out.repoHighlights).toEqual([
      {
        repository: 'addyosmani/agent-skills',
        path: 'docs/guide.md',
        commit: '1'.repeat(40),
        text: 'Install it first.',
        color: 'green',
        note: 'Step one.',
        createdAt: at(8).toISOString(),
        updatedAt: at(9).toISOString(),
      },
    ])
    expect(keysOf(out.readerSettings)).toEqual(['theme', 'font', 'leading', 'measure'])
    expect(keysOf(out.privateBooks[0])).toEqual([
      'slug',
      'title',
      'author',
      'language',
      'status',
      'chapters',
      'description',
      'isbn',
      'publisher',
      'publishedYear',
      'series',
      'seriesNumber',
      'pageProgression',
      'textDirection',
      'vertical',
      'openLibraryWork',
      'cover',
      'imageCount',
      'articleUrl',
      'articleWords',
      'archivedAt',
      'summary',
      'summaryModel',
      'suggestedShelves',
      'audio',
      'createdAt',
      'readyAt',
    ])
    expect(keysOf(out.privateBooks[0]?.cover)).toEqual(['source', 'width', 'height'])
    expect(out.privateBooks[0]?.audio).toBeNull()
    expect(out.privateBooks[0]).toMatchObject({
      articleUrl: 'https://news.example/a-long-read',
      articleWords: 1840,
      archivedAt: at(9).toISOString(),
      summary: 'What it says.',
      summaryModel: 'claude-haiku-5-5',
      suggestedShelves: ['Essays'],
    })
    expect(out.privateBooks[1]).toMatchObject({ articleUrl: null, articleWords: null, archivedAt: null })
    expect(out.privateBooks[0]).toMatchObject({ series: null, seriesNumber: null })
    expect(out.privateBooks[1]).toMatchObject({ series: 'The Expanse', seriesNumber: 1.5 })
    expect(out.privateBooks[1]?.audio).toEqual({
      narrator: 'Rex',
      lengthMs: 9000,
      size: 36000,
      files: 1,
      chapters: [{ title: 'Opening', durationMs: 9000 }],
      pairedWith: privateBookSlug(BOOK_ID),
    })
    expect(keysOf(out.highlights[0])).toEqual([
      'book',
      'chapter',
      'page',
      'text',
      'color',
      'style',
      'note',
      'tags',
      'createdAt',
      'updatedAt',
      'review',
    ])
    expect(out.highlights.map((h) => [h.color, h.style])).toEqual([
      ['yellow', 'underline'],
      ['blue', 'fill'],
    ])
    expect(out.highlights.map((h) => h.tags)).toEqual([['stoicism', 'quotes'], []])
    expect(out.highlights.map((h) => h.review)).toEqual([
      { dueAt: at(30).toISOString(), reviewedAt: at(29).toISOString(), retired: true },
      null,
    ])
    expect(keysOf(out.bookmarks[0])).toEqual(['book', 'chapter', 'page', 'text', 'createdAt'])
    expect(out.flashcards[0]).toEqual({
      book: { slug: 'pride-and-prejudice', title: 'Pride and Prejudice' },
      front: 'Who is Mr. Darcy?',
      back: 'A proud gentleman.',
      chapter: 'chapter-3',
      page: 2,
      box: 2,
      fsrs: { stability: 3.2, difficulty: 5.1, state: 2 },
      dueAt: at(20).toISOString(),
      createdAt: at(12).toISOString(),
    })
    expect(out.flashcardReviews).toEqual([
      {
        book: { slug: 'pride-and-prejudice', title: 'Pride and Prejudice' },
        front: 'Who is Mr. Darcy?',
        grade: 'good',
        reviewedAt: at(19).toISOString(),
        revlog: { rating: 3, stability: 1.5 },
      },
    ])
    expect(out.vocabulary).toEqual([
      {
        book: { slug: privateBookSlug(BOOK_ID), title: expect.any(String) },
        term: 'proud',
        lemma: 'pride',
        language: 'en',
        sentence: 'He was proud.',
        definition: 'Adjective: Feeling pride.',
        chapter: 'one',
        page: 2,
        lookups: 3,
        createdAt: at(12).toISOString(),
        lastLookedUpAt: at(13).toISOString(),
      },
    ])
    expect(out.xray).toEqual([
      {
        book: { slug: 'pride-and-prejudice', title: 'Pride and Prejudice' },
        chapter: 2,
        toPage: 7,
        model: 'claude-haiku-5-5',
        entries: [{ name: 'Mr. Darcy', kind: 'person', aliases: ['Darcy'], note: 'Proud at the assembly.' }],
        createdAt: at(21).toISOString(),
      },
    ])
    expect(keysOf(out.audioBookmarks[0])).toEqual([
      'book',
      'kind',
      'episode',
      'positionMs',
      'chapter',
      'page',
      'text',
      'note',
      'createdAt',
    ])
    expect(out.audioBookmarks[0]?.note).toBe('Ask Sam.')
    expect(keysOf(out.readingPlaces[0])).toEqual(['book', 'chapter', 'page', 'at', 'device'])
    expect(out.koreaderFiles).toEqual([
      {
        book: { slug: privateBookSlug(BOOK_ID), title: 'My notes' },
        partialMd5: '0123456789abcdef0123456789abcdef',
        nameMd5: 'fedcba9876543210fedcba9876543210',
        format: 'epub',
        linkedAt: at(14).toISOString(),
        koreaderPlace: {
          progress: '/body/DocFragment[3].0',
          percentage: 0.25,
          deviceId: 'kobo-1',
          at: at(15).toISOString(),
        },
      },
    ])
    expect(keysOf(out.listeningPlaces[0])).toEqual([
      'book',
      'kind',
      'episode',
      'positionMs',
      'chapter',
      'page',
      'at',
      'device',
    ])
    expect(keysOf(out.shelves[0])).toEqual(['name', 'createdAt', 'rules', 'books'])
    expect(out.shelves.map((s) => s.rules)).toEqual([null, { statuses: ['finished'] }])
    expect(keysOf(out.shelves[0]?.books[0])).toEqual(['book', 'addedAt', 'filedByModel'])
    expect(out.shelves[0]?.books[0]?.filedByModel).toBe(true)
    expect(keysOf(out.removedBooks[0])).toEqual(['book', 'removedAt'])
    expect(keysOf(out.ratings[0])).toEqual(['book', 'stars', 'ratedAt'])
    expect(out.bookNotes).toEqual([
      {
        book: { slug: 'gone-from-the-library', title: null },
        text: 'A whole-book note',
        createdAt: at(26).toISOString(),
        updatedAt: at(27).toISOString(),
      },
    ])
    expect(out.journal).toEqual([
      {
        book: { slug: privateBookSlug(BOOK_ID), title: 'My notes' },
        day: '2026-11-21',
        text: 'An answer\nkept',
        source: 'ask',
        question: 'Who tells it?',
        createdAt: at(28).toISOString(),
        updatedAt: at(29).toISOString(),
      },
    ])
    expect(out.askThreads).toEqual([
      {
        book: { slug: 'pride-and-prejudice', title: 'Pride and Prejudice' },
        title: 'Who is Darcy?',
        thread: { v: 1, wholeBook: false, turns: [{ role: 'user', text: 'Who is Darcy?', citations: [], at: 5 }] },
        createdAt: at(30).toISOString(),
        updatedAt: at(31).toISOString(),
      },
    ])
    expect(out.quizResults).toEqual([
      {
        id: '00000000-0000-4000-8000-000000000002',
        book: { slug: 'pride-and-prejudice', title: 'Pride and Prejudice' },
        chapter: 'chapter-3',
        page: 2,
        chapterIndex: 2,
        span: 'two',
        correct: 1,
        total: 1,
        questions: [{ question: 'Who?', choices: ['A', 'B', 'C', 'D'], answer: 0, picked: 0, why: 'Because.' }],
        followUpOf: '00000000-0000-4000-8000-000000000001',
        createdAt: at(32).toISOString(),
      },
    ])
    expect(out.studyGuides).toEqual([
      {
        book: { slug: 'pride-and-prejudice', title: 'Pride and Prejudice' },
        chapter: 'chapter-3',
        page: 2,
        text: 'Look at the ball.',
        citations: [
          { pageHref: '/read/pride-and-prejudice/chapter-3/2', label: 'Ch. 3 · p. 2', citedText: 'The ball' },
        ],
        createdAt: at(33).toISOString(),
      },
    ])
    expect(out.askPrompts).toEqual([
      {
        name: 'Who is who',
        appliesTo: 'pages',
        instruction: 'List the people so far.\nOne line each.',
        position: 0,
        createdAt: at(28).toISOString(),
        updatedAt: at(29).toISOString(),
      },
    ])
    expect(out.notes).toEqual([
      {
        title: 'Sketches',
        createdAt: at(30).toISOString(),
        updatedAt: at(31).toISOString(),
        pages: [
          { version: 1, strokes: [{ tool: 'pen', color: 'ink', width: 'fine', points: [10, 20, 50] }] },
          { version: 1, strokes: [] },
          { version: 1, strokes: [{ tool: 'highlighter', color: 'yellow', width: 'bold', points: [5, 6, 0] }] },
        ],
        pageTexts: [
          {
            text: 'Supply and demand\n- price',
            model: 'claude-haiku-5-5',
            readAt: at(34).toISOString(),
            current: true,
            ownText: 'Supply',
            ownAt: at(36).toISOString(),
          },
          null,
          {
            text: 'Typed',
            model: null,
            readAt: at(35).toISOString(),
            current: false,
            ownText: null,
            ownAt: null,
          },
        ],
        link: {
          book: { slug: privateBookSlug(BOOK_ID), title: 'My notes' },
          kind: 'passage',
          chapter: 'one',
          page: 2,
          passage: 'It is a truth',
          highlight: NOTE_HIGHLIGHT_ID,
          inText: false,
        },
      },
      {
        title: null,
        createdAt: at(32).toISOString(),
        updatedAt: at(33).toISOString(),
        pages: [{ version: 1, strokes: [] }],
        pageTexts: [null],
        link: null,
      },
    ])
    expect(out.organiseSuggestions).toEqual([
      {
        book: { slug: privateBookSlug(BOOK_ID), title: 'My notes' },
        passage: null,
        names: ['Trade'],
        state: 'proposed',
        createdAt: at(34).toISOString(),
      },
      {
        book: { slug: 'pride-and-prejudice', title: 'Pride and Prejudice' },
        passage: 'It is a truth',
        names: [],
        state: 'settled',
        createdAt: at(33).toISOString(),
      },
    ])
    expect(keysOf(out.speechUsage[0])).toEqual(['minute', 'characters', 'otherCharacters', 'requests'])
    expect(out.speechReplacements).toEqual([{ phrase: 'Nguyen', say: 'win', createdAt: at(33).toISOString() }])
    expect(out.webhooks).toEqual([
      {
        url: 'https://hooks.example.com/catch?token=1',
        events: ['highlight.created', 'article.saved'],
        paused: 'failing',
        createdAt: at(33).toISOString(),
        lastSuccessAt: null,
      },
    ])
    expect(out.readingTime).toEqual([
      { day: '2026-11-06', readingSeconds: 1800, listeningSeconds: 600 },
      { day: '2026-11-05', readingSeconds: 60, listeningSeconds: 0 },
    ])
    expect(out.readingSessions).toEqual([
      {
        id: '5a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d',
        kind: 'listening',
        day: '2026-11-06',
        seconds: 600,
        book: privateBookSlug(BOOK_ID),
        startedAt: at(27).toISOString(),
        words: 0,
        wordSeconds: 0,
      },
      {
        id: '6b2c3d4e-5f6a-4b7c-9d8e-0f1a2b3c4d5e',
        kind: 'reading',
        day: '2026-11-06',
        seconds: 1800,
        book: 'pride-and-prejudice',
        startedAt: at(26).toISOString(),
        words: 4100,
        wordSeconds: 1000,
      },
      {
        id: '7c3d4e5f-6a7b-4c8d-ae9f-1a2b3c4d5e6f',
        kind: 'reading',
        day: '2026-11-05',
        seconds: 60,
        book: null,
        startedAt: null,
        words: 0,
        wordSeconds: 0,
      },
    ])
    expect(out.finishedBooks).toEqual([
      { book: { slug: 'pride-and-prejudice', title: 'Pride and Prejudice' }, finishedAt: at(24).toISOString() },
    ])
    expect(out.readingStatus).toEqual([
      {
        book: { slug: privateBookSlug(BOOK_ID), title: 'My notes' },
        status: 'did_not_finish',
        stopped: { chapter: 'one', page: 3 },
        changedAt: at(29).toISOString(),
      },
      {
        book: { slug: 'pride-and-prejudice', title: 'Pride and Prejudice' },
        status: 'finished',
        stopped: null,
        changedAt: at(24).toISOString(),
      },
    ])
    expect(out.readingGoals).toEqual([{ fromDay: '2026-11-01', minutes: 30, setAt: at(25).toISOString() }])
    expect(out.readingYearGoals).toEqual([
      { year: 2025, books: 12, hours: null, setAt: at(30).toISOString() },
      { year: 2026, books: 24, hours: 200, setAt: at(31).toISOString() },
    ])
    expect(out.readwiseSync).toEqual({
      sent: 12,
      sentThroughAt: at(26).toISOString(),
      lastSentAt: at(27).toISOString(),
      paused: null,
      lastError: 'busy',
      nextAttemptAt: at(28).toISOString(),
    })
    expect(out.account.timeZone).toBe('Europe/Istanbul')
    expect(out.account.locale).toBe('en')
    expect(out.account.saveWords).toBe(false)
    expect(out.account.keepAskHistory).toBe(true)
    expect(out.account.summariseArticles).toBe(true)
    expect(out.account.fileArticles).toBe(true)
    expect(out.account.lookUpTitles).toBe(true)
    expect(keysOf(out.activity[0])).toEqual(['event', 'at', 'ip', 'detail'])
  })

  it('has no secret or internal anywhere', () => {
    const forbidden = /hash|ciphertext|^iv$|auth_?tag|offset|prefix|suffix|^pages$|bytes|token|password$/i
    /** A note's `pages` are the reader's own drawings, which the export is for; a book's pages (its text) stay out. */
    const withoutNotePages = { ...out, notes: out.notes.map(({ pages: _, ...note }) => note) }
    expect(allKeys(withoutNotePages).filter((key) => key !== 'accessTokens' && forbidden.test(key))).toEqual([])
  })

  it('carries every table that references users in a section', () => {
    for (const section of new Set(Object.values(USER_TABLES))) if (section) expect(keysOf(out)).toContain(section)
  })

  it('names every book by slug and title', () => {
    expect(out.highlights.map((h) => h.book)).toEqual([
      { slug: 'pride-and-prejudice', title: 'Pride and Prejudice' },
      { slug: 'gone-from-the-library', title: null },
    ])
    expect(out.bookmarks[0]?.book).toEqual({ slug: privateBookSlug(BOOK_ID), title: 'My notes' })
    expect(out.listeningPlaces[0]?.book).toEqual({ slug: privateBookSlug(BOOK_ID), title: 'My notes' })
    expect(out.audioBookmarks[0]?.book).toEqual({ slug: 'fixture-audio-book', title: 'The Audio Book' })
    expect(out.shelves[0]?.books[0]?.book).toEqual({ slug: 'pride-and-prejudice', title: 'Pride and Prejudice' })
    expect(out.removedBooks[0]).toEqual({
      book: { slug: 'pride-and-prejudice', title: 'Pride and Prejudice' },
      removedAt: at(22).toISOString(),
    })
    expect(out.ratings).toEqual([
      { book: { slug: privateBookSlug(BOOK_ID), title: 'My notes' }, stars: 2, ratedAt: at(26).toISOString() },
      { book: { slug: 'gone-from-the-library', title: null }, stars: 5, ratedAt: at(27).toISOString() },
    ])
    expect(out.privateBooks[0]).toMatchObject({ slug: privateBookSlug(BOOK_ID), title: 'My notes' })
    const everyBook = [
      ...out.highlights,
      ...out.bookmarks,
      ...out.audioBookmarks,
      ...out.readingPlaces,
      ...out.listeningPlaces,
      ...out.shelves.flatMap((s) => s.books),
      ...out.removedBooks,
      ...out.ratings,
      ...out.bookNotes,
      ...out.journal,
      ...out.askThreads,
      ...out.quizResults,
      ...out.studyGuides,
      ...out.finishedBooks,
      ...out.readingStatus,
    ].map((row) => keysOf(row.book))
    expect(everyBook.every((keys) => keys.join() === 'slug,title')).toBe(true)
  })

  it('gives an unpaired audiobook a null pairedWith', () => {
    const unpaired = rows()
    const audiobook = unpaired.privateBooks[1]
    if (audiobook?.audio) audiobook.audio.ebookId = null
    expect(toAccountExport(unpaired, options).privateBooks[1]?.audio?.pairedWith).toBeNull()
  })

  it('a private book no longer in the rows gets a null title', () => {
    const lost = toAccountExport({ ...rows(), privateBooks: [] }, options)
    expect(lost.bookmarks[0]?.book).toEqual({ slug: privateBookSlug(BOOK_ID), title: null })
  })

  it('stamps the format, the version, the site and the time, and resolves the model', () => {
    expect(out).toMatchObject({
      format: 'folio-account',
      version: 2,
      exportedAt: '2026-11-06T12:30:00.000Z',
      site: 'https://agenticlibrary.app',
    })
    expect(out.account.aiModel).toBe('claude-opus-5-5')
    expect(out.account.speechModel).toBe('eleven_v4')
    expect(
      toAccountExport({ ...rows(), account: { ...rows().account, speechModel: null } }, options).account.speechModel,
    ).toBe('eleven_v4_turbo')
    expect(out.account.notesPageColor).toBe('dark')
    expect(
      toAccountExport({ ...rows(), account: { ...rows().account, notesPageColor: null } }, options).account
        .notesPageColor,
    ).toBe('auto')
    expect(out.speechUsage).toEqual([
      { minute: '2026-11-06T12:21:00.000Z', characters: 1234, otherCharacters: 56, requests: 12 },
    ])
    expect(out.sessions[0]?.device).toBe('Safari on iPhone')
    expect(out.apiKeys[0]).toMatchObject({ lastUsedAt: null, lastValidatedAt: '2026-11-06T12:06:00.000Z' })
  })

  it('gives the reader’s endpoint, whose key is listed with the others by its last four characters only', () => {
    expect(out.aiEndpoint).toEqual({
      baseUrl: 'https://openrouter.ai/api/v1',
      model: 'meta-llama/llama-4',
      contextSize: 128000,
      speechModel: 'kokoro',
      speechVoices: ['af_heart', 'am_michael'],
      createdAt: at(5).toISOString(),
      updatedAt: at(6).toISOString(),
    })
    expect(USER_TABLES.ai_endpoints).toBe('aiEndpoint')
  })

  it('lists each read from book_reads and each status, and leaves the superseded finished_books out', () => {
    expect(USER_TABLES.book_reads).toBe('finishedBooks')
    expect(USER_TABLES.book_status).toBe('readingStatus')
    expect(USER_TABLES).toHaveProperty('finished_books', null)
  })

  it('puts each highlight’s daily review with the highlight, the daily size in the account, and leaves out the day’s picks', () => {
    expect(USER_TABLES.highlight_reviews).toBe('highlights')
    expect(USER_TABLES).toHaveProperty('daily_review_picks', null)
    expect(out.account.dailyReviewSize).toBe(10)
    const unset = toAccountExport({ ...rows(), account: { ...rows().account, dailyReviewSize: null } }, options)
    expect(unset.account.dailyReviewSize).toBe(5)
  })

  it('lists each yearly goal from reading_year_goals', () => {
    expect(USER_TABLES.reading_year_goals).toBe('readingYearGoals')
  })

  it('lists the Folio email address and each waiting item, without its body or file', () => {
    expect(USER_TABLES.mail_addresses).toBe('mailAddress')
    expect(USER_TABLES.mail_items).toBe('mailWaiting')
    expect(out.mailAddress).toEqual({
      address: 'abcdefghijklmnopqrstuvwxyz@in.example.com',
      createdAt: at(32).toISOString(),
    })
    expect(out.mailWaiting).toEqual([
      {
        kind: 'newsletter',
        subject: 'Issue 42',
        sender: { name: 'The Weekly Read', address: 'editor@weekly.example' },
        senderVerified: false,
        fileName: null,
        size: 1200,
        receivedAt: at(33).toISOString(),
      },
    ])
    expect(toAccountExport({ ...rows(), mailAddress: null }, options).mailAddress).toBeNull()
  })

  it('lists each feed followed with its posts, their states and dates', () => {
    expect(USER_TABLES.feeds).toBe('feeds')
    expect(USER_TABLES.feed_items).toBe('feeds')
    expect(out.feeds).toEqual([
      {
        url: 'https://slow.example.com/feed.xml',
        siteUrl: 'https://slow.example.com/',
        title: 'Slow Reads',
        followedAt: at(34).toISOString(),
        checkedAt: at(35).toISOString(),
        items: [
          {
            title: 'On slow reading',
            url: 'https://slow.example.com/1',
            state: 'saved',
            publishedAt: at(33).toISOString(),
            foundAt: at(35).toISOString(),
          },
          { title: 'No link', url: null, state: 'new', publishedAt: null, foundAt: at(35).toISOString() },
        ],
      },
    ])
    const unchecked = { ...rows().feeds[0], checkedAt: null } as AccountRows['feeds'][number]
    expect(toAccountExport({ ...rows(), feeds: [unchecked] }, options).feeds[0]?.checkedAt).toBeNull()
  })

  it('lists the listening queue in its order, each book with when it was added', () => {
    expect(USER_TABLES.listen_queue).toBe('listenQueue')
    expect(out.listenQueue).toEqual([
      { book: { slug: privateBookSlug(BOOK_ID), title: 'My notes' }, position: 0, addedAt: at(16).toISOString() },
      {
        book: { slug: 'pride-and-prejudice', title: 'Pride and Prejudice' },
        position: 1,
        addedAt: at(17).toISOString(),
      },
    ])
  })

  it('keeps the endpoint as the chosen model', () => {
    const chosen = toAccountExport({ ...rows(), account: { ...rows().account, aiModel: 'compatible' } }, options)
    expect(chosen.account.aiModel).toBe('compatible')
  })

  it('lists activity newest first', () => {
    expect(out.activity.map((e) => e.event)).toEqual(['logout', 'api_key.saved', 'login.succeeded'])
  })

  it('keeps the settings’ four values only, and null when none were synced', () => {
    expect(out.readerSettings).toEqual({ theme: 'dark', font: 'literata', leading: 'normal', measure: 'normal' })
    expect(toAccountExport({ ...rows(), readerSettings: null }, options).readerSettings).toBeNull()
  })

  it('handles an account with nothing in it', () => {
    const empty = toAccountExport(
      {
        ...rows(),
        sessions: [],
        apiKeys: [],
        aiEndpoint: null,
        twoStep: null,
        passkeys: [],
        identities: [],
        accessTokens: [],
        opdsKeys: [],
        connectedApps: [],
        githubRepos: [],
        repoHighlights: [],
        readerSettings: null,
        privateBooks: [],
        highlights: [],
        bookmarks: [],
        flashcards: [],
        flashcardReviews: [],
        vocabulary: [],
        xray: [],
        audioBookmarks: [],
        readingPlaces: [],
        listeningPlaces: [],
        shelves: [],
        removedBooks: [],
        ratings: [],
        bookNotes: [],
        journal: [],
        askPrompts: [],
        notes: [],
        organiseSuggestions: [],
        speechUsage: [],
        speechReplacements: [],
        webhooks: [],
        readingTime: [],
        readingSessions: [],
        finishedBooks: [],
        readingStatus: [],
        readingGoals: [],
        readingYearGoals: [],
        readwiseSync: null,
        activity: [],
      },
      options,
    )
    expect(empty.highlights).toEqual([])
    expect(empty.readwiseSync).toBeNull()
    expect(empty.readingYearGoals).toEqual([])
    expect(empty.aiEndpoint).toBeNull()
    expect(empty.account.username).toBe('ada')
  })
})

describe('exportFileName', () => {
  it('is the username and the UTC date', () => {
    expect(exportFileName('ada', new Date('2026-11-06T23:59:00-05:00'))).toBe('folio-account-ada-2026-11-07.json')
  })
})
