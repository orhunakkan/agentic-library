import { useState } from 'react'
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
  pageCount: 1,
  createdAt: '2026-11-20T10:00:00.000Z',
  updatedAt,
  book: null,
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
      new Response(
        JSON.stringify({
          title: null,
          pages: [{ id: '6f1c0000-0000-4000-8000-0000000000bb', page: PAGE }],
          revision: 2,
          updatedAt: '2026-11-29T10:00:00.000Z',
        }),
        {
          status: 200,
          headers: { 'content-type': 'application/json' },
        },
      ),
  )
})

const notes = page.getByRole('list', { name: 'Your notes' })
const fetchedIds = () => fetchSpy.mock.calls.map(([path]) => String(path).split('/')[3])

const open = (rows: NoteListRow[]) =>
  mountAt('/account/notes', <NotesPage notes={rows} pageColor="light" />, { viewer: { username: 'ada' } })

/** Lets a test hand the page a new list, as the route's loader does when it loads again. */
interface ListControls {
  load?: (rows: NoteListRow[]) => void
}

function Reloading({ first, controls }: { first: NoteListRow[]; controls: ListControls }) {
  const [rows, setRows] = useState(first)
  controls.load = setRows
  return <NotesPage notes={rows} pageColor="light" />
}

describe('NotesPage', () => {
  it('names the book an attached note is on under its name, and nothing for a note on none', async () => {
    await open([
      { ...row(1, 'Darcy'), book: { slug: 'pride-and-prejudice', title: 'Pride and Prejudice' } },
      row(2, 'Loose'),
    ])
    const cards = page.getByTestId('note-card')
    await expect.element(cards.nth(0).getByTestId('note-card-book')).toHaveTextContent('On Pride and Prejudice')
    expect(cards.nth(1).getByTestId('note-card-book').query()).toBeNull()
  })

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

  it('shows how many pages a note holds beside when it was edited, when it holds more than one', async () => {
    const edited = new Date(Date.now() - 3 * 3600_000).toISOString()
    await open([{ ...row(1, 'Sketches', edited), pageCount: 3 }, row(2, 'Single', edited)])
    const [several, single] = notes.getByTestId('note-card').elements()
    expect(several?.textContent).toContain('Edited 3 hours ago · 3 pages')
    expect(single?.textContent).toContain('Edited 3 hours ago')
    expect(single?.textContent).not.toContain('page')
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

  it('deletes a note from its card after asking, and leaves it when the reader cancels', async () => {
    await open([row(1, 'Keep'), row(2, 'Remove')])
    const card = notes.getByRole('listitem').filter({ hasText: 'Remove' })
    await card.getByRole('button', { name: 'Delete Remove' }).click()
    const dialog = page.getByRole('dialog', { name: 'Delete this note?' })
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect.element(card).toBeVisible()
    fetchSpy.mockResolvedValueOnce(new Response(null, { status: 204 }))
    await card.getByRole('button', { name: 'Delete Remove' }).click()
    await page.getByRole('dialog', { name: 'Delete this note?' }).getByRole('button', { name: 'Delete' }).click()
    await expect.element(card).not.toBeInTheDocument()
    await expect.element(notes.getByRole('listitem')).toHaveLength(1)
    expect(fetchSpy.mock.calls.at(-1)?.[0]).toBe(`/account/notes/${idOf(2)}/delete`)
  })

  it("keeps a note whose delete didn't go through, and says so", async () => {
    await open([row(1, 'Stubborn')])
    fetchSpy.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'failed' }), { status: 500 }))
    await notes.getByRole('button', { name: 'Delete Stubborn' }).click()
    await page.getByRole('dialog', { name: 'Delete this note?' }).getByRole('button', { name: 'Delete' }).click()
    await expect.element(page.getByRole('dialog').getByRole('alert')).toBeVisible()
    await expect.element(notes.getByRole('listitem')).toHaveLength(1)
  })

  it('shows the list the loader loads again, such as a title renamed in the editor', async () => {
    const controls: ListControls = {}
    await mountAt('/account/notes', <Reloading first={[row(1, 'Old name'), row(2, 'Other')]} controls={controls} />, {
      viewer: { username: 'ada' },
    })
    await expect.element(notes.getByRole('link', { name: /^Old name/ })).toBeVisible()
    controls.load?.([row(1, 'New name'), row(2, 'Other')])
    await expect.element(notes.getByRole('link', { name: /^New name/ })).toBeVisible()
  })
})
