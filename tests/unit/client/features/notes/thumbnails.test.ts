import { beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { forgetThumbnails, thumbnailPage } from '~/client/features/notes/thumbnails'
import type { NotePage } from '~/shared/notes/format'

const ID = '6f1c0000-0000-4000-8000-0000000000aa'
const PAGE: NotePage = { version: 1, strokes: [{ tool: 'pen', color: 'ink', width: 'fine', points: [1, 2, 3] }] }

const PAGE_ID = '6f1c0000-0000-4000-8000-0000000000ab'

const answer = (revision: number, pages: unknown[] = [{ id: PAGE_ID, page: PAGE }]) =>
  new Response(JSON.stringify({ title: null, pages, revision, updatedAt: '2026-11-30T10:00:00Z' }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })

let fetchSpy: MockInstance<typeof fetch>

beforeEach(() => {
  forgetThumbnails()
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => answer(2))
})

describe('thumbnailPage', () => {
  it("fetches a note's first page once per revision, sharing a request already under way", async () => {
    const [first, second] = await Promise.all([thumbnailPage(ID, 2), thumbnailPage(ID, 2)])
    expect(first).toEqual(PAGE)
    expect(fetchSpy.mock.calls[0]?.[0]).toBe(`/account/notes/${ID}/page?first`)
    expect(second).toBe(first)
    expect(await thumbnailPage(ID, 2)).toBe(first)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    await thumbnailPage(ID, 3)
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })

  it('draws a note with no page yet as a blank page', async () => {
    fetchSpy.mockResolvedValueOnce(answer(2, []))
    expect(await thumbnailPage(ID, 2)).toEqual({ version: 1, strokes: [] })
  })

  it('answers null for a page it could not read, and tries again next time', async () => {
    fetchSpy.mockResolvedValueOnce(new Response('{}', { status: 404 }))
    expect(await thumbnailPage(ID, 2)).toBeNull()
    expect(await thumbnailPage(ID, 2)).toEqual(PAGE)
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })
})
