import { describe, expect, it, vi } from 'vitest'
import {
  type HighlightDeps,
  HighlightList,
  type HighlightLoadAnswer,
  type NewHighlight,
  PROBLEM_MESSAGES,
} from '~/client/features/highlights/highlight-list'
import type { HighlightProblem } from '~/client/features/highlights/highlights-client'
import * as client from '~/client/features/highlights/highlights-client'
import type { HighlightView } from '~/shared/highlights/group'
import { MAX_HIGHLIGHTS_PER_BOOK, MAX_HIGHLIGHTS_PER_USER } from '~/shared/highlights/limits'
import { testI18n } from '../../../../support/client/i18n'

/** Each refusal as the list said it in English before translation, which the messages must still say. */
const PROBLEM_TEXT: Record<HighlightProblem, string> = {
  'quota-book': `You’ve reached ${MAX_HIGHLIGHTS_PER_BOOK.toLocaleString('en-GB')} highlights in this book.`,
  'quota-user': `You’ve reached ${MAX_HIGHLIGHTS_PER_USER.toLocaleString('en-GB')} highlights.`,
  stale: 'This page changed since it loaded. Reload it to highlight.',
  signed_out: 'You’ve been signed out. Sign in to keep highlights.',
  not_found: 'That highlight was already deleted.',
  invalid: 'Couldn’t highlight that passage.',
  failed: 'Couldn’t save that. Try again.',
}

const english = testI18n('en')
const inEnglish = english._.bind(english)

const ID = (n: number) => `6f1c0000-0000-4000-8000-00000000000${n}`

function place(page: number, start: number) {
  return {
    chapterIndex: 5,
    chapterTitle: '6. Chapter 6',
    chapter: 'chapter-6',
    page,
    pageHref: `/read/pride-and-prejudice/chapter-6/${page}`,
    label: `Ch. 6 · p. ${page}`,
    position: 40 + page,
    start,
    end: start + 20,
  }
}

const saved = (n: number, page: number, over: Partial<HighlightView> = {}): HighlightView => ({
  id: ID(n),
  color: 'yellow',
  style: 'fill',
  note: null,
  tags: [],
  text: `Passage ${n}`,
  status: 'ok',
  place: { ...place(page, 10), href: place(page, 10).pageHref },
  createdAt: `2026-11-05T10:0${n}:00.000Z`,
  updatedAt: `2026-11-05T10:0${n}:00.000Z`,
  ...over,
})

const passageOn = (page: number): NewHighlight => ({
  position: { chapter: 'chapter-6', page },
  start: 10,
  end: 30,
  text: 'It is a truth universally acknowledged',
  place: place(page, 10),
})

type Created = Awaited<ReturnType<HighlightDeps['create']>>

function setup(answer: HighlightLoadAnswer = { state: 'ready', highlights: [] }, over: Partial<HighlightDeps> = {}) {
  const toasts: string[] = []
  const deps: HighlightDeps = {
    load: vi.fn(async () => answer),
    create: vi.fn(async (): Promise<Created> => ({ ok: true, value: saved(9, 2) })),
    update: vi.fn(async (id, change) => ({ ok: true as const, value: { ...saved(9, 2), id, ...change } })),
    remove: vi.fn(async () => ({ ok: true as const, value: true as const })),
    toast: (text) => toasts.push(text),
    ...over,
  }
  const list = new HighlightList('pride-and-prejudice', deps, 'loading', inEnglish)
  const changes = vi.fn()
  list.subscribe(changes)
  return { list, deps, toasts, changes, snap: () => list.getSnapshot() }
}

