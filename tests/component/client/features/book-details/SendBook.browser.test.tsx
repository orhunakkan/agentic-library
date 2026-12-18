import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { SendBook, useEpubShare } from '~/client/features/book-details/SendBook'
import type { ShareNavigator } from '~/client/lib/share-file'
import { mount, mountHook } from '../../../../support/client/mount'

const HREF = '/account/books/b1/epub'
const EPUB = new Uint8Array([80, 75, 3, 4])

/**
 * A browser with WebKit's share: it takes an EPUB, and says whether the tap is still fresh, or, `unknown`, has no
 * `userActivation` to say it.
 */
function webkit({ active = true as boolean | 'unknown', share = vi.fn(async (_data: ShareData) => {}) } = {}) {
  const nav: ShareNavigator & { share: typeof share } = {
    canShare: vi.fn((_data: ShareData) => true),
    share,
    ...(active === 'unknown' ? {} : { userActivation: { isActive: active } }),
  }
  return nav
}

const refusing = (name: string) =>
  vi.fn(async (_data: ShareData): Promise<void> => {
    throw new DOMException('No', name)
  })

const epubAnswer = () =>
  new Response(EPUB, {
    headers: {
      'content-type': 'application/epub+zip',
      'content-disposition': 'attachment; filename="pride-and-prejudice.epub"',
    },
  })

let fetchSpy: MockInstance<typeof fetch>

beforeEach(() => {
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => epubAnswer())
})

afterEach(() => {
  vi.restoreAllMocks()
})

const button = page.getByTestId('private-book-share')
const status = page.getByTestId('private-book-share-status')
const steps = page.getByTestId('private-book-send')
const summary = page.getByText('Send to Kindle or Kobo')

const sharedFiles = (nav: { share: ReturnType<typeof vi.fn> }) =>
  nav.share.mock.calls.map(([data]) => (data as ShareData).files?.[0])

