import { fork } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enter, IN_FLIGHT_MAX, resetPacing } from '~/server/articles/pacing'
import { readPage } from '~/server/articles/read-page'
import { draftArticle, type ReadabilityResult } from '~/shared/articles/article-draft'

/** The real one, watched, so a test can see what the child is started with. */
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>()
  return { ...actual, fork: vi.fn(actual.fork) }
})

/** These run the real child process, as the server does, so they say whether Node can load it from source. */

const ADDRESS = 'https://example.com/a'
const PROSE = `<p>${'A sentence of a letter, long enough to be read. '.repeat(20)}</p>`

/** One of Readability's patterns takes most of a minute over a `srcset` of one 200 KB word and then another. */
const SLOW = `<html><body><article>${PROSE.repeat(5)}<img srcset="${'a'.repeat(200_000)} b"></article></body></html>`
/** Nested deeper than the parser's stack can follow: it is slow to say so, and then throws. */
const DEEP = `<html><body>${'<div>'.repeat(20_000)}${PROSE}${'</div>'.repeat(20_000)}</body></html>`

beforeEach(() => {
  resetPacing()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => resetPacing())

/** Counts a 50 ms timer in this process while `work` runs: it stops when something holds the process up. */
async function ticksDuring(work: Promise<unknown>): Promise<{ ticks: number; ms: number }> {
  let ticks = 0
  const timer = setInterval(() => ticks++, 50)
  const started = performance.now()
  await work
  clearInterval(timer)
  return { ticks, ms: performance.now() - started }
}

/** How many places to read a page are free now. */
function freePlaces(): number {
  const places = Array.from({ length: IN_FLIGHT_MAX.read }, () => enter('read'))
  for (const release of places) release?.()
  return places.filter(Boolean).length
}

describe('readPage', () => {
  it('reads a page in a process of its own, into the draft the browser’s reading makes', async () => {
    const { finalUrl, result } = JSON.parse(readFileSync('tests/fixtures/articles/blog.readability.json', 'utf8')) as {
      finalUrl: string
      result: ReadabilityResult
    }
    const html = readFileSync('tests/fixtures/articles/blog.html', 'utf8')
    expect(await readPage(html, finalUrl)).toEqual(draftArticle(result, finalUrl))
    const titled = await readPage(html, finalUrl, { title: 'Mine' })
    expect(titled !== 'busy' && titled.ok && titled.draft.book.title).toBe('Mine')
    expect(await readPage('<p>Short.</p>', ADDRESS)).toEqual({ ok: false, problem: 'no_article' })
    expect(freePlaces()).toBe(IN_FLIGHT_MAX.read)
    expect(console.error).not.toHaveBeenCalled()
  })

  it('starts the process with an empty environment, so it holds no secret', async () => {
    await readPage('<p>Short.</p>', ADDRESS)
    expect(vi.mocked(fork).mock.lastCall?.[2]).toMatchObject({ env: {} })
  })

  it('has the process end itself, should the server that would kill it be gone', async () => {
    const child = fork(createRequire(import.meta.url).resolve('#read-child'), [], {
      serialization: 'advanced',
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    })
    const ended = new Promise((resolve) => child.once('exit', (_code, signal) => resolve(signal)))
    const tooLate = setTimeout(() => child.kill('SIGTERM'), 5_000)
    child.send({ html: SLOW, finalUrl: ADDRESS, limitMs: 500 })
    expect(await ended).toBe('SIGKILL')
    clearTimeout(tooLate)
  })

  it('gives up on a page that takes too long or breaks the parser, without holding this process up', async () => {
    for (const [html, timeoutMs] of [
      [SLOW, 1_000],
      [DEEP, 1_000],
    ] as const) {
      const reading = readPage(html, ADDRESS, { timeoutMs })
      const { ticks, ms } = await ticksDuring(reading)
      expect(await reading).toEqual({ ok: false, problem: 'no_article' })
      expect(ms).toBeLessThan(3_000)
      expect(ticks).toBeGreaterThanOrEqual(Math.floor(ms / 50 / 2))
      expect(freePlaces()).toBe(IN_FLIGHT_MAX.read)
    }
    const logged = vi.mocked(console.error).mock.calls.map((call) => call.map(String).join(' '))
    expect(logged).toHaveLength(2)
    expect(logged[0]).toContain('gave up after 1000 ms')
    expect(logged.join('')).not.toContain('A sentence of a letter')
  })

  it('gives up on a page that takes more memory than the child has, which ends the child alone', async () => {
    const html = `<html><body>${'<p>a'.repeat(1_000_000)}</body></html>`
    /** A slow machine may reach the time limit before the child reaches the end of its memory. */
    expect(await readPage(html, ADDRESS, { timeoutMs: 5_000 })).toEqual({ ok: false, problem: 'no_article' })
    const logged = vi.mocked(console.error).mock.calls.flat().map(String).join(' ')
    expect(logged).toMatch(/ended with|gave up after/)
    expect(await readPage(PROSE, ADDRESS)).toMatchObject({ ok: true })
  }, 20_000)

  it('answers busy with every place taken, and gives a place back after a kill', async () => {
    const slow = Array.from({ length: IN_FLIGHT_MAX.read }, () => readPage(SLOW, ADDRESS, { timeoutMs: 1_000 }))
    expect(await readPage(PROSE, ADDRESS)).toBe('busy')
    expect(await Promise.all(slow)).toEqual(slow.map(() => ({ ok: false, problem: 'no_article' })))
    expect(await readPage(PROSE, ADDRESS)).toMatchObject({ ok: true })
  })
})
