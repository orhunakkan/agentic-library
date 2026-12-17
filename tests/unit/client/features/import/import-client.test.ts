import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  discardUpload,
  fillDetails,
  findDuplicate,
  finishBook,
  startBook,
  uploadChapter,
  uploadPicture,
} from '~/client/features/import/import-client'

const ID = '0f8e2a9c-1b3d-4c5e-8f70-123456789abc'
const calls: { url: string; init: RequestInit }[] = []

function answer(status: number, body: unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init })
      return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })
    }),
  )
}

afterEach(() => {
  calls.length = 0
})

const BOOK = {
  title: 'Figures',
  author: 'Ada',
  language: 'en',
  chapterCount: 2,
  description: null,
  isbn: null,
  publisher: null,
  publishedYear: null,
  series: 'The Expanse',
  seriesNumber: 1.5,
  images: { count: 3, bytes: 1000 },
  pageProgression: null,
  textDirection: null,
}

describe('startBook', () => {
  it('posts the book with its pictures and gives its id and the room left', async () => {
    answer(201, { id: ID, imageBytesLeft: 5000 })
    expect(await startBook(BOOK)).toEqual({ ok: true, value: { id: ID, imageBytesLeft: 5000 } })
    expect(calls[0]?.url).toBe('/account/books/new')
    expect(JSON.parse(calls[0]?.init.body as string)).toEqual(BOOK)
    expect(new Headers(calls[0]?.init.headers).get('content-type')).toBe('application/json')
  })

  it('keeps the limit a quota refusal names, for its message', async () => {
    answer(409, { error: 'quota', scope: 'books', max: 2 })
    expect(await startBook(BOOK)).toEqual({ ok: false, problem: 'quota', max: 2 })
    answer(409, { error: 'quota', scope: 'user', max: 1024 })
    expect(await startBook(BOOK)).toEqual({ ok: false, problem: 'quota-user', max: 1024 })
    answer(409, { error: 'quota', scope: 'books', max: '25' })
    expect(await startBook(BOOK)).toEqual({ ok: false, problem: 'quota' })
  })

  it('keeps the time an hourly refusal names, for its message', async () => {
    answer(429, { error: 'rate', retryAt: '2026-12-04T14:32:00.000Z' })
    expect(await startBook(BOOK)).toEqual({ ok: false, problem: 'rate', retryAt: '2026-12-04T14:32:00.000Z' })
    answer(429, { error: 'rate', retryAt: 1234 })
    expect(await startBook(BOOK)).toEqual({ ok: false, problem: 'rate' })
  })

  it.each([
    [409, { error: 'quota' }, 'quota'],
    [429, { error: 'rate' }, 'rate'],
    [401, { error: 'signed-out' }, 'signed-out'],
    [400, { error: 'too-long' }, 'too-long'],
    [400, { error: 'teapot' }, 'failed'],
    [502, 'not json', 'failed'],
  ])('answers %i %j as %s', async (status, body, problem) => {
    answer(status, body)
    expect(await startBook(BOOK)).toEqual({ ok: false, problem })
  })

  it('needs an id in the answer', async () => {
    answer(201, {})
    expect(await startBook(BOOK)).toEqual({ ok: false, problem: 'failed' })
  })
})

describe('chapters and finishing', () => {
  it('posts a chapter at its position and finishes the book', async () => {
    answer(200, { ok: true })
    expect(await uploadChapter(ID, 3, '{"title":"T","blocks":[]}')).toEqual({ ok: true, value: true })
    expect(calls[0]?.url).toBe(`/account/books/${ID}/chapters/3`)
    expect(calls[0]?.init.body).toBe('{"title":"T","blocks":[]}')
    expect(await finishBook(ID)).toEqual({ ok: true, value: true })
    expect(calls[1]?.url).toBe(`/account/books/${ID}/finish`)
  })

  it.each([
    [413, { error: 'request-too-large' }, 'request-too-large'],
    [413, { error: 'book-too-large' }, 'book-too-large'],
    [413, { error: 'article-too-large' }, 'article-too-large'],
    [400, { error: 'empty' }, 'empty'],
    [409, { error: 'incomplete' }, 'incomplete'],
    [404, { error: 'not-found' }, 'not-found'],
    [200, {}, 'failed'],
  ])('answers %i %j as %s', async (status, body, problem) => {
    answer(status, body)
    expect(await uploadChapter(ID, 0, '{}')).toEqual({ ok: false, problem })
  })

  it('keeps the article text cap a refused chapter names', async () => {
    answer(413, { error: 'article-too-large', max: 1048576 })
    expect(await uploadChapter(ID, 0, '{}')).toEqual({ ok: false, problem: 'article-too-large', max: 1048576 })
  })
})