describe('SendBook’s share button', () => {
  it('isn’t drawn in Chromium, whose share refuses EPUBs, nor where canShare is missing; the steps are', async () => {
    const chromium = { ...webkit(), userAgentData: { brands: [], mobile: true } }
    const { unmount } = mount(<SendBook href={HREF} article={false} nav={chromium} />)
    await expect.element(summary).toBeVisible()
    expect(button.query()).toBeNull()
    unmount()

    mount(<SendBook href={HREF} article={false} nav={{ share: vi.fn() }} />)
    await expect.element(summary).toBeVisible()
    expect(button.query()).toBeNull()
    await expect.element(status).toBeInTheDocument()
  })

  it('fetches and shares the EPUB in one press, named as the server named it, with no title', async () => {
    const nav = webkit()
    mount(<SendBook href={HREF} article={false} nav={nav} />)
    await expect.element(button).toHaveTextContent('Share EPUB')
    await expect.element(page.getByText('Choose Kindle, Dropbox, Google Drive or Save to Files.')).toBeVisible()
    await userEvent.click(button)
    await vi.waitFor(() => expect(nav.share).toHaveBeenCalledOnce())
    expect(fetchSpy).toHaveBeenCalledExactlyOnceWith(HREF)
    const [data] = nav.share.mock.calls[0] ?? []
    expect(Object.keys(data ?? {})).toEqual(['files'])
    const [file] = data?.files ?? []
    expect([file?.name, file?.type, file?.size]).toEqual(['pride-and-prejudice.epub', 'application/epub+zip', 4])
    await expect.element(button).toHaveTextContent('Share EPUB')
    expect(status.element().textContent).toBe('')
  })

  it('asks for a second press when the tap was spent on a slow build, and shares the kept file without fetching again', async () => {
    const nav = webkit({ active: false })
    mount(<SendBook href={HREF} article={false} nav={nav} />)
    await userEvent.click(button)
    await expect.element(button).toHaveTextContent('Share now')
    await expect.element(status).toHaveTextContent('The EPUB is ready. Press Share now.')
    expect(nav.share).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(button.element())
    await userEvent.click(button)
    await vi.waitFor(() => expect(nav.share).toHaveBeenCalledOnce())
    expect(sharedFiles(nav)[0]?.name).toBe('pride-and-prejudice.epub')
    expect(fetchSpy).toHaveBeenCalledOnce()
    await expect.element(button).toHaveTextContent('Share EPUB')
  })

  it('says nothing when the reader closes the sheet, and can be pressed again', async () => {
    const nav = webkit({ share: refusing('AbortError') })
    mount(<SendBook href={HREF} article={false} nav={nav} />)
    await userEvent.click(button)
    await expect.element(button).toHaveTextContent('Share now')
    expect(status.element().textContent).toBe('')
    await userEvent.click(button)
    await vi.waitFor(() => expect(nav.share).toHaveBeenCalledTimes(2))
    expect(fetchSpy).toHaveBeenCalledOnce()
  })

  it('takes a refusal of a fresh tap to mean the browser won’t share an EPUB: it hides the button, opens the steps and moves focus to them', async () => {
    const nav = webkit({ active: false, share: refusing('NotAllowedError') })
    mount(<SendBook href={HREF} article={false} nav={nav} />)
    await userEvent.click(button)
    await expect.element(button).toHaveTextContent('Share now')
    await userEvent.click(button)
    await expect
      .element(status)
      .toHaveTextContent('This browser can’t share an EPUB. Follow the steps for your reader.')
    expect(button.query()).toBeNull()
    await expect.element(steps).toHaveAttribute('open')
    expect(document.activeElement).toBe(summary.element())
  })

  it('takes a refusal straight after a fresh tap the same way', async () => {
    const nav = webkit({ active: true, share: refusing('NotAllowedError') })
    mount(<SendBook href={HREF} article={false} nav={nav} />)
    await userEvent.click(button)
    await expect.element(steps).toHaveAttribute('open')
    expect(button.query()).toBeNull()
  })

  it('asks for another press when the browser can’t say whether the tap was fresh and refuses', async () => {
    const nav = webkit({ active: 'unknown', share: refusing('NotAllowedError') })
    mount(<SendBook href={HREF} article={false} nav={nav} />)
    await userEvent.click(button)
    await expect.element(button).toHaveTextContent('Share now')
    await expect.element(status).toHaveTextContent('The EPUB is ready. Press Share now.')
    await expect.element(steps).not.toHaveAttribute('open')
  })

  it('keeps the file when the share fails, says so, and shares it on the next press', async () => {
    const share = refusing('DataError')
    const nav = webkit({ share })
    mount(<SendBook href={HREF} article={false} nav={nav} />)
    await userEvent.click(button)
    await expect.element(status).toHaveTextContent('Couldn’t share the EPUB. Try again.')
    share.mockImplementation(async () => {})
    await userEvent.click(button)
    await vi.waitFor(() => expect(share).toHaveBeenCalledTimes(2))
    expect(fetchSpy).toHaveBeenCalledOnce()
    await expect.element(button).toHaveTextContent('Share EPUB')
    expect(status.element().textContent).toBe('')
  })

  it.each([
    [
      'a spent hourly limit',
      () => new Response('Too many', { status: 429 }),
      'You’ve downloaded 30 books in the last hour. Try again later.',
    ],
    [
      'an ended session',
      () =>
        Object.defineProperty(
          new Response('<title>Sign in</title>', { headers: { 'content-type': 'text/html' } }),
          'redirected',
          { value: true },
        ),
      'You’ve been signed out. Sign in and try again.',
    ],
    [
      'a network error',
      () => {
        throw new TypeError('Failed to fetch')
      },
      'Couldn’t prepare the EPUB. Try again.',
    ],
  ])('says so on %s, and shares nothing', async (_case, answer, text) => {
    fetchSpy.mockImplementation(async () => answer())
    const nav = webkit()
    mount(<SendBook href={HREF} article={false} nav={nav} />)
    await userEvent.click(button)
    await expect.element(status).toHaveTextContent(text)
    await expect.element(button).toHaveTextContent('Share EPUB')
    expect(nav.share).not.toHaveBeenCalled()
  })

  it('ignores presses while the EPUB is being prepared, and stays focusable', async () => {
    let answer: (response: Response) => void = () => {}
    fetchSpy.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    const nav = webkit()
    mount(<SendBook href={HREF} article={false} nav={nav} />)
    await userEvent.click(button)
    await expect.element(button).toHaveTextContent('Preparing the EPUB…')
    await expect.element(button).toHaveAttribute('aria-disabled', 'true')
    /** Not `disabled`, which would take it out of the tab order and drop focus. */
    expect(button.element().hasAttribute('disabled')).toBe(false)
    /** Playwright won't click an `aria-disabled` element, so the second press is a key on the focused button. */
    expect(document.activeElement).toBe(button.element())
    await userEvent.keyboard('{Enter}')
    expect(document.activeElement).toBe(button.element())
    expect(fetchSpy).toHaveBeenCalledOnce()
    answer(epubAnswer())
    await vi.waitFor(() => expect(nav.share).toHaveBeenCalledOnce())
  })

  it('shares nothing when the reader leaves while the EPUB is being prepared', async () => {
    let answer: (response: Response) => void = () => {}
    fetchSpy.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    const nav = webkit()
    const { unmount } = mount(<SendBook href={HREF} article={false} nav={nav} />)
    await userEvent.click(button)
    await expect.element(button).toHaveTextContent('Preparing the EPUB…')
    unmount()
    answer(epubAnswer())
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(nav.share).not.toHaveBeenCalled()
  })
})

