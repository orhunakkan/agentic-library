import { beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { page } from 'vitest/browser'
import { type OpdsKeyItem, OpdsSection } from '~/client/features/account/OpdsSection'
import { untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { shownText } from '../../../../support/client/page-text'
import { mountAt } from '../../../../support/client/router'

const KEY = `folio_ek_${'b'.repeat(43)}`
const URL = 'https://folio.example/opds'

const answer = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const KOBO: OpdsKeyItem = {
  id: '0b6d5c3e-9f1a-4c2b-8d7e-6a5b4c3d2e1f',
  name: 'Kobo Libra',
  createdAt: '2026-11-01T09:00:00Z',
  lastUsedAt: '2026-12-01T09:00:00Z',
  sync: true,
}
const BOOX: OpdsKeyItem = {
  ...KOBO,
  id: '1b6d5c3e-9f1a-4c2b-8d7e-6a5b4c3d2e1f',
  name: 'Boox',
  lastUsedAt: null,
  sync: false,
}
const SYNC_URL = 'https://folio.example/koreader'

let fetchSpy: MockInstance<typeof fetch>

beforeEach(() => {
  fetchSpy = vi.spyOn(globalThis, 'fetch')
})

function open(props: Partial<Parameters<typeof OpdsSection>[0]> = {}) {
  return mountAt(
    '/account',
    <OpdsSection
      username="ada"
      url={URL}
      syncUrl={SYNC_URL}
      keys={[KOBO, BOOX]}
      revoked={false}
      confirmation={null}
      {...props}
    />,
  )
}

const section = page.getByRole('region', { name: 'E-readers (OPDS)' })

async function makeKey() {
  await page.getByRole('button', { name: 'Make a key' }).click()
  await page.getByLabelText('Current password').fill('a long enough passphrase')
  await page.getByRole('button', { name: 'Make key' }).click()
}

describe('OpdsSection', () => {
  it('says what it’s for, and gives the catalogue’s address and the username', async () => {
    await open()
    await expect
      .element(section)
      .toMatchTextContent(
        'Browse and download your books from an e-reader app such as KOReader, Thorium, Readest or Foliate. Add an OPDS catalogue with this address, your username, and a key you make here as the password. It lists only your own books and articles.',
      )
    await expect.element(page.getByTestId('opds-url')).toHaveTextContent(URL)
    await expect.element(page.getByTestId('opds-username')).toHaveTextContent('ada')
    await expect
      .element(section)
      .toMatchTextContent(
        'A key ends when you revoke it, after 180 days unused, or when you change your password or sign out everywhere.',
      )
  })

  it('lists the keys, each with when it was made and last used, and a Revoke form', async () => {
    await open()
    const keys = page.getByTestId('opds-key')
    await expect.element(keys.nth(0)).toMatchTextContent(/Kobo Libra/)
    await expect.element(keys.nth(0)).toMatchTextContent(/Made 1 Nov 2026 · Last used 1 Dec 2026/)
    await expect.element(keys.nth(1)).toMatchTextContent(/Boox.*Never used/)
    const revoke = page.getByTestId('opds-key-revoke').nth(0)
    await expect.element(revoke).toHaveAccessibleName('Revoke Kobo Libra, made 1 Nov 2026')
    const form = revoke.element().closest('form')
    expect(form?.getAttribute('action')).toBe('/account')
    expect(form?.getAttribute('method')).toBe('post')
    expect(new FormData(form as HTMLFormElement).get('intent')).toBe('opds-key-revoke')
    expect(new FormData(form as HTMLFormElement).get('key')).toBe(KOBO.id)
  })

  it('says how to set up KOReader’s progress sync with the same username and a key', async () => {
    await open()
    const sync = page.getByTestId('koreader-sync')
    await expect.element(sync.getByRole('heading', { name: 'KOReader progress sync' })).toBeVisible()
    await expect.element(page.getByTestId('koreader-server')).toHaveTextContent(SYNC_URL)
    await expect
      .element(sync)
      .toMatchTextContent(
        /Progress sync, then Custom sync server.*this server address.*your username.*e-reader key as the password/,
      )
    await expect
      .element(sync)
      .toMatchTextContent(/Document matching method: Binary is the one to choose; Filename works too\./)
    await expect
      .element(sync)
      .toMatchTextContent(
        'KOReader finds a book by its file, so it syncs books you imported from the same EPUB or PDF file it opens.',
      )
  })

  it('marks a key made before progress sync as OPDS only', async () => {
    await open()
    const marks = page.getByTestId('opds-key-opds-only')
    expect(marks.elements().map((mark) => mark.dataset.key)).toEqual([BOOX.id])
    await expect.element(marks).toHaveTextContent('OPDS only: make a new key for progress sync')
  })

  it('says when there are no keys, and when one was revoked', async () => {
    await open({ keys: [], revoked: true })
    await expect.element(section.getByText('You have no e-reader keys.')).toBeVisible()
    await expect.element(section.getByRole('status')).toHaveTextContent('E-reader key revoked.')
  })

  it('makes a key named E-reader by default, then shows it once with a copy button', async () => {
    fetchSpy.mockResolvedValue(answer(201, { key: KEY, id: KOBO.id, name: 'E-reader' }))
    await open()
    await page.getByRole('button', { name: 'Make a key' }).click()
    await expect.element(page.getByLabelText('Name')).toHaveValue('E-reader')
    await page.getByLabelText('Current password').fill('a long enough passphrase')
    await page.getByRole('button', { name: 'Make key' }).click()
    const shown = page.getByTestId('opds-key-made')
    await expect.element(shown).toHaveValue(KEY)
    await expect.element(shown).toHaveAttribute('readonly')
    await expect.element(page.getByText('Copy it now. Folio won’t show it again.')).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Copy' })).toBeVisible()
    const [url, init] = fetchSpy.mock.calls[0] ?? []
    expect(url).toBe('/account/opds-keys/new')
    expect(JSON.parse(String(init?.body))).toEqual({ name: 'E-reader', password: 'a long enough passphrase' })
    await page.getByRole('button', { name: 'Done' }).click()
    await expect.element(page.getByTestId('opds-key-new')).toBeVisible()
  })

  it('says a wrong password beside the field, and the other refusals under the form', async () => {
    fetchSpy.mockResolvedValueOnce(answer(401, { error: 'invalid_credentials' }))
    await open()
    await makeKey()
    await expect.element(page.getByRole('alert')).toHaveTextContent('Your password is incorrect.')
    await expect.element(page.getByLabelText('Current password')).toHaveAttribute('aria-invalid', 'true')

    for (const [status, error, text] of [
      [429, 'limited', 'Too many wrong passwords. Try again in 15 minutes.'],
      [409, 'quota', 'You have 5 keys. Revoke one to make another.'],
      [400, 'invalid', 'Give the key a name of up to 60 characters.'],
    ] as const) {
      fetchSpy.mockResolvedValueOnce(answer(status, { error }))
      await page.getByRole('button', { name: 'Make key' }).click()
      await expect.element(page.getByRole('alert')).toHaveTextContent(text)
    }
    fetchSpy.mockRejectedValueOnce(new TypeError('offline'))
    await page.getByRole('button', { name: 'Make key' }).click()
    await expect
      .element(page.getByRole('alert'))
      .toHaveTextContent('Couldn’t reach Folio. Check your connection and try again.')
  })

  it('offers no new key at five, saying why', async () => {
    const five = Array.from({ length: 5 }, (_, i) => ({ ...KOBO, id: `${i}b6d5c3e-9f1a-4c2b-8d7e-6a5b4c3d2e1f` }))
    await open({ keys: five })
    await expect
      .element(page.getByTestId('opds-key-quota'))
      .toHaveTextContent('You have 5 keys. Revoke one to make another.')
    expect(page.getByTestId('opds-key-new').query()).toBeNull()
  })

  it('asks an account with no password to confirm at single sign-on first', async () => {
    await open({ confirmation: { name: 'Keycloak', confirmed: false } })
    await expect.element(section.getByRole('button', { name: 'Confirm with Keycloak' })).toBeVisible()
    expect(page.getByTestId('opds-key-new').query()).toBeNull()
  })

  it('makes a key without a password once an account with none has confirmed', async () => {
    fetchSpy.mockResolvedValue(answer(201, { key: KEY, id: KOBO.id, name: 'E-reader' }))
    await open({ confirmation: { name: 'Keycloak', confirmed: true } })
    await page.getByRole('button', { name: 'Make a key' }).click()
    expect(page.getByLabelText('Current password').query()).toBeNull()
    await page.getByRole('button', { name: 'Make key' }).click()
    await expect.element(page.getByTestId('opds-key-made')).toHaveValue(KEY)
    expect(JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body))).toEqual({ name: 'E-reader', password: '' })
  })
})

