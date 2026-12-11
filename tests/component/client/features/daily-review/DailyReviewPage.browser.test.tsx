import '~/client/styles/app.css'
import { type ComponentProps, type ReactNode, useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'

vi.mock('~/client/features/daily-review/review-client', () => ({ reviewHighlight: vi.fn() }))

import { DailyReviewPage } from '~/client/features/daily-review/DailyReviewPage'
import { reviewHighlight } from '~/client/features/daily-review/review-client'
import { type PlayerApi, PlayerContext, type ReadAloudApi } from '~/client/features/player/player-context'
import { withReviewSpeech } from '~/client/features/read-aloud/review-speech'
import type { DailyReviewItem } from '~/shared/daily-review/contract'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { shownText } from '../../../../support/client/page-text'
import { mountAt } from '../../../../support/client/router'

const VIEWER = { username: 'ada' }

function item(id: string, over: Partial<DailyReviewItem> = {}): DailyReviewItem {
  return {
    id,
    text: `Passage ${id}`,
    note: null,
    color: 'yellow',
    book: { slug: 'pride-and-prejudice', title: 'Pride and Prejudice', author: 'Jane Austen' },
    href: `/read/pride-and-prejudice/chapter-1/1#highlight-${id}`,
    label: 'Ch. 1 · p. 1',
    done: false,
    ...over,
  }
}

const ready = (items: DailyReviewItem[], size = 5) => ({ state: 'ready' as const, day: '2026-12-08', size, items })

const openPage = (state: ComponentProps<typeof DailyReviewPage>['state']) =>
  mountAt('/account/review', <DailyReviewPage state={state} />, { viewer: VIEWER })

const shown = page.getByTestId('daily-review-item')
const progress = page.getByTestId('daily-review-progress')

beforeEach(() => {
  vi.mocked(reviewHighlight).mockResolvedValue({ ok: true, value: true })
})

describe('DailyReviewPage', () => {
  it('shows the first highlight not done, with its note, book and place, and how far through the day it is', async () => {
    const items = [
      item('h1', { done: true }),
      item('h2', {
        note: 'Sharp.',
        color: 'green',
        book: { slug: 'the-prophet', title: 'The Prophet', author: 'Kahlil Gibran' },
        href: '/read/the-prophet/love/2#highlight-h2',
        label: 'Love · p. 2',
      }),
      item('h3'),
    ]
    await openPage(ready(items))
    await expect.element(page.getByRole('heading', { level: 1, name: 'Daily review' })).toBeVisible()
    await expect.element(page.getByText('A few of your highlights each day, from across your books.')).toBeVisible()
    await expect.element(progress).toHaveTextContent('2 of 3')
    await expect.element(shown).toHaveAttribute('data-key', 'h2')
    await expect.element(shown).toHaveAccessibleName('From The Prophet')
    await expect.element(shown.getByText('Passage h2')).toBeVisible()
    await expect.element(shown.getByTestId('daily-review-note')).toHaveTextContent('Note: Sharp.')
    await expect.element(shown.getByText('The Prophet')).toBeVisible()
    await expect.element(shown.getByText('Kahlil Gibran')).toBeVisible()
    await expect
      .element(page.getByTestId('daily-review-open'))
      .toHaveAttribute('href', '/read/the-prophet/love/2#highlight-h2')
    await expect.element(page.getByTestId('daily-review-open')).toHaveTextContent('Love · p. 2')
    await expectNoAxeViolations()
  })

  it('moves to the next highlight on Keep, Less often and Don’t show again, then says the day is done', async () => {
    await openPage(ready([item('h1'), item('h2'), item('h3')]))
    await page.getByTestId('daily-review-keep').click()
    await expect.element(shown).toHaveAttribute('data-key', 'h2')
    await expect.element(progress).toHaveTextContent('2 of 3')
    await page.getByTestId('daily-review-less').click()
    await expect.element(shown).toHaveAttribute('data-key', 'h3')
    await page.getByRole('button', { name: 'Don’t show again' }).click()
    await expect
      .element(page.getByTestId('daily-review-done'))
      .toHaveTextContent('That’s today’s review. More tomorrow.')
    await expect.element(shown).not.toBeInTheDocument()
    await expect.element(progress).toHaveTextContent('3 of 3')
    expect(vi.mocked(reviewHighlight).mock.calls).toEqual([
      ['h1', 'keep'],
      ['h2', 'less'],
      ['h3', 'retire'],
    ])
  })

  it('tells a screen reader where it is after each save, and gives focus to the end of the day', async () => {
    await openPage(ready([item('h1'), item('h2')]))
    await expect.element(progress).toHaveAttribute('role', 'status')
    await page.getByTestId('daily-review-keep').click()
    await expect.element(progress).toHaveTextContent('2 of 2')
    await expect.element(page.getByTestId('daily-review-keep')).toHaveFocus()
    await page.getByTestId('daily-review-keep').click()
    await expect.element(page.getByTestId('daily-review-done')).toHaveFocus()
  })

  it('stays on the highlight and says so when a save fails', async () => {
    vi.mocked(reviewHighlight).mockResolvedValueOnce({ ok: false, problem: 'failed' })
    await openPage(ready([item('h1'), item('h2')]))
    await page.getByTestId('daily-review-keep').click()
    await expect.element(page.getByRole('alert')).toHaveTextContent('Couldn’t save that. Try again.')
    await expect.element(shown).toHaveAttribute('data-key', 'h1')
    await page.getByTestId('daily-review-keep').click()
    await expect.element(shown).toHaveAttribute('data-key', 'h2')
    await expect.element(page.getByRole('alert')).not.toBeInTheDocument()
  })

  it('says a highlight is no longer in today’s review, rather than to try again, and loads the day again', async () => {
    vi.mocked(reviewHighlight).mockResolvedValueOnce({ ok: false, problem: 'not_found' })
    const router = await openPage(ready([item('h1'), item('h2')]))
    const invalidate = vi.spyOn(router, 'invalidate')
    await page.getByTestId('daily-review-keep').click()
    await expect
      .element(page.getByRole('alert'))
      .toHaveTextContent(
        'That highlight isn’t in today’s review any more. It may have been deleted, or a new day has begun.',
      )
    expect(invalidate).toHaveBeenCalled()
  })

  it('posts each button as a plain form, so it works without JavaScript', async () => {
    await openPage(ready([item('h1')]))
    const form = page.getByTestId('daily-review-actions').element() as HTMLFormElement
    /** A button named action shadows the form's action property, so read the attribute. */
    expect([form.getAttribute('method'), form.getAttribute('action')]).toEqual(['post', '/account/review'])
    expect(Object.fromEntries(new FormData(form))).toEqual({ intent: 'review', id: 'h1' })
    const buttons = [...form.querySelectorAll('button')].map((b) => [b.type, b.name, b.value, b.textContent])
    expect(buttons).toEqual([
      ['submit', 'action', 'keep', 'Keep'],
      ['submit', 'action', 'less', 'Less often'],
      ['submit', 'action', 'retire', 'Don’t show again'],
    ])
  })

  it('shows a highlight whose passage moved without a link to the reader', async () => {
    await openPage(ready([item('h1', { href: null, label: null })]))
    await expect.element(shown).toBeVisible()
    await expect.element(page.getByTestId('daily-review-open')).not.toBeInTheDocument()
  })

  it('names the highlight by its book, or plainly when the book has no title', async () => {
    await openPage(ready([item('h1', { book: { slug: 'gone', title: '', author: '' } })]))
    await expect.element(shown).toHaveAccessibleName('A highlight')
  })

  it('says how to start when there are no highlights, and links to the library', async () => {
    await openPage(ready([]))
    await expect
      .element(page.getByTestId('daily-review-empty'))
      .toHaveTextContent(
        'Highlight passages while you read, and a few will come back here each day. Go to your library',
      )
    await expect.element(page.getByTestId('daily-review-empty').getByRole('link')).toHaveAttribute('href', '/library')
    await expect.element(progress).not.toBeInTheDocument()
    await expectNoAxeViolations()
  })

  it('says the review is off at size 0, and offers the setting', async () => {
    await openPage(ready([item('h1')], 0))
    await expect.element(page.getByTestId('daily-review-off')).toHaveTextContent('Daily review is off.')
    await expect.element(shown).not.toBeInTheDocument()
    await expect.element(page.getByTestId('daily-review-size')).toHaveValue('0')
  })

  it('sets the number a day with a plain form from Off, 3, 5, 10 and 15', async () => {
    await openPage(ready([item('h1')], 10))
    const select = page.getByRole('combobox', { name: 'Highlights a day' })
    await expect.element(select).toHaveValue('10')
    const options = [...(select.element() as HTMLSelectElement).options].map((o) => [o.value, o.textContent])
    expect(options).toEqual([
      ['0', 'Off'],
      ['3', '3'],
      ['5', '5'],
      ['10', '10'],
      ['15', '15'],
    ])
    const form = page.getByTestId('daily-review-size-form').element() as HTMLFormElement
    expect([form.method, new URL(form.action).pathname]).toEqual(['post', '/account/review'])
    expect(Object.fromEntries(new FormData(form))).toEqual({ intent: 'size', size: '10' })
    await expectNoAxeViolations()
  })

  it('says the review couldn’t be read', async () => {
    await openPage({ state: 'unavailable' })
    await expect
      .element(page.getByTestId('daily-review-unavailable'))
      .toHaveTextContent('Your daily review couldn’t be read. Try again in a few minutes.')
  })
})

type Fake = Pick<ReadAloudApi, 'supported' | 'book' | 'page' | 'status' | 'start' | 'toggle' | 'pause' | 'setFollowing'>
const controls = () => ({ start: vi.fn(), toggle: vi.fn(), pause: vi.fn(), setFollowing: vi.fn() })
let fake: Fake = { supported: true, book: null, page: null, status: 'ended', ...controls() }
let setFake: (next: Fake) => void = () => {}

/** The player as the app's root gives it, faked through its context, with its read aloud state settable. */
function Player({ children }: { children: ReactNode }) {
  const [readAloud, set] = useState(fake)
  setFake = (next) => {
    fake = next
    set(next)
  }
  return <PlayerContext.Provider value={{ readAloud } as unknown as PlayerApi}>{children}</PlayerContext.Provider>
}

describe('listening to the day’s highlights', () => {
  const KEY = 'review:2026-12-08'
  const playing = (index: number, status: Fake['status'] = 'playing'): Fake => ({
    ...fake,
    status,
    book: { slug: KEY } as Fake['book'],
    page: { index, href: '/account/review', label: '', position: { chapter: 'review', page: index + 1 } },
  })

  const listen = page.getByTestId('daily-review-listen')
  const items = [item('h1', { done: true }), item('h2'), item('h3'), item('h4')]

  beforeEach(() => {
    fake = { supported: true, book: null, page: null, status: 'ended', ...controls() }
  })

  const mount = (state = ready(items)) =>
    mountAt(
      '/account/review',
      <Player>
        <DailyReviewPage state={state} />
      </Player>,
      { viewer: VIEWER },
    )

  it('offers no Listen without a player that can read aloud', async () => {
    fake = { ...fake, supported: false }
    await mount()
    await expect.element(shown).toBeVisible()
    await expect.element(listen).not.toBeInTheDocument()
  })

  it('reads the highlights not yet done from the first, by the device’s or Folio’s voices', async () => {
    await mount()
    await expect.element(listen).toHaveTextContent('Listen')
    await listen.click()
    expect(fake.start).toHaveBeenCalledWith(KEY, { kind: 'page', chapter: 0, position: { chapter: 'review', page: 1 } })
    const read = await withReviewSpeech(async () => ({ ok: false, reason: 'not-found' }))(KEY, 0)
    if (!read.ok) throw new Error('not registered')
    expect(read.data.book).toMatchObject({ title: 'Daily review', author: '2026-12-08' })
    expect(read.data.chapter.pages.map((p) => p.text.split('\n')[1])).toEqual([
      'Passage h2',
      'Passage h3',
      'Passage h4',
    ])
  })

  it('shows the highlight being read, and Pause while it plays', async () => {
    await mount()
    await listen.click()
    setFake(playing(1))
    await expect.element(shown).toHaveAttribute('data-key', 'h3')
    await expect.element(listen).toHaveTextContent('Pause')
    await expect.element(listen).toHaveAttribute('aria-pressed', 'true')
    await listen.click()
    expect(fake.toggle).toHaveBeenCalled()
    setFake(playing(2, 'paused'))
    await expect.element(shown).toHaveAttribute('data-key', 'h4')
    await expect.element(listen).toHaveTextContent('Listen')
  })

  it('keeps the buttons working while it plays, moving the voice on to the next highlight', async () => {
    await mount()
    await listen.click()
    setFake(playing(0))
    await expect.element(shown).toHaveAttribute('data-key', 'h2')
    await page.getByTestId('daily-review-keep').click()
    await expect
      .poll(() => fake.start)
      .toHaveBeenLastCalledWith(KEY, {
        kind: 'page',
        chapter: 0,
        position: { chapter: 'review', page: 2 },
      })
    expect(reviewHighlight).toHaveBeenCalledWith('h2', 'keep')
    setFake(playing(1))
    await expect.element(shown).toHaveAttribute('data-key', 'h3')
    await page.getByTestId('daily-review-less').click()
    await expect
      .poll(() => fake.start)
      .toHaveBeenLastCalledWith(KEY, {
        kind: 'page',
        chapter: 0,
        position: { chapter: 'review', page: 3 },
      })
    setFake(playing(2))
    await page.getByTestId('daily-review-retire').click()
    await expect.element(page.getByTestId('daily-review-done')).toBeVisible()
    expect(fake.pause).toHaveBeenCalled()
  })

  it('shows the first highlight not done when the one being read is done already', async () => {
    await mount()
    await listen.click()
    setFake(playing(0, 'paused'))
    await page.getByTestId('daily-review-keep').click()
    await expect.element(shown).toHaveAttribute('data-key', 'h3')
    expect(fake.start).toHaveBeenCalledTimes(1)
  })

  it('goes on from the highlight shown, not the one paused on, when Listen is pressed after it was done', async () => {
    await mount()
    await listen.click()
    setFake(playing(0, 'paused'))
    await page.getByTestId('daily-review-keep').click()
    await expect.element(shown).toHaveAttribute('data-key', 'h3')
    await listen.click()
    expect(fake.toggle).not.toHaveBeenCalled()
    expect(fake.start).toHaveBeenLastCalledWith(KEY, {
      kind: 'page',
      chapter: 0,
      position: { chapter: 'review', page: 2 },
    })
  })
})

describe('the daily review’s listening text', () => {
  const accented = [
    item('h1', { text: 'Ƥáśśáĝé', book: { slug: 'emma', title: 'Éḿḿá', author: 'Áúśţéñ' }, label: 'p. 3' }),
  ]

  it.each(['Listen', 'Pause'])('reads in English as it did before translation: %s', async (label) => {
    fake = { supported: true, book: null, page: null, status: 'ended', ...controls() }
    await mountAt(
      '/account/review',
      <Player>
        <DailyReviewPage state={ready(accented)} />
      </Player>,
      { viewer: VIEWER },
    )
    const listen = page.getByTestId('daily-review-listen')
    if (label === 'Pause') {
      await listen.click()
      setFake({
        ...fake,
        status: 'playing',
        book: { slug: 'review:2026-12-08' } as Fake['book'],
        page: { index: 0, href: '/account/review', label: '', position: { chapter: 'review', page: 1 } },
      })
    }
    await expect.element(listen).toHaveAttribute('aria-pressed', String(label === 'Pause'))
    expect(shownText()).toMatchSnapshot()
  })
})

describe('the daily review’s listening in the pseudo-locale', () => {
  it.each(['Listen', 'Pause'])('leaves no English: %s', async (label) => {
    fake = { supported: true, book: null, page: null, status: 'ended', ...controls() }
    const accented = [item('h1', { text: 'Ƥáśśáĝé', book: { slug: 'emma', title: 'Éḿḿá', author: 'Áúśţéñ' } })]
    await mountAt(
      '/account/review',
      <Player>
        <DailyReviewPage state={ready(accented)} />
      </Player>,
      { viewer: VIEWER, locale: 'en-XA' },
    )
    const listen = page.getByTestId('daily-review-listen')
    if (label === 'Pause') {
      await listen.click()
      setFake({
        ...fake,
        status: 'playing',
        book: { slug: 'review:2026-12-08' } as Fake['book'],
        page: { index: 0, href: '/account/review', label: '', position: { chapter: 'review', page: 1 } },
      })
    }
    await expect.element(listen).toHaveAttribute('aria-pressed', String(label === 'Pause'))
    expect(untranslatedWords(visibleText(document.body))).toEqual([])
  })
})
