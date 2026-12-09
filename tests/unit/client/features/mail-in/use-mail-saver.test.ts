import { describe, expect, it, vi } from 'vitest'
import type { SaveOutcome, SaveSteps } from '~/client/features/articles/article-save'
import type { ArticleResult } from '~/client/features/articles/articles-client'
import {
  type MailSaveOutcome,
  type MailSaverDeps,
  mailSaveSteps,
  saveMailItems,
} from '~/client/features/mail-in/use-mail-saver'
import type { MailOpen } from '~/shared/mail-in/contract'

const OPEN: MailOpen = {
  fetch: 'f1',
  finalUrl: 'mid:issue-42@weekly.example',
  html: '<p>Hello</p>',
  subject: 'Issue 42',
  sender: { name: 'The Weekly Read', address: 'editor@weekly.example' },
}

/** Article steps that fail if a test reaches one it didn't mean to. */
function baseSteps(read: SaveSteps['read'] = async () => null): SaveSteps {
  const never = () => {
    throw new Error('not expected')
  }
  return {
    fetchArticle: never,
    read,
    draft: never,
    fetchPicture: never,
    drawPicture: never,
    startArticle: never,
    upload: { uploadPicture: never, uploadChapter: never, finish: never, discard: never },
  }
}

describe('mailSaveSteps', () => {
  it('opens the waiting newsletter in place of fetching a page', async () => {
    const open = vi.fn(async (): Promise<ArticleResult<MailOpen>> => ({ ok: true, value: OPEN }))
    const steps = mailSaveSteps(baseSteps(), 'item-1', open)
    expect(await steps.fetchArticle('ignored')).toEqual({ ok: true, value: OPEN })
    expect(open).toHaveBeenCalledWith('item-1')
  })

  it('titles it with the subject and bylines it with the sender’s name, over what Readability found', async () => {
    const found = { title: 'Page title', byline: 'Somebody', content: '<p>Article</p>' }
    const steps = mailSaveSteps(
      baseSteps(async () => found),
      'item-1',
      async () => ({ ok: true, value: OPEN }),
    )
    await steps.fetchArticle('')
    expect(await steps.read(OPEN.html, OPEN.finalUrl)).toEqual({
      ...found,
      title: 'Issue 42',
      byline: 'The Weekly Read',
    })
  })

  it('reads the whole message when Readability finds nothing, and bylines it with the address without a name', async () => {
    const open = async () => ({ ok: true as const, value: { ...OPEN, sender: { name: '', address: 'a@b.example' } } })
    const steps = mailSaveSteps(
      baseSteps(async () => null),
      'item-1',
      open,
    )
    await steps.fetchArticle('')
    expect(await steps.read(OPEN.html, OPEN.finalUrl)).toEqual({
      content: '<p>Hello</p>',
      title: 'Issue 42',
      byline: 'a@b.example',
    })
  })

  it('keeps Readability’s title when the message has no subject', async () => {
    const open = async () => ({ ok: true as const, value: { ...OPEN, subject: '' } })
    const steps = mailSaveSteps(
      baseSteps(async () => ({ title: 'Found', content: 'x' })),
      'item-1',
      open,
    )
    await steps.fetchArticle('')
    expect((await steps.read(OPEN.html, OPEN.finalUrl))?.title).toBe('Found')
  })
})

/** Dependencies whose saveArticle answers `outcomes` in turn, recording when each save starts and ends. */
function deps(outcomes: SaveOutcome[], discard = vi.fn(async () => true)) {
  const log: string[] = []
  let next = 0
  const saveArticle = vi.fn(async (id: string): Promise<SaveOutcome> => {
    log.push(`start ${id}`)
    await Promise.resolve()
    log.push(`end ${id}`)
    return outcomes[next++] ?? { ok: false, failure: { problem: 'failed' } }
  })
  const value: MailSaverDeps = {
    saver: { saveArticle: saveArticle as unknown as MailSaverDeps['saver']['saveArticle'], steps: baseSteps() },
    open: async () => ({ ok: true, value: OPEN }),
    discard,
    budget: { imageBytesUsed: 0, userPictureBytes: 1000 },
  }
  return { value, log, saveArticle, discard }
}