/** The new-key form's states: open, the key made, and each problem the server or the network gives. */
const TEXT_STATES: [state: string, response: Response | Error | null][] = [
  ['open', null],
  ['made', answer(201, { key: KEY, id: KOBO.id, name: 'E-reader' })],
  ['wrong password', answer(401, { error: 'invalid_credentials' })],
  ['limited', answer(429, { error: 'limited' })],
  ['quota', answer(409, { error: 'quota' })],
  ['invalid', answer(400, { error: 'invalid' })],
  ['signed out', answer(401, { error: 'signed_out' })],
  ['failed', answer(500, { error: 'failed' })],
  ['network', new TypeError('Failed to fetch')],
]

describe('OpdsSection’s text', () => {
  it.each(TEXT_STATES)('reads in English as it did before translation: %s', async (state, response) => {
    if (response instanceof Error) fetchSpy.mockRejectedValue(response)
    else if (response) fetchSpy.mockResolvedValue(response)
    await open()
    if (response) {
      await makeKey()
      await expect.element(page.getByRole(state === 'made' ? 'textbox' : 'alert').first()).toBeVisible()
    } else await page.getByRole('button', { name: 'Make a key' }).click()
    expect(shownText()).toMatchSnapshot()
  })

  it('reads in English as it did before translation: at the most keys', async () => {
    await open({
      keys: Array.from({ length: 5 }, (_, i) => ({ ...KOBO, id: `${i}b6d5c3e-9f1a-4c2b-8d7e-6a5b4c3d2e1f` })),
    })
    await expect.element(page.getByTestId('opds-key-quota')).toBeVisible()
    expect(shownText()).toMatchSnapshot()
  })
})