describe('uploadPicture', () => {
  it('posts the drawn picture with its type and gives its stored size', async () => {
    answer(200, { ok: true, width: 900, height: 600 })
    const blob = new Blob([new Uint8Array([1])], { type: 'image/png' })
    expect(await uploadPicture(ID, 12, blob)).toEqual({ ok: true, value: { width: 900, height: 600 } })
    expect(calls[0]?.url).toBe(`/account/books/${ID}/images/12`)
    expect(new Headers(calls[0]?.init.headers).get('content-type')).toBe('image/png')
  })

  it('keeps the account’s picture limit a refusal names', async () => {
    answer(409, { error: 'quota', scope: 'user', max: 4096 })
    expect(await uploadPicture(ID, 1, new Blob([], { type: 'image/jpeg' }))).toEqual({
      ok: false,
      problem: 'quota-user',
      max: 4096,
    })
  })

  it.each([
    [409, { error: 'quota', scope: 'book', max: 1 }, 'quota-book'],
    [409, { error: 'quota', scope: 'user' }, 'quota-user'],
    [413, { error: 'request-too-large' }, 'too-large'],
    [415, { error: 'invalid' }, 'type'],
    [400, { error: 'invalid' }, 'invalid'],
    [404, { error: 'not-found' }, 'not-found'],
    [500, { error: 'failed' }, 'failed'],
    [200, { ok: true }, 'failed'],
  ])('answers %i %j as %s', async (status, body, problem) => {
    answer(status, body)
    expect(await uploadPicture(ID, 1, new Blob([], { type: 'image/jpeg' }))).toEqual({ ok: false, problem })
  })
})

describe('findDuplicate', () => {
  const QUERY = { partialMd5: 'a'.repeat(32), isbn: null, title: 'Emma', author: 'Jane Austen' }
  const DUPLICATE = { id: ID, title: 'Emma', author: 'Jane Austen', by: 'file' }

  it('asks whether the reader has the book, and answers the one they have', async () => {
    answer(200, { duplicate: DUPLICATE })
    expect(await findDuplicate(QUERY)).toEqual(DUPLICATE)
    expect(calls[0]?.url).toBe('/account/books/duplicates')
    expect(JSON.parse(calls[0]?.init.body as string)).toEqual(QUERY)
    answer(200, { duplicate: null })
    expect(await findDuplicate(QUERY)).toBeNull()
  })

  it('sends a title and author the server takes, however long the file’s are', async () => {
    answer(200, { duplicate: null })
    await findDuplicate({ ...QUERY, title: '道'.repeat(5000), author: '經'.repeat(5000) })
    const body = calls[0]?.init.body as string
    expect(new TextEncoder().encode(body).length).toBeLessThan(2048)
    expect(JSON.parse(body)).toMatchObject({ title: '道'.repeat(300), author: '經'.repeat(200) })
  })

  it('answers null on a refusal, an answer it can’t read or a network error, so an import goes on', async () => {
    answer(401, { error: 'signed_out' })
    expect(await findDuplicate(QUERY)).toBeNull()
    answer(502, 'not json')
    expect(await findDuplicate(QUERY)).toBeNull()
    for (const duplicate of ['Emma', { ...DUPLICATE, id: 1 }, { ...DUPLICATE, by: 'name' }, { id: ID, by: 'file' }]) {
      answer(200, { duplicate })
      expect(await findDuplicate(QUERY)).toBeNull()
    }
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    expect(await findDuplicate(QUERY)).toBeNull()
  })
})

describe('network failures and discarding', () => {
  it('answers a network error as failed', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    expect(await startBook(BOOK)).toEqual({ ok: false, problem: 'failed' })
    expect(await uploadPicture(ID, 1, new Blob([]))).toEqual({ ok: false, problem: 'failed' })
    expect(await finishBook(ID)).toEqual({ ok: false, problem: 'failed' })
  })

  it('discards a half-saved book with the delete form', async () => {
    answer(303, '')
    discardUpload(ID)
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]?.url).toBe('/account/books')
    expect(String(calls[0]?.init.body)).toBe(`intent=delete&id=${ID}`)
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    expect(() => discardUpload(ID)).not.toThrow()
  })
})

describe('fillDetails', () => {
  const NOTHING = { filled: [], offered: false }

  it('asks the server to look the book up, and gives the fields it filled in order', async () => {
    answer(200, { changed: { series: true, year: true, description: false, cover: true }, source: 'open-library' })
    expect(await fillDetails(ID)).toEqual({ filled: ['cover', 'year', 'series'], offered: false })
    expect(calls[0]?.url).toBe(`/account/books/${ID}/fill-details`)
    expect(calls[0]?.init.method).toBe('POST')
  })

  it('says when a match waits for the reader to confirm', async () => {
    answer(200, { changed: {}, offered: true })
    expect(await fillDetails(ID)).toEqual({ filled: [], offered: true })
    answer(200, { changed: {}, offered: 'yes' })
    expect(await fillDetails(ID)).toEqual(NOTHING)
  })

  it('filled nothing when the lookup changed nothing, was refused, or never arrived', async () => {
    answer(200, { changed: { year: false, description: false, cover: false }, problem: 'busy' })
    expect(await fillDetails(ID)).toEqual(NOTHING)
    answer(200, { changed: 'all of it' })
    expect(await fillDetails(ID)).toEqual(NOTHING)
    answer(429, { error: 'rate' })
    expect(await fillDetails(ID)).toEqual(NOTHING)
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    expect(await fillDetails(ID)).toEqual(NOTHING)
  })

  it('stops waiting for a lookup that takes too long, as the book is already saved', async () => {
    vi.useFakeTimers()
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      const controller = new AbortController()
      setTimeout(() => controller.abort(), ms)
      return controller.signal
    })
    try {
      vi.stubGlobal(
        'fetch',
        vi.fn(
          (_url: string, init: RequestInit) =>
            new Promise((_resolve, reject) => {
              init.signal?.addEventListener('abort', () => reject(new DOMException('late', 'TimeoutError')))
            }),
        ),
      )
      const filling = fillDetails(ID)
      await vi.advanceTimersByTimeAsync(20_000)
      expect(await filling).toEqual(NOTHING)
    } finally {
      timeout.mockRestore()
      vi.useRealTimers()
    }
  })
})
