import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { PRONUNCIATION_NOTICES } from '~/client/features/read-aloud/PronunciationPage'
import { Route } from '~/routes/account/pronunciation'
import type { SpeechReplacementView } from '~/shared/read-aloud/replacements'
import { pageTitle, untranslatedWords, visibleText } from '../../../support/client/i18n'
import { mountRoute, type TestRouteContext } from '../../../support/client/router'

const server = vi.hoisted(() => ({ getSpeechReplacements: vi.fn<() => Promise<SpeechReplacementView[]>>() }))
vi.mock('~/server/account-functions', () => server)
/** The route file also serves the page's form; that handler is server code, which never runs in the browser. */
vi.mock('~/server/speech/replacement-actions', () => ({ handleReplacementForm: vi.fn() }))

/** Accented, so no data reads as English. */
const LIST = [
  { id: '6f1c0000-0000-4000-8000-000000000001', phrase: 'Ñĝúýéñ', say: 'ŵíñ' },
  { id: '6f1c0000-0000-4000-8000-000000000002', phrase: 'áĥéɱ', say: '' },
]

beforeEach(() => {
  server.getSpeechReplacements.mockResolvedValue(LIST)
})

const open = (query = '', context: TestRouteContext = {}) =>
  mountRoute(
    Route,
    '/account/pronunciation',
    { sourceUrl: null },
    { url: `/account/pronunciation${query}`, context: { viewer: { username: 'ádá' }, ...context } },
  )

describe('/account/pronunciation', () => {
  it('shows the reader’s list, under its own title and tab', async () => {
    const router = await open()
    await expect.element(page.getByRole('listitem').filter({ hasText: 'Ñĝúýéñ' })).toBeVisible()
    expect(pageTitle(router)).toBe('Pronunciation | Folio')
    await expect
      .element(page.getByRole('navigation', { name: 'Account' }).getByRole('link', { name: 'Pronunciation' }))
      .toHaveAttribute('aria-current', 'page')
  })

  it('shows what the form came back with', async () => {
    await open('?error=exists')
    await expect.element(page.getByRole('alert')).toBeVisible()
  })

  it('shows nothing for a code it doesn’t know', async () => {
    await open('?error=nope&status=nope')
    await expect.element(page.getByRole('alert')).not.toBeInTheDocument()
    await expect.element(page.getByRole('status')).not.toBeInTheDocument()
  })

  it.each(['', '?empty', ...PRONUNCIATION_NOTICES.map((notice) => `?status=${notice}`)])(
    'leaves no English in the pseudo-locale: %s',
    async (query) => {
      if (query === '?empty') server.getSpeechReplacements.mockResolvedValue([])
      const router = await open(query, { locale: 'en-XA' })
      await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
      expect(untranslatedWords([pageTitle(router), ...visibleText(document.body)], ['Folio'])).toEqual([])
    },
  )
})
