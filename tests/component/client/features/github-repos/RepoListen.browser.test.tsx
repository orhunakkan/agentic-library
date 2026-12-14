import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { SiteMotion } from '~/client/components/SiteMotion'
import { ToastProvider } from '~/client/components/Toast'
import { ListenButton } from '~/client/features/github-repos/RepoListen'
import { RepoViewer } from '~/client/features/github-repos/RepoViewer'
import { PlayerDock } from '~/client/features/player/PlayerDock'
import { PlayerProvider } from '~/client/features/player/PlayerProvider'
import type { ReadAloudParts } from '~/client/features/player/player'
import { repoSpeechKey, withRepoSpeech } from '~/client/features/read-aloud/repo-speech'
import type { RepoViewState } from '~/shared/github-repos/contract'
import { OLD_COMMIT, REPO_ID, repoView } from '../../../../fixtures/offline-repos'
import { untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { selectPhrase } from '../../../../support/client/page-text'
import { deviceVoice, type FakeSpeech, fakeSpeech } from '../../../../support/client/read-aloud'
import { mountAt } from '../../../../support/client/router'

const speech = vi.hoisted(() => ({ current: null as FakeSpeech | null }))

/** The browser's speech, faked, with the chapter fetch wrapped as the app wraps it for repository files. */
vi.mock('~/client/features/read-aloud/browser-read-aloud', () => ({
  browserReadAloud: () => (): ReadAloudParts | null => {
    const parts = speech.current?.parts
    return parts
      ? { ...parts, controller: { ...parts.controller, fetchChapter: withRepoSpeech(parts.controller.fetchChapter) } }
      : null
  },
}))
const functions = vi.hoisted(() => ({ getAudioBookmarks: vi.fn(async () => ({ state: 'ready', bookmarks: [] })) }))
vi.mock('~/server/account-functions', () => ({
  getAskSetup: vi.fn(async () => ({ signedIn: false })),
  getRepoHighlights: vi.fn(async () => ({ state: 'ready', highlights: [] })),
  getRepoFolder: vi.fn(),
  getAudioBookmarks: functions.getAudioBookmarks,
}))

type Ready = Extract<RepoViewState, { state: 'ready' }>

const GUIDE: Ready = {
  state: 'ready',
  repo: repoView({ commit: OLD_COMMIT }),
  folders: [{ path: '', entries: [{ name: 'docs', path: 'docs', kind: 'folder', size: null }] }],
  target: {
    kind: 'file',
    file: {
      path: 'docs/guide.md',
      name: 'guide.md',
      size: 60,
      lines: 5,
      content: {
        kind: 'markdown',
        view: 'preview',
        markdown: {
          frontMatter: [],
          externalImages: 0,
          nodes: [
            { t: 'el', tag: 'h1', c: [{ t: 'text', v: 'Guide' }] },
            { t: 'text', v: '\n' },
            { t: 'el', tag: 'p', c: [{ t: 'text', v: 'Install the tools first. Then run the tests.' }] },
          ],
        },
      },
    },
  },
  refreshed: null,
}

async function open(data: Ready = GUIDE, offline: { pictures: string[] } | null = null) {
  await mountAt(
    `/account/repos/${REPO_ID}?path=docs/guide.md`,
    <ToastProvider>
      <PlayerProvider>
        <RepoViewer data={data} path="docs/guide.md" offline={offline} />
        <PlayerDock />
      </PlayerProvider>
    </ToastProvider>,
    { viewer: { username: 'ada' } },
  )
}

/** What is marked as being read, as its text. */
const marked = () => [...(CSS.highlights.get('ra-sentence') ?? [])].map((r) => String(r))

/** Selects `phrase` in the preview, as a reader would by dragging over it. */
const select = (phrase: string) => selectPhrase(document.querySelector('[data-testid="repo-file"] .repo-md'), phrase)

beforeEach(async () => {
  speech.current = fakeSpeech({ voices: [deviceVoice('Samantha')] })
  CSS.highlights.clear()
  localStorage.clear()
  await page.viewport(1280, 900)
})

describe('Listening to a repository’s Markdown file', () => {
  it('starts at the top with the device’s voice, marking each sentence, and keeps no place', async () => {
    await open()
    await userEvent.click(page.getByTestId('repo-listen'))
    await expect.poll(() => speech.current?.said).toEqual(['Guide'])
    expect(speech.current?.lastVoice()).toBe('Samantha')
    await expect.poll(marked).toEqual(['Guide'])
    speech.current?.finish()
    await expect.poll(() => speech.current?.said.at(-1)).toBe('Install the tools first.')
    await expect.poll(marked).toEqual(['Install the tools first.'])
    await expect.element(page.getByTestId('repo-listen')).toHaveTextContent('Pause')
    await userEvent.click(page.getByTestId('repo-listen'))
    expect(Object.keys(localStorage).filter((k) => k.startsWith('read-aloud-pos:'))).toEqual([])
    expect(localStorage.getItem(`read-aloud-pos:${repoSpeechKey(REPO_ID, 'docs/guide.md')}`)).toBeNull()
  })

  it('offers no listening bookmarks in the dock or the sheet, which a file can’t have', async () => {
    await open()
    await userEvent.click(page.getByTestId('repo-listen'))
    const dock = page.getByRole('region', { name: 'Read aloud' })
    await expect.element(dock).toBeVisible()
    await expect.element(dock.getByTestId('player-bookmark-moment')).not.toBeInTheDocument()
    await dock.getByRole('button', { name: /^Open player: / }).click()
    const sheet = page.getByRole('dialog', { name: 'Now playing' })
    await expect.element(sheet).toBeVisible()
    await expect.element(sheet.getByTestId('player-bookmark-moment')).not.toBeInTheDocument()
    expect(functions.getAudioBookmarks).not.toHaveBeenCalled()
  })

  it('reads from a selection', async () => {
    await open()
    select('Then run')
    await userEvent.click(page.getByTestId('selection-read-aloud'))
    await expect.poll(() => speech.current?.said).toEqual(['Then run the tests.'])
    await expect.poll(marked).toEqual(['Then run the tests.'])
  })

  it('reads the open file offline too, from what the page shows', async () => {
    await open(GUIDE, { pictures: [] })
    await userEvent.click(page.getByTestId('repo-listen'))
    await expect.poll(() => speech.current?.said).toEqual(['Guide'])
  })

  it('offers no Listen in a code view', async () => {
    const code: Ready = {
      ...GUIDE,
      target: {
        kind: 'file',
        file: {
          path: 'src/index.ts',
          name: 'index.ts',
          size: 20,
          lines: 1,
          content: {
            kind: 'code',
            code: { palette: [], lines: [[['const a = 1', 0, 0]]], highlighted: false },
            capped: false,
          },
        },
      },
    }
    await open(code)
    await expect.element(page.getByTestId('repo-title')).toBeVisible()
    await expect.element(page.getByTestId('repo-listen')).not.toBeInTheDocument()
  })
})

describe('Listening to a repository’s Markdown file on an e-ink display', () => {
  it('brings the sentence read into view at once, not smoothly', async () => {
    document.documentElement.setAttribute('data-reader-eink', 'on')
    onTestFinished(() => document.documentElement.removeAttribute('data-reader-eink'))
    await page.viewport(1280, 300)
    const scrolled = vi.spyOn(window, 'scrollBy')
    await mountAt(
      `/account/repos/${REPO_ID}?path=docs/guide.md`,
      <SiteMotion>
        <ToastProvider>
          <PlayerProvider>
            <RepoViewer data={GUIDE} path="docs/guide.md" offline={null} />
          </PlayerProvider>
        </ToastProvider>
      </SiteMotion>,
      { viewer: { username: 'ada' } },
    )
    await userEvent.click(page.getByTestId('repo-listen'))
    await expect.poll(marked).toEqual(['Guide'])
    speech.current?.finish()
    await expect.poll(marked).toEqual(['Install the tools first.'])
    await expect.poll(() => scrolled.mock.calls.length).toBeGreaterThan(0)
    for (const [options] of scrolled.mock.calls) expect(options).toMatchObject({ behavior: 'auto' })
  })
})

describe('the Listen button’s text', () => {
  it.each([
    ['not playing', false],
    ['playing', true],
  ])('reads in English as it did before translation: %s', async (_state, playing) => {
    await mountAt(`/account/repos/${REPO_ID}`, <ListenButton playing={playing} onListen={() => {}} />)
    await expect.element(page.getByTestId('repo-listen')).toBeVisible()
    expect(visibleText(document.body)).toMatchSnapshot()
  })

  it.each([
    ['not playing', false],
    ['playing', true],
  ])('leaves no English in the pseudo-locale: %s', async (_state, playing) => {
    await mountAt(`/account/repos/${REPO_ID}`, <ListenButton playing={playing} onListen={() => {}} />, {
      locale: 'en-XA',
    })
    await expect.element(page.getByTestId('repo-listen')).toBeVisible()
    expect(untranslatedWords(visibleText(document.body))).toEqual([])
  })
})
