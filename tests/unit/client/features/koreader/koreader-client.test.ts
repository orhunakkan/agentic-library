import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { linkFile, sendLink, unlinkFile } from '~/client/features/koreader/koreader-client'
import { nameMd5, partialMd5 } from '~/shared/koreader/digest'

const pdf = vi.hoisted(() => ({ pdfPageCount: vi.fn(async (_bytes: Uint8Array) => 12) }))
vi.mock('~/client/features/import/pdf-open', () => pdf)

const BOOK = '6f1c0000-0000-4000-8000-000000000001'
const body = { partialMd5: 'a'.repeat(32), nameMd5: 'b'.repeat(32), format: 'pdf' as const, pdfPages: 3 }

function answer(status: number, reply: unknown) {
  const fetch = vi.fn(async () => new Response(JSON.stringify(reply), { status }))
  vi.stubGlobal('fetch', fetch)
  return fetch
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('sendLink', () => {
  it('posts the link and answers when it was linked', async () => {
    const fetch = answer(200, { linked: true, at: '2026-12-08T10:00:00.000Z' })
    expect(await sendLink(BOOK, body)).toEqual({ ok: true, at: '2026-12-08T10:00:00.000Z' })
    expect(fetch).toHaveBeenCalledWith(`/account/books/${BOOK}/koreader`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  })

  it('answers not linked for a refusal, an answer it can’t read, or no answer', async () => {
    answer(404, { error: 'not_found' })
    expect(await sendLink(BOOK, body)).toEqual({ ok: false, problem: 'failed' })
    answer(200, { linked: true })
    expect(await sendLink(BOOK, body)).toEqual({ ok: false, problem: 'failed' })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new TypeError('offline'))),
    )
    expect(await sendLink(BOOK, body)).toEqual({ ok: false, problem: 'failed' })
  })
})

const fixture = (name: string) =>
  new Uint8Array(readFileSync(new URL(`../../../../fixtures/imports/${name}`, import.meta.url)))

describe('linkFile', () => {
  it('fingerprints a chosen EPUB and sends its spine map with the chapters it reads', async () => {
    const fetch = answer(200, { linked: true, at: '2026-12-08T10:00:00.000Z' })
    const bytes = fixture('field-notes.epub')
    const file = new File([bytes], 'Field Notes.epub')
    expect(await linkFile(BOOK, file)).toEqual({ ok: true, at: '2026-12-08T10:00:00.000Z' })
    const [, init] = fetch.mock.calls[0] as unknown as [string, RequestInit]
    expect(JSON.parse(String(init.body))).toEqual({
      partialMd5: partialMd5(bytes),
      nameMd5: nameMd5('Field Notes.epub'),
      format: 'epub',
      fragments: [0, 0, 1, 2, 3],
      chapters: ['Getting Started', 'Second Thoughts', 'A Short Interlude', 'Final Words'],
    })
  })

  it('sends a chosen PDF’s page count', async () => {
    const fetch = answer(200, { linked: true, at: '2026-12-08T10:00:00.000Z' })
    const bytes = new Uint8Array([37, 80, 68, 70, 45, 49])
    expect(await linkFile(BOOK, new File([bytes], 'paper.pdf'))).toMatchObject({ ok: true })
    const [, init] = fetch.mock.calls[0] as unknown as [string, RequestInit]
    expect(JSON.parse(String(init.body))).toEqual({
      partialMd5: partialMd5(bytes),
      nameMd5: nameMd5('paper.pdf'),
      format: 'pdf',
      pdfPages: 12,
    })
  })

  it('refuses a file that isn’t an EPUB or a PDF, and says one it can’t read, sending nothing', async () => {
    const fetch = answer(200, { linked: true, at: '2026-12-08T10:00:00.000Z' })
    expect(await linkFile(BOOK, new File(['# Notes'], 'notes.md'))).toEqual({ ok: false, problem: 'format' })
    expect(await linkFile(BOOK, new File(['not a zip'], 'broken.epub'))).toEqual({ ok: false, problem: 'unreadable' })
    pdf.pdfPageCount.mockRejectedValueOnce(new Error('locked'))
    expect(await linkFile(BOOK, new File(['%PDF'], 'locked.pdf'))).toEqual({ ok: false, problem: 'unreadable' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('says a file the browser can no longer read can’t be read, rather than failing', async () => {
    const fetch = answer(200, { linked: true, at: '2026-12-08T10:00:00.000Z' })
    const gone = new File(['x'], 'moved.epub')
    gone.arrayBuffer = () => Promise.reject(new DOMException('The file was moved', 'NotReadableError'))
    expect(await linkFile(BOOK, gone)).toEqual({ ok: false, problem: 'unreadable' })
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('unlinkFile', () => {
  it('posts the unlink and answers whether it was done', async () => {
    const fetch = answer(200, { linked: false })
    expect(await unlinkFile(BOOK)).toBe(true)
    expect(fetch).toHaveBeenCalledWith(`/account/books/${BOOK}/koreader`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"unlink":true}',
    })
    answer(404, { error: 'not_found' })
    expect(await unlinkFile(BOOK)).toBe(false)
  })
})
