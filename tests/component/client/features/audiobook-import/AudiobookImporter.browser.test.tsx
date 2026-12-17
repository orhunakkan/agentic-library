import '~/client/styles/app.css'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { AudiobookImporter } from '~/client/features/audiobook-import/AudiobookImporter'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import chapter1Url from '../../../../fixtures/audio/chapter-1.mp3?url'
import chapter2Url from '../../../../fixtures/audio/chapter-2.mp3?url'
import chapter3Url from '../../../../fixtures/audio/chapter-3.mp3?url'
import threeChaptersUrl from '../../../../fixtures/audio/three-chapters.m4b?url'
import { json } from '../../../../support/client/answers'
import { type TestLocale, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mount } from '../../../../support/client/mount'

const realFetch = globalThis.fetch.bind(globalThis)

type Answer = (path: string, init?: RequestInit) => Response | Promise<Response>

const AUDIO_ID = 'audio-1'
const ISBN = '9780141439518'

/** The server taking the audiobook, every chunk of its audio, and its finish. */
const acceptEverything: Answer = (path, init) => {
  if (path === '/account/books/new-audiobook') return json(201, { id: AUDIO_ID })
  const chunk = /\/audio\/\d+\?offset=(\d+)$/.exec(path)
  if (chunk) return json(200, { received: Number(chunk[1]) + ((init?.body as Blob | undefined)?.size ?? 0) })
  if (path.endsWith('/audio/finish')) return json(200, { ok: true })
  if (path.includes('/cover?source=')) return json(200, { cover: {} })
  return new Response(null, { status: 303 })
}

let answer: Answer

const pathOf = (input: RequestInfo | URL) =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : input.url

beforeEach(() => {
  answer = acceptEverything
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const path = pathOf(input)
    return path.startsWith('/account/') ? answer(path, init) : realFetch(input, init)
  })
})

/** Answers the request to `at` with `reply`, and accepts the rest. */
function refuse(at: (path: string) => boolean, reply: () => Response | Promise<Response>) {
  answer = (path, init) => (at(path) ? reply() : acceptEverything(path, init))
}

/** Never answers the request to `at`; resolves once it is asked. */
function hold(at: (path: string) => boolean): Promise<void> {
  const asked = Promise.withResolvers<void>()
  refuse(at, () => {
    asked.resolve()
    return new Promise<Response>(() => {})
  })
  return asked.promise
}

async function fixture(url: string, name: string, type: string) {
  return new File([await (await realFetch(url)).arrayBuffer()], name, { type })
}

const mp3s = () =>
  Promise.all(
    [chapter1Url, chapter2Url, chapter3Url].map((url, i) => fixture(url, `ćĥàṕţéŕ-${i + 1}.mp3`, 'audio/mpeg')),
  )
const m4b = async () => [await fixture(threeChaptersUrl, 'ţĥŕéé-ćĥàṕţéŕŝ.m4b', 'audio/mp4')]

type OnImported = Parameters<typeof AudiobookImporter>[0]['onImported']

function importer(files: File[], locale: TestLocale, onImported: OnImported = async () => {}, titleLookup = false) {
  mount(
    <AudiobookImporter
      files={files}
      audioBytesUsed={0}
      titleLookup={titleLookup}
      limits={DEFAULT_LIMITS}
      onImported={onImported}
      onCancel={() => {}}
    />,
    { locale },
  )
}

/** Opens the review, with the title, author and narrator accented, as the files' own tags are data in English. */
async function review(files: File[], locale: TestLocale, onImported?: OnImported, titleLookup?: boolean) {
  importer(files, locale, onImported, titleLookup)
  await expect.element(page.getByTestId('audiobook-import-title')).toBeVisible()
  await userEvent.fill(page.getByTestId('audiobook-import-title'), 'Ţĥé Ŝàḿṕłé')
  await userEvent.fill(page.getByTestId('audiobook-import-author'), 'Àðà Ŀóvéłàćé')
  await userEvent.fill(page.getByTestId('audiobook-import-narrator'), 'Ŕéx Ŕéàðéŕ')
  for (const [i, title] of page.getByTestId('audiobook-import-chapter-title').elements().entries())
    await userEvent.fill(title, `Ćĥàṕţéŕ ${i + 1}`)
}

const submit = () => page.getByTestId('audiobook-import-submit').click()

