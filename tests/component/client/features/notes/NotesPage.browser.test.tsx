import { beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { page } from 'vitest/browser'
import { NotesPage } from '~/client/features/notes/NotesPage'
import { forgetThumbnails } from '~/client/features/notes/thumbnails'
import type { NoteListRow } from '~/shared/notes/contract'
import type { NotePage } from '~/shared/notes/format'
import { inkShade } from '~/shared/notes/palette'
import { mountAt } from '../../../../support/client/router'

const idOf = (n: number) => `6f1c0000-0000-4000-8000-${String(n).padStart(12, '0')}`
const row = (n: number, title: string | null, updatedAt = '2026-11-29T10:00:00.000Z'): NoteListRow => ({
  id: idOf(n),
  title,
  revision: 2,
  createdAt: '2026-11-20T10:00:00.000Z',
  updatedAt,
})

/** A page with one bold red stroke across the middle, so a thumbnail that drew it has red in it. */
const PAGE: NotePage = {
  version: 1,
  strokes: [{ tool: 'pen', color: 'red', width: 'bold', points: [100, 1485, 100, 2000, 1485, 100] }],
}

let fetchSpy: MockInstance<typeof fetch>

beforeEach(() => {
  forgetThumbnails()
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(
    async () =>
      new Response(JSON.stringify({ title: null, page: PAGE, revision: 2, updatedAt: '2026-11-29T10:00:00.000Z' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
  )
})

const notes = page.getByRole('list', { name: 'Your notes' })
const fetchedIds = () => fetchSpy.mock.calls.map(([path]) => String(path).split('/')[3])

const open = (rows: NoteListRow[]) =>
  mountAt('/account/notes', <NotesPage notes={rows} pageColor="light" />, { viewer: { username: 'ada' } })

describe('NotesPage', () => {
  it('lists the notes in the order given, each by its title or the day it was made, with when it was edited', async () => {
    await open([row(1, 'Sketches', new Date(Date.now() - 3 * 3600_000).toISOString()), row(2, null)])
    await expect.element(page.getByRole('heading', { level: 1, name: 'Notes' })).toBeVisible()
    const links = notes.getByRole('link')
    await expect.element(links.nth(0)).toHaveAccessibleName(/^Sketches/)
    await expect.element(links.nth(0)).toHaveAttribute('href', `/account/notes/${idOf(1)}`)
    await expect
      .element(links.nth(1))
      .toHaveAccessibleName(
        new RegExp(
          `^${new Date('2026-11-20T10:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}`,
        ),
      )
    await expect.element(notes.getByText('Edited 3 hours ago')).toBeVisible()
  })

  it('offers a new note', async () => {
    await open([])
    await expect.element(page.getByRole('link', { name: 'New note' })).toHaveAttribute('href', '/account/notes/new')
  })

  it('says there are no notes yet when there are none', async () => {
    await open([])
    await expect.element(page.getByText(/No notes yet/)).toBeVisible()
    expect(notes.query()).toBeNull()
  })

  it('fetches a thumbnail only once its card is in view, and draws the page in it', async () => {
    const rows = Array.from({ length: 40 }, (_, i) => row(i + 1, `Note ${i + 1}`))
    await open(rows)
    await expect.poll(() => fetchSpy.mock.calls.length).toBeGreaterThan(0)
    const seen = fetchedIds()
    expect(seen).toContain(idOf(1))
    expect(seen).not.toContain(idOf(40))
    const last = notes.getByRole('listitem').last()
    last.element().scrollIntoView()
    await expect.poll(() => fetchedIds()).toContain(idOf(40))
    const canvas = last.element().querySelector('canvas') as HTMLCanvasElement
    await expect
      .poll(() => {
        const context = canvas.getContext('2d') as CanvasRenderingContext2D
        const [red = 0, green = 0, blue = 0] = context.getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data
        return `#${[red, green, blue].map((channel) => channel.toString(16).padStart(2, '0')).join('')}`
      })
      .toBe(inkShade({ tool: 'pen', color: 'red' }, 'light'))
  })

  it("doesn't fetch a thumbnail again for the same revision", async () => {
    await open([row(1, 'Once')])
    await expect.poll(() => fetchSpy.mock.calls.length).toBe(1)
    await open([row(1, 'Once')])
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })
})
