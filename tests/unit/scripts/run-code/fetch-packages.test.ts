import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseLock } from '~/shared/run-code/python-packages'
import { fetchPackages, packagesUrl } from '../../../../scripts/run-code/fetch-packages.ts'

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

/** A lock with two packages, `a` depending on `b`, and a third nothing asks for. */
function fakeLock(contents: Record<string, string>) {
  const entry = (name: string, depends: string[] = []) => ({
    name,
    version: '1.0',
    file_name: `${name}-1.0-py3-none-any.whl`,
    sha256: sha256(contents[name] ?? ''),
    depends,
    imports: [name],
  })
  return parseLock({ info: {}, packages: { a: entry('a', ['b']), b: entry('b'), unused: entry('unused') } })
}

const CONTENTS = { a: 'wheel a', b: 'wheel b', unused: 'never fetched' }

describe('fetchPackages', () => {
  let dir = ''
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'fetch-packages-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const answer = (text: string) => new Response(text)
  const quiet = { log: () => {}, retryMs: 0 }

  it('fetches each wheel of the closure from Pyodide’s CDN into the cache, and keeps one already there', async () => {
    writeFileSync(join(dir, 'b-1.0-py3-none-any.whl'), CONTENTS.b)
    const fetch = vi.fn(async (url: string) => answer(url.endsWith('a-1.0-py3-none-any.whl') ? CONTENTS.a : ''))

    const outcomes = await fetchPackages(fakeLock(CONTENTS), ['a'], dir, { ...quiet, fetch })

    expect(outcomes).toEqual([
      { file: 'a-1.0-py3-none-any.whl', outcome: 'fetched' },
      { file: 'b-1.0-py3-none-any.whl', outcome: 'kept' },
    ])
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledWith(`${packagesUrl('314.0.8')}a-1.0-py3-none-any.whl`, {
      redirect: 'follow',
      signal: expect.any(AbortSignal),
    })
    expect(readFileSync(join(dir, 'a-1.0-py3-none-any.whl'), 'utf8')).toBe(CONTENTS.a)
    expect(readdirSync(dir).sort()).toEqual(['a-1.0-py3-none-any.whl', 'b-1.0-py3-none-any.whl'])
  })

  it('fetches a wheel again when the cached one has the wrong hash', async () => {
    writeFileSync(join(dir, 'b-1.0-py3-none-any.whl'), 'stale')
    const fetch = vi.fn(async () => answer(CONTENTS.b))

    await fetchPackages(fakeLock(CONTENTS), ['b'], dir, { ...quiet, fetch })

    expect(readFileSync(join(dir, 'b-1.0-py3-none-any.whl'), 'utf8')).toBe(CONTENTS.b)
  })

  it('tries a failed download 3 times in all, then gives up naming the file', async () => {
    const lines: string[] = []
    const fetch = vi
      .fn<(url: string) => Promise<Response>>()
      .mockRejectedValueOnce(new Error('reset'))
      .mockResolvedValueOnce(new Response('busy', { status: 503 }))
      .mockResolvedValueOnce(answer(CONTENTS.b))

    await fetchPackages(fakeLock(CONTENTS), ['b'], dir, { log: (line) => lines.push(line), retryMs: 0, fetch })

    expect(fetch).toHaveBeenCalledTimes(3)
    expect(lines).toEqual([
      'retry   b-1.0-py3-none-any.whl (reset)',
      'retry   b-1.0-py3-none-any.whl (b-1.0-py3-none-any.whl: cdn.jsdelivr.net answered 503)',
    ])

    const failing = vi.fn(async () => new Response('gone', { status: 404 }))
    await expect(
      fetchPackages(fakeLock(CONTENTS), ['a'], mkdtempSync(join(dir, 'again-')), { ...quiet, fetch: failing }),
    ).rejects.toThrow('a-1.0-py3-none-any.whl: cdn.jsdelivr.net answered 404')
    expect(failing).toHaveBeenCalledTimes(3)
  })

  it('fails at once on a hash mismatch, leaving no file behind', async () => {
    const fetch = vi.fn(async () => answer('tampered'))

    await expect(fetchPackages(fakeLock(CONTENTS), ['b'], dir, { ...quiet, fetch })).rejects.toThrow(
      `b-1.0-py3-none-any.whl: the SHA-256 is ${sha256('tampered')}, not the lock’s ${sha256(CONTENTS.b)}`,
    )
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(existsSync(join(dir, 'b-1.0-py3-none-any.whl'))).toBe(false)
    expect(readdirSync(dir)).toEqual([])
  })

  it('gives up on a download that stalls, after its time limit', async () => {
    const stalled = vi.fn(
      (_url: string, init: { signal: AbortSignal }) =>
        new Promise<Response>((_resolve, reject) =>
          init.signal.addEventListener('abort', () => reject(init.signal.reason)),
        ),
    )
    await expect(
      fetchPackages(fakeLock(CONTENTS), ['b'], dir, { ...quiet, fetch: stalled, timeoutMs: 20 }),
    ).rejects.toThrow(/timed out|aborted/i)
    expect(stalled).toHaveBeenCalledTimes(3)
  })

  it('gives each download a part file of its own, so two at once never write into one file', async () => {
    const both = Promise.withResolvers<void>()
    let started = 0
    const partsSeen: string[][] = []
    const slowly = async () =>
      new Response(
        new ReadableStream({
          async start(controller) {
            controller.enqueue(new TextEncoder().encode('wheel'))
            if (++started === 2) both.resolve()
            await both.promise
            await new Promise((resolve) => setTimeout(resolve, 10))
            partsSeen.push(readdirSync(dir).filter((file) => file.endsWith('.part')))
            controller.enqueue(new TextEncoder().encode(' b'))
            controller.close()
          },
        }),
      )
    const lock = fakeLock(CONTENTS)
    await Promise.all([
      fetchPackages(lock, ['b'], dir, { ...quiet, fetch: slowly }),
      fetchPackages(lock, ['b'], dir, { ...quiet, fetch: slowly }),
    ])
    expect(partsSeen[0]).toHaveLength(2)
    expect(readFileSync(join(dir, 'b-1.0-py3-none-any.whl'), 'utf8')).toBe(CONTENTS.b)
    expect(readdirSync(dir)).toEqual(['b-1.0-py3-none-any.whl'])
  })
})
