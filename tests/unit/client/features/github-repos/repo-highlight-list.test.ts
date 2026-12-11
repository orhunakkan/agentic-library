import { describe, expect, it, vi } from 'vitest'
import {
  highlightGroups,
  newRepoHighlight,
  placeInFile,
  REPO_HIGHLIGHT_PROBLEM_TEXT,
  type RepoHighlightDeps,
  RepoHighlightList,
} from '~/client/features/github-repos/repo-highlight-list'
import type { RepoHighlightView } from '~/shared/github-repos/highlights'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const REPO = '7d4c1e2a-3b5f-4a6d-8e9f-0a1b2c3d4e5f'
const OLD = '1'.repeat(40)
const NEW = '2'.repeat(40)
const ID = (n: number) => `6f1c0000-0000-4000-8000-00000000000${n}`

const TEXT = 'Guide\nInstall the tools first. Then run the tests.'

const saved = (n: number, over: Partial<RepoHighlightView> = {}): RepoHighlightView => ({
  id: ID(n),
  path: 'docs/guide.md',
  commit: OLD,
  start: 6,
  end: 13,
  text: 'Install',
  prefix: 'Guide\n',
  suffix: ' the tools first. Then run th',
  color: 'yellow',
  note: null,
  createdAt: `2026-12-03T10:0${n}:00.000Z`,
  updatedAt: `2026-12-03T10:0${n}:00.000Z`,
  ...over,
})

type Created = Awaited<ReturnType<RepoHighlightDeps['create']>>

const english = testI18n('en')

function setup(over: Partial<RepoHighlightDeps> = {}) {
  const toasts: string[] = []
  const deps: RepoHighlightDeps = {
    load: vi.fn(async () => ({ state: 'ready' as const, highlights: [saved(1)] })),
    create: vi.fn(async (_repo, input): Promise<Created> => ({ ok: true, value: saved(9, { ...input }) })),
    update: vi.fn(async (_repo, id, change) => ({ ok: true as const, value: { ...saved(1), id, ...change } })),
    remove: vi.fn(async () => ({ ok: true as const, value: true as const })),
    toast: (message) => toasts.push(english._(message)),
    ...over,
  }
  const list = new RepoHighlightList(REPO, deps, 'loading')
  return { list, deps, toasts, snap: () => list.getSnapshot() }
}

describe('newRepoHighlight', () => {
  it('anchors a passage by its offsets, its text and the text either side, at the page’s commit', () => {
    expect(newRepoHighlight('docs/guide.md', OLD, TEXT, 6, 13)).toEqual({
      path: 'docs/guide.md',
      commit: OLD,
      start: 6,
      end: 13,
      text: 'Install',
      prefix: 'Guide\n',
      suffix: ' the tools first. Then run the t',
    })
  })
})