async function run(ids: string[], dependencies: MailSaverDeps) {
  const outcomes: [string, MailSaveOutcome][] = []
  await saveMailItems(ids, dependencies, (id, outcome) => outcomes.push([id, outcome]))
  return outcomes
}

describe('saveMailItems', () => {
  it('saves each waiting newsletter in turn, one finishing before the next starts', async () => {
    const { value, log } = deps([
      { ok: true, id: 'b1', failed: 0, capped: 0 },
      { ok: true, id: 'b2', failed: 0, capped: 0 },
    ])
    expect(await run(['a', 'b'], value)).toEqual([
      ['a', { kind: 'saved', id: 'b1' }],
      ['b', { kind: 'saved', id: 'b2' }],
    ])
    expect(log).toEqual(['start a', 'end a', 'start b', 'end b'])
  })

  it('discards a newsletter already saved, as an article already holds it', async () => {
    const { value, discard } = deps([{ ok: false, failure: { problem: 'exists', existingId: 'b1' } }])
    expect(await run(['a'], value)).toEqual([['a', { kind: 'discarded' }]])
    expect(discard).toHaveBeenCalledWith('a')
  })

  it('keeps a newsletter already saved as a failure when it can’t be discarded', async () => {
    const { value } = deps(
      [{ ok: false, failure: { problem: 'exists' } }],
      vi.fn(async () => false),
    )
    expect(await run(['a'], value)).toEqual([['a', { kind: 'failed', failure: { problem: 'failed' } }]])
  })

  it('keeps a failure with its problem and goes on to the next', async () => {
    const { value } = deps([
      { ok: false, failure: { problem: 'no_article' } },
      { ok: true, id: 'b2', failed: 0, capped: 0 },
    ])
    expect(await run(['a', 'b'], value)).toEqual([
      ['a', { kind: 'failed', failure: { problem: 'no_article' } }],
      ['b', { kind: 'saved', id: 'b2' }],
    ])
  })

  it('stops at a problem every later newsletter would meet too, which they all keep', async () => {
    const quota = { problem: 'quota' as const, max: 500 }
    const { value, saveArticle } = deps([{ ok: false, failure: quota }])
    expect(await run(['a', 'b', 'c'], value)).toEqual([
      ['a', { kind: 'failed', failure: quota }],
      ['b', { kind: 'failed', failure: quota }],
      ['c', { kind: 'failed', failure: quota }],
    ])
    expect(saveArticle).toHaveBeenCalledTimes(1)
  })

  it('keeps a save that throws as a failure', async () => {
    const { value } = deps([])
    value.saver.saveArticle = (async () => {
      throw new Error('boom')
    }) as unknown as MailSaverDeps['saver']['saveArticle']
    expect(await run(['a'], value)).toEqual([['a', { kind: 'failed', failure: { problem: 'failed' } }]])
  })

  it('reports, without saving it again, a newsletter another run on the page is saving, as after leaving the tab', async () => {
    let finish = (_: SaveOutcome) => {}
    const first = deps([])
    first.value.saver.saveArticle = vi.fn(
      () => new Promise<SaveOutcome>((resolve) => (finish = resolve)),
    ) as unknown as MailSaverDeps['saver']['saveArticle']
    const running = run(['a'], first.value)
    const second = deps([{ ok: true, id: 'b2', failed: 0, capped: 0 }])
    const again = run(['a', 'b'], second.value)
    finish({ ok: false, failure: { problem: 'no_article' } })
    expect(await running).toEqual([['a', { kind: 'failed', failure: { problem: 'no_article' } }]])
    expect(await again).toEqual([
      ['a', { kind: 'failed', failure: { problem: 'no_article' } }],
      ['b', { kind: 'saved', id: 'b2' }],
    ])
    expect(second.saveArticle).toHaveBeenCalledTimes(1)
    const third = deps([{ ok: true, id: 'b3', failed: 0, capped: 0 }])
    expect(await run(['a'], third.value)).toEqual([['a', { kind: 'saved', id: 'b3' }]])
  })

  it('saves with the reader’s picture room', async () => {
    const { value, saveArticle } = deps([{ ok: true, id: 'b1', failed: 0, capped: 0 }])
    await run(['a'], value)
    expect(saveArticle).toHaveBeenCalledWith('a', expect.any(Object), value.budget, expect.any(Function))
  })
})
