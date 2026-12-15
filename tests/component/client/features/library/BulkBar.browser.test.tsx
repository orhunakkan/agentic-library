import { I18nProvider } from '@lingui/react'
import { hydrateRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { BookCard } from '~/client/components/BookCard'
import { BULK_FORM_ID, BulkBar, usePickedBooks } from '~/client/features/library/BulkBar'
import type { ShelfBook } from '~/shared/content/library'
import { testI18n } from '../../../../support/client/i18n'
import { mount } from '../../../../support/client/mount'

const book = (slug: string): ShelfBook => ({
  slug,
  title: slug,
  author: 'Ada',
  order: 0,
  href: `/library/s/${slug}`,
  coverUrl: '',
  hasAudio: false,
  cover: { background: ['#000000', '#111111'], ink: '#ffffff', motif: 'arch' },
  image: null,
})

/** The library's shelves in small: "emma" on two shelves and "dune" on one, with the bar under them. */
function SelectPage({ onDownload = () => {} }: { onDownload?: () => void }) {
  const [picked, setPicked] = usePickedBooks(true)
  return (
    <>
      {['emma', 'dune', 'emma'].map((slug, i) => (
        <BookCard
          // biome-ignore lint/suspicious/noArrayIndexKey: one book is here twice, and the list never changes
          key={i}
          book={book(slug)}
          selectable={{ form: BULK_FORM_ID, checked: picked.has(slug), onChange: () => setPicked(new Set([slug])) }}
        />
      ))}
      <BulkBar shelves={[]} picked={picked.size} back="" onAll={() => {}} onDownload={onDownload} />
    </>
  )
}

const bar = page.getByTestId('library-bulk-bar')
const count = page.getByTestId('library-bulk-count')
const button = (name: string) => bar.getByRole('button', { name })
const boxes = page.getByTestId('book-card-select')

/** Counts the forms sent, without sending them. */
function watchForm() {
  const sent: string[] = []
  const stop = (event: SubmitEvent) => {
    if (event.defaultPrevented) return
    event.preventDefault()
    sent.push(String(new FormData(event.target as HTMLFormElement, event.submitter).get('intent')))
  }
  window.addEventListener('submit', stop)
  onTestFinished(() => window.removeEventListener('submit', stop))
  return sent
}

describe('the bar before the page’s scripts run', () => {
  /** The page as the server sends it, put in the document as the browser parses it, and a way to hydrate it. */
  function served() {
    const app = (
      <I18nProvider i18n={testI18n('en')}>
        <SelectPage />
      </I18nProvider>
    )
    const host = document.createElement('div')
    host.innerHTML = renderToString(app)
    document.body.append(host)
    onTestFinished(() => host.remove())
    return () => {
      const recovered = vi.fn()
      const root = hydrateRoot(host, app, { onRecoverableError: recovered })
      onTestFinished(() => root.unmount())
      return recovered
    }
  }

  it('offers every action, and leaves out the count and Select all shown, which need scripts', async () => {
    served()
    for (const name of ['Set status', 'Download EPUBs', 'Remove']) await expect.element(button(name)).toBeEnabled()
    expect(count.query()).toBeNull()
    expect(button('Select all shown').query()).toBeNull()
  })

  it('keeps a tick made then once they run, counts it, and ticks the book’s other card', async () => {
    const hydrate = served()
    await userEvent.click(boxes.first())
    const recovered = hydrate()
    await expect.element(count).toHaveTextContent('1 selected')
    await expect.element(boxes.nth(0)).toBeChecked()
    await expect.element(boxes.nth(1)).not.toBeChecked()
    await expect.element(boxes.nth(2)).toBeChecked()
    expect(recovered).not.toHaveBeenCalled()
  })

  it('sends no action when Enter is pressed on a checkbox, which the server answers by changing nothing', async () => {
    served()
    const sent = watchForm()
    await userEvent.click(boxes.first())
    await userEvent.keyboard('{Enter}')
    expect(sent).toEqual(['null'])
  })
})

describe('the bar once an action is sent', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('says a download is on its way, and ignores a second press until it has had time to start', async () => {
    const sent = watchForm()
    const onDownload = vi.fn<() => void>()
    mount(<SelectPage onDownload={onDownload} />)
    await userEvent.click(boxes.first())
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const download = button('Download EPUBs').element() as HTMLButtonElement
    download.click()
    download.click()
    expect(sent).toEqual(['download'])
    expect(onDownload).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(0)
    expect(count.element().textContent).toBe('1 selected. Preparing a ZIP of your own books and articles…')
    expect(download.getAttribute('aria-disabled')).toBe('true')
    await vi.advanceTimersByTimeAsync(5000)
    vi.useRealTimers()
    await expect.element(count).toHaveTextContent('1 selected')
    expect(download.getAttribute('aria-disabled')).toBeNull()
    download.click()
    expect(sent).toEqual(['download', 'download'])
  })

  it('ignores a second press of any action, whose answer would count the first one’s books as skipped', async () => {
    const sent = watchForm()
    mount(<SelectPage />)
    await userEvent.click(boxes.first())
    const remove = button('Remove').element() as HTMLButtonElement
    remove.click()
    remove.click()
    expect(sent).toEqual(['remove'])
  })

  it('works at once when the browser’s Back button brings the page back', async () => {
    const sent = watchForm()
    mount(<SelectPage />)
    await userEvent.click(boxes.first())
    const remove = button('Remove').element() as HTMLButtonElement
    remove.click()
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
    remove.click()
    expect(sent).toEqual(['remove', 'remove'])
  })
})