describe('HighlightList, loading', () => {
  it('loads the book’s highlights for a signed-in reader, and tells its subscribers', async () => {
    const { list, deps, snap, changes } = setup({ state: 'ready', highlights: [saved(1, 2)] })
    list.start({ signedIn: true, embedded: false })
    expect(snap().state).toBe('loading')
    await list.load()
    expect(deps.load).toHaveBeenCalledWith('pride-and-prejudice')
    expect(snap()).toMatchObject({ state: 'ready', items: [{ id: ID(1), key: ID(1), pending: false }] })
    expect(changes).toHaveBeenCalled()
  })

  it('is off when embedded and signed out without a reader, and loads nothing', () => {
    const { list, deps, snap } = setup()
    list.start({ signedIn: true, embedded: true })
    expect(snap().state).toBe('off')
    list.start({ signedIn: false, embedded: false })
    expect(snap().state).toBe('signed_out')
    expect(deps.load).not.toHaveBeenCalled()
  })

  it('says unavailable when the load fails; Retry loads again', async () => {
    const { list, deps, snap } = setup(undefined, { load: vi.fn(async () => Promise.reject(new Error('offline'))) })
    await list.load()
    expect(snap().state).toBe('unavailable')
    list.retry()
    expect(snap().state).toBe('loading')
    expect(deps.load).toHaveBeenCalledTimes(2)
  })

  it('keeps a highlight whose save finished while a reload was on its way', async () => {
    const reload = Promise.withResolvers<HighlightLoadAnswer>()
    const load = vi.fn(async (): Promise<HighlightLoadAnswer> => ({ state: 'ready', highlights: [saved(1, 4)] }))
    const { list, snap } = setup(undefined, { load })
    await list.load()
    load.mockReturnValueOnce(reload.promise)
    const reloading = list.load()
    list.create(passageOn(2))
    await vi.waitFor(() => expect(snap().items.every((h) => !h.pending)).toBe(true))
    reload.resolve({ state: 'ready', highlights: [saved(1, 4)] })
    await reloading
    expect(snap().items.map((h) => [h.key, h.id])).toEqual([
      [ID(1), ID(1)],
      ['new-1', ID(9)],
    ])
  })
})