/** Each state, with what puts the importer in it; each resolves to the test id of what shows it. */
const STATES: [string, (locale: TestLocale) => Promise<string>][] = [
  [
    'reading the files',
    async (locale) => {
      const files = await mp3s()
      for (const file of files) vi.spyOn(file, 'slice').mockReturnValue(new Blob([new Uint8Array(0)]))
      vi.spyOn(files[0] as File, 'arrayBuffer').mockReturnValue(new Promise(() => {}))
      importer(files, locale)
      return 'audiobook-import-reading'
    },
  ],
  [
    'reviewing MP3 files',
    async (locale) => {
      await review(await mp3s(), locale)
      return 'audiobook-import-submit'
    },
  ],
  [
    'reviewing an M4B file',
    async (locale) => {
      await review(await m4b(), locale)
      return 'audiobook-import-submit'
    },
  ],
  ...(
    [
      ['the library is full', json(409, { error: 'quota', max: 25 })],
      ['the audiobooks are over their room', json(409, { error: 'quota', scope: 'audio', max: 5 * 1024 ** 3 })],
      ['the server is short of space', json(409, { error: 'quota', scope: 'server' })],
      ['too many imports this hour', json(409, { error: 'quota', scope: 'rate' })],
      ['the audio is copy-protected', json(415, { error: 'drm' })],
      ['the server can’t read it', json(422, { error: 'unreadable', reason: 'Ńó àúðíó ŝţŕéàḿ' })],
      ['the server can’t read it, with no reason', json(422, { error: 'unreadable' })],
      ['the reader was signed out', json(401, { error: 'signed_out' })],
      ['the upload was lost', json(404, { error: 'incomplete' })],
      ['the audiobook isn’t valid', json(400, { error: 'invalid' })],
      ['the server failed', json(500, { error: 'failed' })],
    ] as const
  ).map(([refusal, reply]): [string, (locale: TestLocale) => Promise<string>] => [
    `refused: ${refusal}`,
    async (locale) => {
      refuse(
        (path) => path === '/account/books/new-audiobook',
        () => reply.clone(),
      )
      await review(await mp3s(), locale)
      await submit()
      return 'audiobook-import-error'
    },
  ]),
  [
    'uploading',
    async (locale) => {
      const sending = hold((path) => /\/audio\/\d+\?offset=/.test(path))
      await review(await mp3s(), locale)
      await submit()
      await sending
      return 'audiobook-import-uploading'
    },
  ],
  [
    'stopped uploading',
    async (locale) => {
      refuse(
        (path) => /\/audio\/1\?offset=/.test(path),
        () => json(503, {}),
      )
      await review(await m4b(), locale)
      /** The upload tries again after 1, 3 and 9 seconds before it stops; the test moves the clock on rather than waiting. */
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      try {
        await submit()
        await vi.waitFor(async () => {
          await vi.advanceTimersByTimeAsync(9_000)
          expect(page.getByTestId('audiobook-import-stopped').query()).not.toBeNull()
        })
      } finally {
        vi.useRealTimers()
      }
      await expect.element(page.getByTestId('audiobook-import-stopped')).toBeVisible()
      return 'audiobook-import-resume'
    },
  ],
  [
    'checking the audiobook',
    async (locale) => {
      const finishing = hold((path) => path.endsWith('/audio/finish'))
      await review(await mp3s(), locale)
      await submit()
      await finishing
      return 'audiobook-import-checking'
    },
  ],
  [
    'looking up the details',
    async (locale) => {
      const lookingUp = hold((path) => path.endsWith('/fill-details'))
      await review(await mp3s(), locale)
      await userEvent.fill(page.getByTestId('import-isbn'), ISBN)
      await submit()
      await lookingUp
      return 'audiobook-import-details'
    },
  ],
]

async function show(act: (locale: TestLocale) => Promise<string>, locale: TestLocale) {
  const shown = await act(locale)
  await expect.element(page.getByTestId(shown).first()).toBeVisible()
}

describe('AudiobookImporter’s lookup of a saved audiobook', () => {
  const asked = () =>
    vi.mocked(globalThis.fetch).mock.calls.filter(([input]) => pathOf(input).endsWith('/fill-details'))
  const imported = () => vi.fn<OnImported>(async () => {})

  it('asks for what it lacks once it is saved, and says what was filled in', async () => {
    const lookup = Promise.withResolvers<Response>()
    refuse(
      (path) => path === `/account/books/${AUDIO_ID}/fill-details`,
      () => lookup.promise,
    )
    const onImported = imported()
    await review(await mp3s(), 'en', onImported)
    await userEvent.fill(page.getByTestId('import-isbn'), ISBN)
    await submit()
    await expect
      .element(page.getByTestId('audiobook-import-details'))
      .toHaveTextContent('Looking up the cover and details…')
    expect(page.getByTestId('audiobook-import-cancel').query()).toBeNull()
    /** It is saved, so leaving loses nothing and the browser doesn't ask. */
    expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true)
    lookup.resolve(json(200, { changed: { cover: true, series: true } }))
    await vi.waitFor(() =>
      expect(onImported).toHaveBeenCalledExactlyOnceWith(AUDIO_ID, undefined, undefined, ['cover', 'series']),
    )
  })

  it('asks nothing without an ISBN', async () => {
    const onImported = imported()
    await review(await mp3s(), 'en', onImported)
    await submit()
    await vi.waitFor(() =>
      expect(onImported).toHaveBeenCalledExactlyOnceWith(AUDIO_ID, undefined, undefined, undefined),
    )
    expect(asked()).toEqual([])
  })

  it('asks without an ISBN too when titles may be looked up', async () => {
    const onImported = imported()
    await review(await mp3s(), 'en', onImported, true)
    await submit()
    await vi.waitFor(() => expect(onImported).toHaveBeenCalledOnce())
    expect(asked()).toHaveLength(1)
  })

  it('is imported though its lookup fails', async () => {
    refuse(
      (path) => path.endsWith('/fill-details'),
      () => Promise.reject(new TypeError('offline')),
    )
    const onImported = imported()
    await review(await mp3s(), 'en', onImported)
    await userEvent.fill(page.getByTestId('import-isbn'), ISBN)
    await submit()
    await vi.waitFor(() => expect(onImported).toHaveBeenCalledOnce())
    expect(asked()).toHaveLength(1)
  })
})

describe('AudiobookImporter’s text', () => {
  it.each(STATES)(
    'reads in English as it did before translation: %s',
    async (_state, act) => {
      await show(act, 'en')
      expect(visibleText(document.body)).toMatchSnapshot()
    },
    30_000,
  )

  /** Folio's name stays as it is. */
  it.each(STATES)(
    'leaves no English in the pseudo-locale: %s',
    async (_state, act) => {
      await show(act, 'en-XA')
      expect(untranslatedWords(visibleText(document.body), ['Folio'])).toEqual([])
    },
    30_000,
  )
})
