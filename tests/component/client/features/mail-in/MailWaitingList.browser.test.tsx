import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import type { SaveOutcome, SaveSteps } from '~/client/features/articles/article-save'
import { MailWaitingList } from '~/client/features/mail-in/MailWaitingList'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import type { MailItemView } from '~/shared/mail-in/contract'
import { type TestLocale, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mountAt } from '../../../../support/client/router'

/** The article saver and the mail endpoints, which the list drives. */
const saver = vi.hoisted(() => ({
  saveArticle: vi.fn<(id: string, steps: SaveSteps) => Promise<SaveOutcome>>(),
}))
const client = vi.hoisted(() => ({
  openMailItem: vi.fn(),
  discardMailItem: vi.fn<(id: string) => Promise<boolean>>(),
}))
vi.mock('~/client/features/articles/article-saver', () => ({
  loadSaver: async () => ({ saveArticle: saver.saveArticle, steps: {} }),
}))
vi.mock('~/client/features/mail-in/mail-client', () => client)

const item = (id: string, subject: string): MailItemView => ({
  id,
  kind: 'newsletter',
  subject,
  sender: { name: 'The Weekly Read', address: 'editor@weekly.example' },
  senderVerified: true,
  receivedAt: '2026-12-09T09:00:00.000Z',
  bytes: 1200,
  fileName: null,
})
const FIRST = item('0b9e2c1a-3f4d-4e5a-8b6c-7d8e9f0a1b2c', 'Issue 42')
const SECOND = item('1b9e2c1a-3f4d-4e5a-8b6c-7d8e9f0a1b2c', 'Issue 43')

const mountList = (items: MailItemView[], locale: TestLocale = 'en') =>
  mountAt('/account/articles', <MailWaitingList items={items} imageBytesUsed={0} limits={DEFAULT_LIMITS} />, {
    locale,
  })

beforeEach(() => {
  saver.saveArticle.mockReset()
  client.discardMailItem.mockReset().mockResolvedValue(true)
})