describe('RepoHighlightList', () => {
  it('loads the repository’s highlights', async () => {
    const { list, deps, snap } = setup()
    list.start({ signedIn: true, embedded: false })
    await list.load()
    expect(deps.load).toHaveBeenCalledWith(REPO)
    expect(snap()).toMatchObject({ state: 'ready', items: [{ id: ID(1), key: ID(1) }] })
  })

  it('shows a new highlight at once in the current colour, then saves it to the repository', async () => {
    const { list, deps, snap } = setup()
    list.start({ signedIn: true, embedded: false })
    await list.load()
    list.extend({ color: 'green' })
    const key = list.create(newRepoHighlight('docs/guide.md', NEW, TEXT, 31, 39))
    expect(snap().items.find((i) => i.key === key)).toMatchObject({
      pending: true,
      color: 'green',
      text: 'Then run',
      commit: NEW,
    })
    await vi.waitFor(() => expect(snap().items.every((i) => !i.pending)).toBe(true))
    expect(deps.create).toHaveBeenCalledWith(REPO, expect.objectContaining({ text: 'Then run', color: 'green' }))
  })

  it('recolours, saves a note and deletes, saying so', async () => {
    const { list, deps, toasts } = setup()
    list.start({ signedIn: true, embedded: false })
    await list.load()
    list.recolor(ID(1), 'blue')
    expect(list.getSnapshot().color).toBe('blue')
    expect(await list.saveNote(ID(1), '  Read me.  ')).toBe(true)
    expect(deps.update).toHaveBeenCalledWith(REPO, ID(1), { color: 'blue' })
    expect(deps.update).toHaveBeenCalledWith(REPO, ID(1), { note: 'Read me.' })
    await list.remove(ID(1))
    expect(deps.remove).toHaveBeenCalledWith(REPO, ID(1))
    expect(toasts).toEqual(['Note saved', 'Highlight deleted'])
  })

  it('says why a create was refused, and takes the highlight away', async () => {
    const { list, toasts, snap } = setup({
      create: vi.fn(async (): Promise<Created> => ({ ok: false, problem: 'changed' })),
    })
    list.start({ signedIn: true, embedded: false })
    await list.load()
    list.create(newRepoHighlight('docs/guide.md', NEW, TEXT, 31, 39))
    await vi.waitFor(() => expect(toasts).toEqual([english._(REPO_HIGHLIGHT_PROBLEM_TEXT.changed)]))
    expect(snap().items.map((i) => i.id)).toEqual([ID(1)])
  })

  it('words every problem', () => {
    expect(english._(REPO_HIGHLIGHT_PROBLEM_TEXT['quota-repo'])).toBe(
      'You’ve reached 1,000 highlights in this repository.',
    )
    expect(english._(REPO_HIGHLIGHT_PROBLEM_TEXT['quota-user'])).toBe(
      'You’ve reached 10,000 highlights in repositories.',
    )
    expect(english._(REPO_HIGHLIGHT_PROBLEM_TEXT.changed)).toBe(
      'This repository was refreshed on another device. Reload the page to highlight.',
    )
  })

  it('leaves no English in the pseudo-locale', () => {
    const pseudo = testI18n('en-XA')
    const said = Object.values(REPO_HIGHLIGHT_PROBLEM_TEXT).map((message) => pseudo._(message))
    expect(untranslatedWords(said)).toEqual([])
  })
})

const entry = (view: RepoHighlightView) => ({ ...view, key: view.id, pending: false })

describe('placeInFile', () => {
  it('places each of the file’s highlights by its text, where it was or where it moved, or finds it gone', () => {
    const here = entry(saved(1))
    const moved = entry(saved(2, { start: 0, end: 7, prefix: '' }))
    const gone = entry(saved(3, { text: 'Uninstall', start: 0, end: 9 }))
    const elsewhere = entry(saved(4, { path: 'README.md' }))
    const placed = placeInFile([here, moved, gone, elsewhere], 'docs/guide.md', TEXT)
    expect(placed).toEqual(
      new Map([
        [ID(1), { start: 6, end: 13 }],
        [ID(2), { start: 6, end: 13 }],
        [ID(3), null],
      ]),
    )
  })
})

describe('highlightGroups', () => {
  it('lists highlights by file in path order, then by place, with those not found in this version apart', () => {
    const items = [
      entry(saved(1, { path: 'z.md', start: 0, end: 1, commit: NEW })),
      entry(saved(2, { start: 30, end: 33, commit: NEW })),
      entry(saved(3)),
      entry(saved(4, { path: 'docs/guide.md', start: 50, end: 51 })),
      entry(saved(5, { path: 'README.md', commit: OLD })),
    ]
    const placed = new Map([
      [ID(2), { start: 30, end: 33 }],
      [ID(3), { start: 6, end: 13 }],
      [ID(4), null],
    ])
    const groups = highlightGroups(items, NEW, placed)
    expect(groups.files.map((f) => [f.path, f.items.map((i) => [i.item.id, i.status])])).toEqual([
      ['README.md', [[ID(5), 'earlier']]],
      [
        'docs/guide.md',
        [
          [ID(3), 'here'],
          [ID(2), 'here'],
        ],
      ],
      ['z.md', [[ID(1), 'here']]],
    ])
    expect(groups.missing.map((i) => i.id)).toEqual([ID(4)])
  })
})