describe('OpdsSection in the pseudo-locale', () => {
  const pseudo = (props: Partial<Parameters<typeof OpdsSection>[0]> = {}) =>
    mountAt(
      '/account',
      <OpdsSection
        username="ádá"
        url="https://ƒóļíó.éxámƥļé/opds"
        syncUrl="https://ƒóļíó.éxámƥļé/koreader"
        keys={[
          { ...KOBO, name: 'Ķóbó' },
          { ...BOOX, name: 'Bóóẋ' },
        ]}
        revoked
        confirmation={null}
        {...props}
      />,
      { locale: 'en-XA' },
    )
  const NAMES = ['https', 'opds', 'koreader', 'Folio']

  it.each(TEXT_STATES)('leaves no English: %s', async (state, response) => {
    if (response instanceof Error) fetchSpy.mockRejectedValue(response)
    else if (response) fetchSpy.mockResolvedValue(response)
    await pseudo()
    await page.getByTestId('opds-key-new').click()
    if (response) {
      await page.getByTestId('opds-key-password').fill('a long enough passphrase')
      await page.getByTestId('opds-key-make').click()
      await expect.element(page.getByRole(state === 'made' ? 'textbox' : 'alert').first()).toBeVisible()
    }
    expect(untranslatedWords(visibleText(document.body), NAMES)).toEqual([])
  })

  it('leaves no English: at the most keys, or for an account that confirms with single sign-on', async () => {
    await pseudo({
      keys: Array.from({ length: 5 }, (_, i) => ({
        ...KOBO,
        name: 'Ķóbó',
        id: `${i}b6d5c3e-9f1a-4c2b-8d7e-6a5b4c3d2e1f`,
      })),
    })
    await expect.element(page.getByTestId('opds-key-quota')).toBeVisible()
    expect(untranslatedWords(visibleText(document.body), NAMES)).toEqual([])
    document.body.replaceChildren()
    await pseudo({ confirmation: { name: 'Ķéýçļóáķ', confirmed: false } })
    await expect.element(page.getByTestId('opds-key-sso-confirm')).toBeVisible()
    expect(untranslatedWords(visibleText(document.body), NAMES)).toEqual([])
    document.body.replaceChildren()
    await pseudo({ confirmation: { name: null, confirmed: false } })
    await expect.element(page.getByTestId('opds-key-new')).not.toBeInTheDocument()
    expect(untranslatedWords(visibleText(document.body), NAMES)).toEqual([])
  })
})