describe('MailWaitingList', () => {
  it('shows nothing when no newsletter is waiting', async () => {
    await mountList([])
    expect(page.getByTestId('mail-saving').query()).toBeNull()
    expect(saver.saveArticle).not.toHaveBeenCalled()
  })

  it('says how many newsletters it is saving, saves them in turn, and refreshes the list after each', async () => {
    let finish = (_: SaveOutcome) => {}
    saver.saveArticle.mockImplementation(() => new Promise((resolve) => (finish = resolve)))
    const router = await mountList([FIRST, SECOND])
    const invalidate = vi.spyOn(router, 'invalidate')
    await expect.element(page.getByTestId('mail-saving')).toHaveTextContent('Saving 2 newsletters from your email…')
    expect(saver.saveArticle).toHaveBeenCalledTimes(1)
    expect(saver.saveArticle.mock.calls[0]?.[0]).toBe(FIRST.id)
    finish({ ok: true, id: 'b1', failed: 0, capped: 0 })
    await expect.element(page.getByTestId('mail-saving')).toHaveTextContent('Saving 1 newsletter from your email…')
    await vi.waitFor(() => expect(invalidate).toHaveBeenCalled())
    expect(saver.saveArticle.mock.calls[1]?.[0]).toBe(SECOND.id)
    finish({ ok: true, id: 'b2', failed: 0, capped: 0 })
    await expect.element(page.getByTestId('mail-saving')).not.toBeInTheDocument()
    expect(page.getByTestId('mail-item').query()).toBeNull()
  })

  it('keeps a failure with its message, Retry and Discard', async () => {
    saver.saveArticle.mockResolvedValue({ ok: false, failure: { problem: 'no_article' } })
    await mountList([FIRST])
    const failure = page.getByTestId('mail-item')
    await expect.element(failure).toBeVisible()
    expect(failure.element().textContent).toContain('Issue 42 · from The Weekly Read')
    expect(failure.element().textContent).toContain('Folio couldn’t find an article')
    await expect.element(page.getByTestId('mail-item-retry')).toBeVisible()
    await expect.element(page.getByTestId('mail-item-discard')).toBeVisible()
  })

  it('saves a failure again on Retry', async () => {
    saver.saveArticle
      .mockResolvedValueOnce({ ok: false, failure: { problem: 'failed' } })
      .mockResolvedValueOnce({ ok: true, id: 'b1', failed: 0, capped: 0 })
    await mountList([FIRST])
    await page.getByTestId('mail-item-retry').click()
    await expect.element(page.getByTestId('mail-item')).not.toBeInTheDocument()
    expect(saver.saveArticle).toHaveBeenCalledTimes(2)
  })

  it('discards a failure on Discard', async () => {
    saver.saveArticle.mockResolvedValue({ ok: false, failure: { problem: 'no_article' } })
    await mountList([FIRST])
    await page.getByTestId('mail-item-discard').click()
    await expect.element(page.getByTestId('mail-item')).not.toBeInTheDocument()
    expect(client.discardMailItem).toHaveBeenCalledWith(FIRST.id)
  })

  it('keeps the item when Discard fails, and says so', async () => {
    saver.saveArticle.mockResolvedValue({ ok: false, failure: { problem: 'no_article' } })
    client.discardMailItem.mockResolvedValue(false)
    await mountList([FIRST])
    await page.getByTestId('mail-item-discard').click()
    await vi.waitFor(() =>
      expect(page.getByTestId('mail-item').element().textContent).toContain('Couldn’t discard it. Try again.'),
    )
  })

  describe('a newsletter whose sender wasn’t verified', () => {
    const SPOOFED = { ...item('2b9e2c1a-3f4d-4e5a-8b6c-7d8e9f0a1b2c', 'You won'), senderVerified: false }

    it('isn’t saved by itself: it waits, marked, with Save and Discard', async () => {
      saver.saveArticle.mockResolvedValue({ ok: true, id: 'b1', failed: 0, capped: 0 })
      await mountList([FIRST, SPOOFED])
      const waiting = page.getByTestId('mail-item')
      await expect.element(waiting).toBeVisible()
      expect(waiting.element().textContent).toContain('You won · from The Weekly Read')
      await expect.element(page.getByTestId('mail-unverified')).toHaveTextContent('Sender not verified')
      await expect.element(page.getByTestId('mail-saving')).not.toBeInTheDocument()
      expect(saver.saveArticle.mock.calls.map((call) => call[0])).toEqual([FIRST.id])
      await expect.element(page.getByTestId('mail-item-save')).toHaveAccessibleName('Save You won')
    })

    it('is saved on Save, and leaves the list', async () => {
      saver.saveArticle.mockResolvedValue({ ok: true, id: 'b1', failed: 0, capped: 0 })
      await mountList([SPOOFED])
      await page.getByTestId('mail-item-save').click()
      await expect.element(page.getByTestId('mail-item')).not.toBeInTheDocument()
      expect(saver.saveArticle.mock.calls.map((call) => call[0])).toEqual([SPOOFED.id])
    })

    it('stays, with Save, and says so when Discard fails', async () => {
      client.discardMailItem.mockResolvedValue(false)
      await mountList([SPOOFED])
      await page.getByTestId('mail-item-discard').click()
      await expect.element(page.getByRole('alert')).toHaveTextContent('Couldn’t discard it. Try again.')
      await expect.element(page.getByTestId('mail-item-save')).toBeVisible()
      await expect.element(page.getByTestId('mail-unverified')).toBeVisible()
    })

    it('fails like any newsletter when Save fails, still marked, with Retry', async () => {
      saver.saveArticle.mockResolvedValue({ ok: false, failure: { problem: 'no_article' } })
      await mountList([SPOOFED])
      await page.getByTestId('mail-item-save').click()
      await expect.element(page.getByTestId('mail-item-retry')).toHaveAccessibleName('Retry You won')
      await expect.element(page.getByTestId('mail-item-discard')).toHaveAccessibleName('Discard You won')
      expect(page.getByTestId('mail-item').element().textContent).toContain('Folio couldn’t find an article')
      await expect.element(page.getByTestId('mail-unverified')).toHaveTextContent('Sender not verified')
      expect(page.getByTestId('mail-item-save').query()).toBeNull()
    })

    it('is deleted on Discard, unsaved', async () => {
      await mountList([SPOOFED])
      await page.getByTestId('mail-item-discard').click()
      await expect.element(page.getByTestId('mail-item')).not.toBeInTheDocument()
      expect(client.discardMailItem).toHaveBeenCalledWith(SPOOFED.id)
      expect(saver.saveArticle).not.toHaveBeenCalled()
    })
  })
})