describe('HighlightList, changes', () => {
  it('shows a new highlight at once in the current color, and returns its key', async () => {
    const answer = Promise.withResolvers<Created>()
    const { list, deps, snap } = setup(undefined, { create: vi.fn(() => answer.promise) })
    await list.load()
    const key = list.create(passageOn(2))
    expect(key).toBe('new-1')
    expect(snap().items).toMatchObject([{ key, pending: true, color: 'yellow', note: null }])
    expect(deps.create).toHaveBeenCalledWith(expect.objectContaining({ book: 'pride-and-prejudice', color: 'yellow' }))
    answer.resolve({ ok: true, value: saved(9, 2) })
    await vi.waitFor(() => expect(snap().items).toMatchObject([{ key, id: ID(9), pending: false }]))
  })

  it('keeps one entry when a reload already brought in the same highlight', async () => {
    const answer = Promise.withResolvers<Created>()
    const load = vi.fn(async (): Promise<HighlightLoadAnswer> => ({ state: 'ready', highlights: [] }))
    const { list, snap } = setup(undefined, { load, create: () => answer.promise })
    await list.load()
    list.create(passageOn(2))
    load.mockResolvedValueOnce({ state: 'ready', highlights: [saved(9, 2)] })
    await list.load()
    answer.resolve({ ok: true, value: saved(9, 2) })
    await vi.waitFor(() => expect(snap().items.map((h) => [h.key, h.id])).toEqual([['new-1', ID(9)]]))
  })

  it('recolors at once, remembers the color for the next highlight, and keeps it when the create answers later', async () => {
    const answer = Promise.withResolvers<Created>()
    const { list, deps, snap } = setup(undefined, { create: () => answer.promise })
    await list.load()
    const key = list.create(passageOn(2))
    list.recolor(key, 'blue')
    expect(snap().color).toBe('blue')
    expect(snap().items[0]?.color).toBe('blue')
    answer.resolve({ ok: true, value: saved(9, 2) })
    await vi.waitFor(() => expect(deps.update).toHaveBeenCalledWith(ID(9), { color: 'blue' }))
    await vi.waitFor(() => expect(snap().items).toMatchObject([{ key, id: ID(9), color: 'blue' }]))
  })

  it('restyles at once, sends only the style, and makes the next highlight in it and the colour last chosen', async () => {
    const answer = Promise.withResolvers<Created>()
    const create = vi.fn(() => answer.promise)
    const { list, deps, snap } = setup(undefined, { create })
    await list.load()
    const key = list.create(passageOn(2))
    expect(snap().items).toMatchObject([{ color: 'yellow', style: 'fill' }])
    list.recolor(key, 'blue')
    list.restyle(key, 'underline')
    expect(snap().style).toBe('underline')
    expect(snap().items).toMatchObject([{ color: 'blue', style: 'underline' }])
    answer.resolve({ ok: true, value: saved(9, 2) })
    await vi.waitFor(() => expect(deps.update).toHaveBeenCalledWith(ID(9), { style: 'underline' }))
    await vi.waitFor(() => expect(snap().items).toMatchObject([{ key, id: ID(9), style: 'underline' }]))
    const next = list.create(passageOn(3))
    expect(create).toHaveBeenLastCalledWith(expect.objectContaining({ color: 'blue', style: 'underline' }))
    expect(snap().items.find((h) => h.key === next)).toMatchObject({ color: 'blue', style: 'underline' })
  })

  it('leaves a fill out of the create, so a server from before styles still takes it', async () => {
    const { list, deps } = setup()
    await list.load()
    const key = list.create(passageOn(2))
    expect(vi.mocked(deps.create).mock.calls[0]?.[0]).not.toHaveProperty('style')
    list.restyle(key, 'underline')
    list.create(passageOn(3))
    expect(deps.create).toHaveBeenLastCalledWith(expect.objectContaining({ style: 'underline' }))
  })

  it('keeps a style chosen while the create was on its way, before the change is answered', async () => {
    const answer = Promise.withResolvers<Created>()
    const changed = Promise.withResolvers<Awaited<ReturnType<HighlightDeps['update']>>>()
    const { list, snap } = setup(undefined, { create: () => answer.promise, update: vi.fn(() => changed.promise) })
    await list.load()
    const key = list.create(passageOn(2))
    list.restyle(key, 'strikethrough')
    answer.resolve({ ok: true, value: saved(9, 2) })
    await vi.waitFor(() => expect(snap().items).toMatchObject([{ key, id: ID(9), pending: false }]))
    expect(snap().items[0]?.style).toBe('strikethrough')
    changed.resolve({ ok: true, value: saved(9, 2, { style: 'strikethrough' }) })
  })

  it('saves a trimmed note and says so; an empty note clears it', async () => {
    const { list, deps, toasts } = setup({ state: 'ready', highlights: [saved(1, 2)] })
    await list.load()
    expect(await list.saveNote(ID(1), '  Mr Darcy  ')).toBe(true)
    expect(deps.update).toHaveBeenCalledWith(ID(1), { note: 'Mr Darcy' })
    expect(toasts).toEqual(['Note saved'])
    await list.saveNote(ID(1), '   ')
    expect(deps.update).toHaveBeenLastCalledWith(ID(1), { note: null })
  })

  it('shows new tags at once, sends the whole list, and says so', async () => {
    const answer = Promise.withResolvers<Awaited<ReturnType<HighlightDeps['update']>>>()
    const { list, deps, snap, toasts } = setup(
      { state: 'ready', highlights: [saved(1, 2, { tags: ['old'] })] },
      { update: vi.fn(() => answer.promise) },
    )
    await list.load()
    const saving = list.saveTags(ID(1), ['stoicism', 'quotes'])
    expect(snap().items[0]?.tags).toEqual(['stoicism', 'quotes'])
    await vi.waitFor(() => expect(deps.update).toHaveBeenCalledWith(ID(1), { tags: ['stoicism', 'quotes'] }))
    answer.resolve({ ok: true, value: saved(1, 2, { tags: ['stoicism', 'quotes'] }) })
    expect(await saving).toBe(true)
    expect(toasts).toEqual(['Tags saved'])
  })

  it('puts the old tags back and says why when the server refuses them', async () => {
    const refused = vi.fn(async () => ({ ok: false as const, problem: 'failed' as HighlightProblem }))
    const { list, snap, toasts } = setup(
      { state: 'ready', highlights: [saved(1, 2, { tags: ['old'] })] },
      { update: refused },
    )
    await list.load()
    expect(await list.saveTags(ID(1), [])).toBe(false)
    expect(snap().items[0]?.tags).toEqual(['old'])
    expect(toasts).toEqual([PROBLEM_TEXT.failed])
  })

  it('keeps tags given while the create was on its way, before the change is answered', async () => {
    const answer = Promise.withResolvers<Created>()
    const changed = Promise.withResolvers<Awaited<ReturnType<HighlightDeps['update']>>>()
    const { list, deps, snap } = setup(undefined, {
      create: () => answer.promise,
      update: vi.fn(() => changed.promise),
    })
    await list.load()
    const key = list.create(passageOn(2))
    const saving = list.saveTags(key, ['later'])
    expect(snap().items[0]?.tags).toEqual(['later'])
    answer.resolve({ ok: true, value: saved(9, 2) })
    await vi.waitFor(() => expect(snap().items).toMatchObject([{ key, id: ID(9), pending: false }]))
    expect(snap().items[0]?.tags).toEqual(['later'])
    changed.resolve({ ok: true, value: saved(9, 2, { tags: ['later'] }) })
    expect(await saving).toBe(true)
    expect(deps.update).toHaveBeenCalledWith(ID(9), { tags: ['later'] })
  })

  it('deletes at once and says so; puts back one the server couldn’t delete', async () => {
    const refused = vi.fn(async () => ({ ok: false as const, problem: 'failed' as HighlightProblem }))
    const { list, snap, toasts } = setup({ state: 'ready', highlights: [saved(1, 2)] }, { remove: refused })
    await list.load()
    const removing = list.remove(ID(1))
    expect(snap().items).toEqual([])
    await removing
    expect(snap().items.map((h) => h.id)).toEqual([ID(1)])
    expect(toasts).toEqual(['Highlight deleted', PROBLEM_TEXT.failed])
  })

  it('undoes a refused create and says why; signed out turns the list off', async () => {
    const { list, snap, toasts } = setup(undefined, {
      create: vi.fn(async (): Promise<Created> => ({ ok: false, problem: 'signed_out' })),
    })
    await list.load()
    list.create(passageOn(2))
    await vi.waitFor(() => expect(snap()).toMatchObject({ state: 'signed_out', items: [] }))
    expect(toasts).toEqual([PROBLEM_TEXT.signed_out])
  })
})

