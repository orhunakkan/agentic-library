import { beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { forgetThumbnails, thumbnailPage } from '~/client/features/notes/thumbnails'
import type { NotePage } from '~/shared/notes/format'

const ID = '6f1c0000-0000-4000-8000-0000000000aa'
const PAGE: NotePage = { version: 1, strokes: [{ tool: 'pen', color: 'ink', width: 'fine', points: [1, 2, 3] }] }

const answer = (revision: number) =>
  new Response(JSON.stringify({ title: null, page: PAGE, revision, updatedAt: '2026-11-30T10:00:00Z' }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })

let fetchSpy: MockInstance<typeof fetch>

beforeEach(() => {
  forgetThumbnails()
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => answer(2))
})

describe('thumbnailPage', () => {
  it("fetches a note's page once per revision, sharing a request already under way", async () => {
    const [first, second] = await Promise.all([thumbnailPage(ID, 2), thumbnailPage(ID, 2)])
    expect(first).toEqual(PAGE)
    expect(second).toBe(first)
    expect(await thumbnailPage(ID, 2)).toBe(first)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    await thumbnailPage(ID, 3)
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })

  it('answers null for a page it could not read, and tries again next time', async () => {
    fetchSpy.mockResolvedValueOnce(new Response('{}', { status: 404 }))
    expect(await thumbnailPage(ID, 2)).toBeNull()
    expect(await thumbnailPage(ID, 2)).toEqual(PAGE)
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })
})