describe('SendBook while the share sheet is open', () => {
  it('ignores presses, says it is busy, and clears an earlier problem so the next one is announced again', async () => {
    const share = refusing('DataError')
    const nav = webkit({ share })
    mount(<SendBook href={HREF} article={false} nav={nav} />)
    await userEvent.click(button)
    await expect.element(status).toHaveTextContent('Couldn’t share the EPUB. Try again.')
    share.mockImplementation(() => new Promise<void>(() => {}))
    await userEvent.click(button)
    await expect.element(button).toHaveAttribute('aria-disabled', 'true')
    expect(status.element().textContent).toBe('')
    expect(document.activeElement).toBe(button.element())
    await userEvent.keyboard('{Enter}')
    expect(share).toHaveBeenCalledTimes(2)
    expect(fetchSpy).toHaveBeenCalledOnce()
  })
})

describe('useEpubShare on another book', () => {
  const OTHER = '/account/books/b2/epub'
  const named = (name: string) =>
    new Response(EPUB, {
      headers: { 'content-type': 'application/epub+zip', 'content-disposition': `attachment; filename="${name}"` },
    })

  it('lets go of the first book’s kept file, and fetches the new one on the next press', async () => {
    fetchSpy.mockImplementation(async (input) => named(String(input) === OTHER ? 'emma.epub' : 'persuasion.epub'))
    const nav = webkit({ active: false })
    const hook = mountHook(({ href }: { href: string }) => useEpubShare(href, nav), { href: HREF })
    hook.current.press()
    await vi.waitFor(() => expect(hook.current.state).toBe('ready'))
    hook.rerender({ href: OTHER })
    expect([hook.current.state, hook.current.message]).toEqual(['idle', null])
    hook.current.press()
    await vi.waitFor(() => expect(hook.current.state).toBe('ready'))
    expect(fetchSpy.mock.calls.map(([input]) => String(input))).toEqual([HREF, OTHER])
    hook.current.press()
    await vi.waitFor(() => expect(nav.share).toHaveBeenCalledOnce())
    expect(sharedFiles(nav).map((file) => file?.name)).toEqual(['emma.epub'])
  })

  it('shares nothing from a fetch for the first book that answers after the page moved on', async () => {
    let answer: (response: Response) => void = () => {}
    fetchSpy.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    const nav = webkit()
    const hook = mountHook(({ href }: { href: string }) => useEpubShare(href, nav), { href: HREF })
    hook.current.press()
    await vi.waitFor(() => expect(hook.current.state).toBe('preparing'))
    hook.rerender({ href: OTHER })
    answer(named('persuasion.epub'))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(nav.share).not.toHaveBeenCalled()
    expect(hook.current.state).toBe('idle')
  })
})

describe('SendBook’s steps', () => {
  it('opens once mounted when asked to, as for an address that ends in #send', async () => {
    mount(<SendBook href={HREF} article={false} opened nav={webkit()} />)
    await expect.element(steps).toHaveAttribute('open')
  })

  it('is closed otherwise, and opens and closes by keyboard', async () => {
    mount(<SendBook href={HREF} article={false} nav={{ share: vi.fn() }} />)
    await expect.element(steps).not.toHaveAttribute('open')
    summary.element().closest('summary')?.focus()
    await userEvent.keyboard('{Enter}')
    await expect.element(steps).toHaveAttribute('open')
  })
})
