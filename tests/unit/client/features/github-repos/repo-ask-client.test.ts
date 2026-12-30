import { describe, expect, it, vi } from 'vitest'
import {
  readAnswer,
  repoAskMessage,
  repoThread,
  sendRepoQuestion,
  setRepoThread,
} from '~/client/features/github-repos/repo-ask-client'
import type { AskEvent } from '~/shared/ask/events'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const REPO = '7d4c1e2a-3b5f-4a6d-8e9f-0a1b2c3d4e5f'
const request = { path: 'src/index.ts', question: 'What does add do?', quote: null, history: [] }

function answer(status: number, body: string) {
  const fetch = vi.fn(async () => new Response(body, { status }))
  vi.stubGlobal('fetch', fetch)
  return fetch
}

async function* stream(...events: AskEvent[]): AsyncGenerator<AskEvent> {
  yield* events
}

describe('sendRepoQuestion', () => {
  it('posts the question to the repository’s Ask and reads the streamed events', async () => {
    const fetch = answer(200, '{"type":"text","text":"Hi"}\n{"type":"done","stop":"end_turn"}\n')
    const signal = new AbortController().signal
    const result = await sendRepoQuestion(REPO, request, signal)
    expect(fetch).toHaveBeenCalledWith(`/account/repos/${REPO}/ask`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(request),
      signal,
    })
    if (!result.ok) throw new Error('refused')
    const events: AskEvent[] = []
    for await (const event of result.events) events.push(event)
    expect(events).toEqual([
      { type: 'text', text: 'Hi' },
      { type: 'done', stop: 'end_turn' },
    ])
  })

  it('maps each refusal to its problem, GitHub’s own included, keeping when to try again', async () => {
    const signal = new AbortController().signal
    answer(409, '{"error":"no_key"}')
    expect(await sendRepoQuestion(REPO, request, signal)).toEqual({ ok: false, problem: 'no_key' })
    answer(429, '{"error":"limit","retryAt":"2026-12-03T18:00:00.000Z"}')
    expect(await sendRepoQuestion(REPO, request, signal)).toEqual({
      ok: false,
      problem: 'limit',
      retryAt: '2026-12-03T18:00:00.000Z',
    })
    answer(503, '{"error":"busy","retryAt":"2026-12-03T18:00:00.000Z"}')
    expect(await sendRepoQuestion(REPO, request, signal)).toEqual({
      ok: false,
      problem: 'github_busy',
      retryAt: '2026-12-03T18:00:00.000Z',
    })
    answer(502, '{"error":"unavailable"}')
    expect(await sendRepoQuestion(REPO, request, signal)).toEqual({ ok: false, problem: 'github_unavailable' })
    answer(500, 'not json')
    expect(await sendRepoQuestion(REPO, request, signal)).toEqual({ ok: false, problem: 'failed' })
  })
})

describe('readAnswer', () => {
  it('builds the answer from text and citations, reporting each change', async () => {
    const seen: string[] = []
    const citation = { pageHref: `/account/repos/${REPO}?path=README.md`, label: 'README.md', citedText: 'Hello' }
    const read = await readAnswer(
      stream(
        { type: 'text', text: 'It adds' },
        { type: 'citation', ...citation },
        { type: 'text', text: ' two numbers.' },
        { type: 'done', stop: 'end_turn' },
      ),
      (a) => seen.push(a.text),
    )
    expect(read.problem).toBeNull()
    expect(read.answer.citations).toEqual([citation])
    expect(read.answer.text).toMatch(/^It adds.+ two numbers\.$/)
    expect(seen.length).toBe(3)
  })

  it('answers the problem a stream ends with: an error, a refusal, or no ending', async () => {
    expect((await readAnswer(stream({ type: 'error', code: 'key_rejected' }), () => {})).problem).toBe('key_rejected')
    expect((await readAnswer(stream({ type: 'done', stop: 'refusal' }), () => {})).problem).toBe('refusal')
    expect((await readAnswer(stream({ type: 'text', text: 'cut' }), () => {})).problem).toBe('failed')
  })
})

const english = testI18n('en')
const pseudo = testI18n('en-XA')
const repoAskText = (...args: Parameters<typeof repoAskMessage>) => english._(repoAskMessage(...args))

describe('repoAskMessage', () => {
  it('words GitHub’s problems as the repository page does', () => {
    expect(repoAskText('github_busy', 'anthropic')).toBe(
      'GitHub is busy or Folio’s share of it is used up. Try again in a minute.',
    )
    expect(repoAskText('github_unavailable', 'openai')).toBe('Couldn’t reach GitHub. Try again.')
  })

  it('says a reader on their own endpoint needs Claude, GPT or Gemini for a repository', () => {
    expect(repoAskText('no_key', 'compatible')).toBe(
      'Ask about a repository works with a Claude, GPT or Gemini model. Choose one on the API keys page.',
    )
  })

  it('words the rest as Ask does, per provider, with when to try again', () => {
    expect(repoAskText('no_key', 'openai')).toBe('Add an OpenAI API key to ask questions with a GPT model.')
    expect(repoAskText('limit', 'anthropic', '2026-12-03T18:00:00.000Z')).toMatch(
      /^You’ve asked a lot this hour\. Try again at /,
    )
  })

  it('writes the time to try again as the page’s locale writes one', () => {
    expect(repoAskText('github_busy', 'anthropic', '2026-12-03T18:00:00.000Z', 'en')).toMatch(/after \d\d:\d\d\.$/)
  })

  /** Intl writes a time in the pseudo-locale as English does, with its own PM, which the catalogue doesn't accent. */
  it('leaves no English in the pseudo-locale', () => {
    const problems = ['github_busy', 'github_unavailable', 'no_key', 'limit', 'busy'] as const
    for (const problem of problems)
      expect(
        untranslatedWords(
          [pseudo._(repoAskMessage(problem, 'compatible', '2026-12-03T18:00:00.000Z', 'en-XA'))],
          ['GitHub', 'Folio', 'API', 'Claude', 'GPT', 'PM'],
        ),
      ).toEqual([])
  })
})

describe('the threads', () => {
  it('keep each repository’s turns in memory', () => {
    expect(repoThread('a')).toEqual([])
    const turns = [{ role: 'user' as const, text: 'Q', citations: [], at: 1 }]
    setRepoThread('a', turns)
    expect(repoThread('a')).toBe(turns)
    expect(repoThread('b')).toEqual([])
  })
})
