import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { page } from 'vitest/browser'
import { ToastProvider } from '~/client/components/Toast'
import { type PendingChange, pendingChanges } from '~/client/features/offline/pending-changes'
import { usePendingChanges } from '~/client/features/offline/use-pending-changes'
import { ACCOUNT_KEY } from '~/client/features/sync/local'
import type { HighlightView } from '~/shared/highlights/group'
import { mountHook } from '../../../../support/client/mount'

/** The lists a drain loads again for a downloaded book; none is downloaded here, so neither is called. */
vi.mock('~/server/account-functions', () => ({ getBookHighlights: vi.fn(), getBookBookmarks: vi.fn() }))

const ID = '0b6f3c1e-2a4d-4e8f-9a1b-3c5d7e9f1a2b'

const create: PendingChange = {
  kind: 'highlight-create',
  id: ID,
  book: 'essays',
  request: {
    book: 'essays',
    position: { chapter: 'history', page: 2 },
    start: 9,
    end: 17,
    text: 'one mind',
    color: 'yellow',
    note: null,
  },
  view: {
    id: ID,
    color: 'yellow',
    note: null,
    tags: [],
    text: 'one mind',
    status: 'ok',
    place: null,
    createdAt: '2026-12-03T10:00:00.000Z',
    updatedAt: '2026-12-03T10:00:00.000Z',
  },
  at: 1,
}

const remove: PendingChange = { kind: 'highlight-delete', id: 'h1', book: 'essays', at: 2 }

/** The network: each test says what the highlight endpoints answer. */
let fetchSpy: MockInstance<typeof fetch>

const paths = () => fetchSpy.mock.calls.map(([path]) => String(path))

const withToasts = (children: ReactNode) => <ToastProvider>{children}</ToastProvider>

const mountAs = (username: string | null) =>
  mountHook(({ username: name }: { username: string | null }) => usePendingChanges(name), { username }, withToasts)

afterEach(() => {
  pendingChanges.forget()
  localStorage.removeItem(ACCOUNT_KEY)
})

beforeEach(() => {
  pendingChanges.forget()
  localStorage.removeItem(ACCOUNT_KEY)
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ ok: true }))
})

describe('usePendingChanges', () => {
  it('sends the queue when a page loads with its account signed in', async () => {
    pendingChanges.add('ada', remove)
    mountAs('ada')
    await vi.waitFor(() => expect(pendingChanges.count()).toBe(0))
    expect(paths()).toEqual(['/account/highlights/h1'])
  })

  it('forgets the queue, and sends nothing, when another account is signed in', async () => {
    pendingChanges.add('ada', remove)
    mountAs('bea')
    await vi.waitFor(() => expect(pendingChanges.count()).toBe(0))
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('sends the queue when the connection comes back, for the last account signed in here', async () => {
    pendingChanges.add('ada', remove)
    localStorage.setItem(ACCOUNT_KEY, 'ada')
    mountAs(null)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(fetchSpy).not.toHaveBeenCalled()
    window.dispatchEvent(new Event('online'))
    await vi.waitFor(() => expect(pendingChanges.count()).toBe(0))
    expect(paths()).toEqual(['/account/highlights/h1'])
  })

  it('says, in one toast, what the server refused', async () => {
    pendingChanges.add('ada', create)
    fetchSpy.mockImplementation(async () => Response.json({ error: 'stale' }, { status: 409 }))
    mountAs('ada')
    await expect
      .element(
        page.getByText('1 highlight made offline couldn’t be saved: the page has changed since it was downloaded.'),
      )
      .toBeVisible()
    expect(pendingChanges.count()).toBe(0)
  })

  it('sends a highlight made offline with the id it was shown by', async () => {
    pendingChanges.add('ada', create)
    const saved: HighlightView = create.kind === 'highlight-create' ? create.view : (undefined as never)
    fetchSpy.mockImplementation(async () => Response.json({ highlight: saved }, { status: 201 }))
    mountAs('ada')
    await vi.waitFor(() => expect(pendingChanges.count()).toBe(0))
    const [, init] = fetchSpy.mock.calls[0] ?? []
    expect(JSON.parse(String(init?.body))).toMatchObject({ id: ID, text: 'one mind' })
  })
})