/**
 * Newsletters for the list's text, `n` making their ids unique, as a save still running holds its newsletters for the
 * rest of the run. Their subjects and senders are accented, as they are data.
 */
const accented = (n: number): MailItemView[] => [
  {
    ...item(`${n}a9e2c1a-3f4d-4e5a-8b6c-7d8e9f0a1b2c`, 'Ìŝŝúé ƒóŕţý-ţŵó'),
    sender: { name: 'Ţĥé Ŵééķłý', address: 'éðíţóŕ@ŵééķłý.éxàmṕłé' },
  },
  {
    ...item(`${n}b9e2c1a-3f4d-4e5a-8b6c-7d8e9f0a1b2c`, 'Ìŝŝúé ƒóŕţý-ţĥŕéé'),
    sender: { name: '', address: 'éðíţóŕ@ŵééķłý.éxàmṕłé' },
  },
]
const unverified = (n: number): MailItemView[] => [{ ...(accented(n)[0] as MailItemView), senderVerified: false }]

/**
 * Each state the list shows, for its text: what the saver and Discard answer, the newsletters, what is done once the
 * list is open, and the test id that shows once the state is reached.
 */
const TEXT_STATES: [string, () => void, (n: number) => MailItemView[], () => Promise<void>, string][] = [
  [
    'saving two',
    () => saver.saveArticle.mockImplementation(() => new Promise(() => {})),
    accented,
    async () => {},
    'mail-saving',
  ],
  [
    'saving one',
    () => saver.saveArticle.mockImplementation(() => new Promise(() => {})),
    (n) => accented(n).slice(0, 1),
    async () => {},
    'mail-saving',
  ],
  [
    'with failures',
    () => saver.saveArticle.mockResolvedValue({ ok: false, failure: { problem: 'quota', max: 500 } }),
    accented,
    async () => {},
    'mail-item-retry',
  ],
  ['holding an unverified newsletter', () => {}, unverified, async () => {}, 'mail-item-save'],
  [
    'when Discard failed',
    () => client.discardMailItem.mockResolvedValue(false),
    unverified,
    async () => {
      await page.getByTestId('mail-item-discard').click()
      await expect.element(page.getByRole('alert')).toBeVisible()
    },
    'mail-item-save',
  ],
]

/** Counts the states shown, so each opens with newsletters of its own. */
let shownStates = 0

async function showState(
  prepare: () => void,
  items: (n: number) => MailItemView[],
  act: () => Promise<void>,
  shown: string,
  locale: TestLocale = 'en',
) {
  prepare()
  shownStates += 1
  await mountList(items(shownStates), locale)
  await act()
  await expect.element(page.getByTestId(shown).first()).toBeVisible()
}

describe('MailWaitingList’s text', () => {
  it.each(TEXT_STATES)(
    'reads in English as it did before translation: %s',
    async (_state, prepare, items, act, shown) => {
      await showState(prepare, items, act, shown)
      expect(visibleText(document.body)).toMatchSnapshot()
    },
  )

  it.each(TEXT_STATES)('leaves no English in the pseudo-locale: %s', async (_state, prepare, items, act, shown) => {
    await showState(prepare, items, act, shown, 'en-XA')
    expect(untranslatedWords(visibleText(document.body), ['Folio'])).toEqual([])
  })
})