describe('HighlightList, over the network', () => {
  it('creates, recolors and deletes through the highlights endpoints', async () => {
    const answers = [
      { status: 201, body: { highlight: saved(9, 2) } },
      { status: 200, body: { highlight: saved(9, 2, { color: 'blue' }) } },
      { status: 404, body: { error: 'not_found' } },
    ]
    const fetch = vi.fn(async () => {
      const next = answers.shift()
      return new Response(JSON.stringify(next?.body), { status: next?.status })
    })
    vi.stubGlobal('fetch', fetch)
    const toasts: string[] = []
    const list = new HighlightList(
      'pride-and-prejudice',
      {
        load: async () => ({ state: 'ready', highlights: [] }),
        create: client.createHighlight,
        update: client.updateHighlight,
        remove: client.deleteHighlight,
        toast: (text) => toasts.push(text),
      },
      'loading',
      inEnglish,
    )
    await list.load()
    const key = list.create(passageOn(2))
    list.recolor(key, 'blue')
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
    await vi.waitFor(() => expect(list.getSnapshot().items).toMatchObject([{ key, id: ID(9), color: 'blue' }]))
    await list.remove(key)
    const sent = fetch.mock.calls.map((call) => (call as unknown as [string])[0])
    expect(sent).toEqual(['/account/highlights/new', `/account/highlights/${ID(9)}`, `/account/highlights/${ID(9)}`])
    expect(list.getSnapshot().items).toEqual([])
    expect(toasts).toEqual(['Highlight deleted', PROBLEM_TEXT.not_found])
  })
})

describe('PROBLEM_MESSAGES', () => {
  it('says each refusal in English as the English PROBLEM_TEXT does, with the limits written in full', () => {
    const problems = Object.keys(PROBLEM_TEXT) as HighlightProblem[]
    expect(Object.fromEntries(problems.map((p) => [p, inEnglish(PROBLEM_MESSAGES[p])]))).toEqual(PROBLEM_TEXT)
    expect(inEnglish(PROBLEM_MESSAGES['quota-book'])).toBe('You’ve reached 1,000 highlights in this book.')
    expect(inEnglish(PROBLEM_MESSAGES['quota-user'])).toBe('You’ve reached 10,000 highlights.')
  })
})
